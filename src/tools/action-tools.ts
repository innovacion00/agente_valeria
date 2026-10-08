import { z } from 'zod';
import { evaluateCancellation } from '../config/cancellation';
import { HOTEL_IDS } from '../knowledge/hotels';
import { holdEmail } from './context';
import { defineTool } from './define';
import { finalizeBody, stripEmoji, threadMentionsPrice } from './guards';

const hotelEnum = z.enum(HOTEL_IDS);
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Formato YYYY-MM-DD');

export const createBookingTool = defineTool({
  name: 'create_booking',
  description:
    'Crea una reserva nueva. SOLO después de haber enviado una cotización en este hilo con ese precio exacto y con todos los datos del huésped ' +
    '(nombre completo, email, teléfono). quotedPrice es el precio final (con IVA) ya cotizado.',
  schema: z.object({
    hotel: hotelEnum,
    roomType: z.string().min(1),
    rateCode: z.string().min(1),
    plan: z.enum(['SOLO_DESAYUNO', 'MEDIA_PENSION', 'PENSION_COMPLETA']),
    checkIn: date,
    nights: z.number().int().min(1).max(60),
    rooms: z
      .array(z.object({ adults: z.number().int().min(1), childrenAges: z.array(z.number().int().min(0).max(17)).default([]) }))
      .min(1),
    guest: z.object({ name: z.string().min(3), email: z.string().email(), phone: z.string().min(7) }),
    quotedPrice: z.number().positive(),
  }),
  run: async (args, { deps, thread, state }) => {
    if (!threadMentionsPrice(thread, args.quotedPrice)) {
      return {
        success: false,
        error: 'Ese precio no fue cotizado antes en este hilo. Cotiza primero con check_availability, envía la cotización y espera la confirmación del cliente.',
      };
    }
    const booking = {
      ...args,
      rooms: args.rooms.map((r) => ({ adults: r.adults, childrenAges: r.childrenAges ?? [] })),
    };
    if (deps.mode !== 'auto') {
      state.simulatedWrites.push('create_booking');
      return { success: true, simulated: true, locator: 'SIMULADO', message: 'SIMULADO: no se creó ninguna reserva real (modo sin ejecución).' };
    }
    const created = await deps.api.createBooking(booking);
    return { success: true, locator: created.locator, formattedDetails: created.formattedDetails };
  },
});

export const cancelBookingTool = defineTool({
  name: 'cancel_booking',
  description:
    'Cancela una reserva SOLO si el cliente lo pide de forma explícita e inequívoca. Verifica identidad (código + nombre) y la política de cancelación; ' +
    'si algo no se cumple, el correo se retiene para un humano y NO debes responder. Si la solicitud es ambigua, usa escalate_to_human.',
  schema: z.object({
    locator: z.string().min(3),
    guestName: z.string().min(2),
    hotel: hotelEnum.optional(),
    explicitRequest: z.boolean().describe('true solo si el cliente pide cancelar de forma clara'),
  }),
  run: async (args, { deps, state }) => {
    if (!args.explicitRequest) return holdEmail(state, 'escalated', 'Solicitud de cancelación no explícita');
    const lookup = await deps.api.getBooking({ locator: args.locator, guestName: args.guestName, hotel: args.hotel });
    if (!lookup.success) return holdEmail(state, 'escalated', 'No se pudo verificar la reserva/titular para cancelar');
    const { booking } = lookup;
    const decision = evaluateCancellation(deps.policies, {
      hotel: booking.hotel,
      rateCode: booking.rateCode,
      checkIn: booking.checkIn,
      now: deps.now(),
    });
    if (!decision.allowed) return holdEmail(state, 'escalated', `Cancelación no automática: ${decision.reason}`);
    if (deps.mode !== 'auto') {
      state.simulatedWrites.push('cancel_booking');
      return { cancelled: true, simulated: true, message: 'SIMULADO: no se canceló ninguna reserva real (modo sin ejecución).' };
    }
    const res = await deps.api.cancelBooking({ locator: booking.locator, hotel: booking.hotel });
    if (!res.cancelled) return holdEmail(state, 'escalated', `La API no pudo cancelar: ${res.message}`);
    return { cancelled: true, message: res.message };
  },
});

export const escalateTool = defineTool({
  name: 'escalate_to_human',
  description:
    'Retiene el correo para un agente humano cuando la solicitud es ambigua, delicada o fuera de tu alcance. Después de usarla, NO respondas.',
  schema: z.object({ reason: z.string().min(3) }),
  run: async (args, { state }) => holdEmail(state, 'escalated', args.reason),
});

export const replyTool = defineTool({
  name: 'reply_to_email',
  description:
    'Responde al correo actual. Escribe solo el cuerpo (sin firma: se añade sola, sin emojis). Solo se puede usar una vez.',
  schema: z.object({ body: z.string().min(10) }),
  run: async (args, { deps, state, email }) => {
    if (state.hold) return { success: false, error: `No se puede responder: ${state.hold.reason}` };
    if (state.replied) return { success: false, error: 'Este correo ya fue respondido.' };
    const cleaned = stripEmoji(args.body);
    if (state.paymentSummary && !cleaned.includes(stripEmoji(state.paymentSummary).trim())) {
      return {
        success: false,
        error: 'Debes incluir el summary del link de pago EXACTAMENTE como lo devolvió generate_payment_link.',
      };
    }
    let final = finalizeBody(args.body, deps.signature);
    if (state.simulatedWrites.length > 0) {
      final = `[BORRADOR: acciones simuladas que NO se ejecutaron en el sistema: ${state.simulatedWrites.join(', ')}]\n\n${final}`;
    }
    state.replied = await deps.outbox.reply(email, final);
    return { success: true, result: state.replied };
  },
});
