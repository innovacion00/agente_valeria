import { z } from 'zod';
import { HOTEL_IDS, HOTELS, type City } from '../knowledge/hotels';
import { bankInstructions } from '../knowledge/banks';
import { eventsContact, parkingInfo } from '../knowledge/info';
import { extractAddress } from '../filters/text';
import { holdEmail } from './context';
import { defineTool } from './define';

const hotelEnum = z.enum(HOTEL_IDS);
const cityEnum = z.enum(['CARTAGENA', 'BOGOTA', 'SANTA_MARTA']);
const planEnum = z.enum(['SOLO_DESAYUNO', 'MEDIA_PENSION', 'PENSION_COMPLETA']);
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Formato YYYY-MM-DD');

export const checkAvailabilityTool = defineTool({
  name: 'check_availability',
  description:
    'Consulta disponibilidad y tarifas. Cada elemento de rooms es UNA habitación. ' +
    'Solo Aixo Suites, Axis Inn, Windsor House, Madisson Inn y Sansiraka tienen planes distintos a Solo Desayuno.',
  schema: z.object({
    city: cityEnum,
    hotel: hotelEnum.optional(),
    checkIn: date,
    nights: z.number().int().min(1).max(60),
    rooms: z
      .array(z.object({ adults: z.number().int().min(1), childrenAges: z.array(z.number().int().min(0).max(17)).default([]) }))
      .min(1),
    plan: planEnum.optional(),
  }),
  run: async (args, { deps }) => {
    const result = await deps.api.checkAvailability({
      ...args,
      rooms: args.rooms.map((r) => ({ adults: r.adults, childrenAges: r.childrenAges ?? [] })),
    });
    return {
      options: result.options.filter((o) => HOTELS[o.hotel].multiPlan || o.plan === 'SOLO_DESAYUNO'),
    };
  },
});

export const confirmBookingTool = defineTool({
  name: 'confirm_or_check_booking',
  description:
    'Consulta el estado de una reserva existente. Requiere el código/localizador y el primer nombre O el primer apellido del titular. ' +
    'Si no se encuentra, el correo se retiene y NO debes responder.',
  schema: z.object({
    locator: z.string().min(3),
    guestName: z.string().min(2),
    hotel: hotelEnum.optional(),
  }),
  run: async (args, { deps, state }) => {
    const lookup = await deps.api.getBooking(args);
    if (!lookup.success) return holdEmail(state, 'suppressed', 'Reserva no encontrada');
    return { success: true, formattedDetails: lookup.booking.formattedDetails };
  },
});

export const paymentLinkTool = defineTool({
  name: 'generate_payment_link',
  description:
    'Genera el link de pago de una reserva EXISTENTE (no para reservas nuevas). El email del cliente se toma del remitente. ' +
    'Devuelve un summary que debes incluir tal cual en la respuesta.',
  schema: z.object({
    locator: z.string().min(3),
    guestName: z.string().min(2),
    guestPhone: z.string().optional(),
    hotel: hotelEnum.optional(),
  }),
  run: async (args, { deps, state, email }) => {
    const link = await deps.api.createPaymentLink({ ...args, guestEmail: extractAddress(email.from) });
    if (!link) return holdEmail(state, 'suppressed', 'Reserva no encontrada para generar link de pago');
    state.paymentSummary = link.summary;
    return { success: true, summary: link.summary };
  },
});

export const hotelInfoTool = defineTool({
  name: 'get_hotel_info',
  description:
    'Información fija de los hoteles. topic=bank_accounts (requiere hotel; devuelve el texto exacto a copiar), ' +
    'parking (requiere city), events (requiere hotel; derivar al correo indicado, no cotizar), hotels (lista; city opcional).',
  schema: z.object({
    topic: z.enum(['bank_accounts', 'parking', 'events', 'hotels']),
    hotel: hotelEnum.optional(),
    city: cityEnum.optional(),
  }),
  run: async (args) => {
    switch (args.topic) {
      case 'bank_accounts': {
        if (!args.hotel) return { error: 'Falta el hotel: pregunta al cliente en qué hotel es su reserva antes de dar cuentas.' };
        return bankInstructions(args.hotel);
      }
      case 'parking': {
        if (!args.city) return { error: 'Falta la ciudad.' };
        return { text: parkingInfo(args.city as City) };
      }
      case 'events': {
        if (!args.hotel) return { error: 'Falta el hotel: pregunta cuál hotel y luego deriva al correo correcto.' };
        return eventsContact(args.hotel);
      }
      case 'hotels': {
        const list = Object.values(HOTELS).filter((h) => !args.city || h.city === args.city);
        return { hotels: list.map((h) => ({ id: h.id, name: h.name, city: h.city, multiPlan: h.multiPlan })) };
      }
    }
  },
});
