import { z } from 'zod';
import { HOTEL_IDS, HOTELS, type City } from '../knowledge/hotels';
import { bankInstructions } from '../knowledge/banks';
import { eventsContact, eventsContactForCity, parkingInfo } from '../knowledge/info';
import { extractAddress } from '../filters/text';
import { GROUP_ROOM_THRESHOLD } from '../filters/rooms';
import { legitimateTotals } from './amounts';
import { holdEmail } from './context';
import { defineTool } from './define';
import { locatorSchema } from './schemas';
import { activeReservations, cop, formatBookingDetails } from './format';
import { customerMentionsFoodPlan, customerRequestsPaymentLink, textsMentionAmount } from './guards';

const hotelEnum = z.enum(HOTEL_IDS);
const cityEnum = z.enum(['CARTAGENA', 'BOGOTA', 'SANTA_MARTA']);
const planEnum = z.enum(['SOLO_DESAYUNO', 'MEDIA_PENSION', 'PENSION_COMPLETA']);
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Formato YYYY-MM-DD');

export const checkAvailabilityTool = defineTool({
  name: 'check_availability',
  description:
    'Consulta disponibilidad y tarifas por ciudad (siempre consulta toda la ciudad; hotel solo filtra). ' +
    'Cada elemento de rooms es UNA habitación y cada opción devuelta indica a qué habitación (roomIndex) corresponde. ' +
    'Los precios son el total de la estadía por habitación. Solo Aixo Suites, Axis Inn, Windsor House y Sansiraka ' +
    'tienen planes distintos a Solo Desayuno. Sin plan indicado devuelve solo Solo Desayuno e informa en otherPlansAvailableByHotel qué otros planes existen; ' +
    'para cotizar Media Pensión o Pensión Completa vuelve a consultar con el parámetro plan. Guarda roomId y rateId: se necesitan para reservar. ' +
    'hotelsWithoutAvailability lista los hoteles de la ciudad sin disponibilidad: no los vuelvas a consultar, solo menciónalo. ' +
    'quoteTotals trae los totales ya sumados por hotel: NO hagas sumas propias; reply_to_email rechaza montos que no provengan de las herramientas.',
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
  run: async (rawArgs, { deps, email, thread, state }) => {
    if (rawArgs.rooms.length >= GROUP_ROOM_THRESHOLD) {
      return holdEmail(state, 'escalated', `Reserva grupal de ${rawArgs.rooms.length} habitaciones: la gestiona una persona`);
    }
    // Regla de negocio: solo se cotizan Media Pensión o Pensión Completa si el cliente las mencionó.
    let planIgnored = false;
    const args = { ...rawArgs };
    if (
      (args.plan === 'MEDIA_PENSION' || args.plan === 'PENSION_COMPLETA') &&
      !customerMentionsFoodPlan([...thread.filter((m) => !m.fromUs).map((m) => m.body), email.body])
    ) {
      args.plan = undefined;
      planIgnored = true;
    }
    const result = await deps.api.checkAvailability({
      ...args,
      rooms: args.rooms.map((r) => ({ adults: r.adults, childrenAges: r.childrenAges ?? [] })),
    });
    const available = result.options.filter((o) => HOTELS[o.hotel].multiPlan || o.plan === 'SOLO_DESAYUNO');
    // Regla de negocio: sin plan indicado se muestra solo Solo Desayuno y se avisa de los demás planes.
    const planShown = args.plan ?? 'SOLO_DESAYUNO';
    const options = available.filter((o) => o.plan === planShown).map((o) => ({
        // Solo lo que se cotiza. A propósito NO se entregan unidades disponibles, equivalente en USD ni política de cancelación:
        // las cotizaciones no deben mostrarlos.
        hotel: o.hotel,
        hotelName: HOTELS[o.hotel].name,
        roomIndex: o.roomIndex,
        roomId: o.roomId,
        roomName: o.roomName,
        plan: o.plan,
        rateId: o.rateId,
        priceBeforeTax: o.priceBeforeTax,
        priceFinal: o.priceFinal,
      }));
    const otherPlansByHotel: Record<string, string[]> = {};
    if (!args.plan) {
      for (const o of available) {
        if (o.plan === 'SOLO_DESAYUNO') continue;
        const name = HOTELS[o.hotel].name;
        otherPlansByHotel[name] = [...new Set([...(otherPlansByHotel[name] ?? []), o.plan])];
      }
    }
    // Montos legítimos (precios, múltiplos y sumas): reply_to_email rechaza cualquier otro monto en pesos.
    const roomCount = rawArgs.rooms.length;
    const groups = new Map<string, typeof available>();
    for (const o of available) {
      const key = `${o.hotel}|${o.plan}`;
      groups.set(key, [...(groups.get(key) ?? []), o]);
    }
    for (const group of groups.values()) {
      for (const field of ['priceFinal', 'priceBeforeTax'] as const) {
        const pricesByRoom = Array.from({ length: roomCount }, (_, i) => group.filter((o) => o.roomIndex === i).map((o) => o[field]));
        const usable = pricesByRoom.filter((p) => p.length > 0);
        const { amounts, complete } = legitimateTotals(usable);
        for (const a of amounts) state.knownAmounts.add(a);
        if (!complete) state.amountsVerifiable = false;
      }
    }
    // Totales ya sumados por código para la combinación más económica de cada hotel (el modelo NO debe sumar por su cuenta).
    const quoteTotals = [...groups.values()]
      .filter((g) => g[0] && g[0].plan === planShown)
      .map((g) => {
        const cheapestPerRoom = Array.from({ length: roomCount }, (_, i) =>
          g.filter((o) => o.roomIndex === i).sort((a, b) => a.priceFinal - b.priceFinal)[0],
        );
        if (cheapestPerRoom.some((o) => !o)) return null;
        return {
          hotelName: HOTELS[g[0].hotel].name,
          plan: g[0].plan,
          cheapestTotalFinal: cheapestPerRoom.reduce((n, o) => n + o.priceFinal, 0),
          cheapestTotalBeforeTax: cheapestPerRoom.reduce((n, o) => n + o.priceBeforeTax, 0),
          cheapestPerRoom: cheapestPerRoom.map((o) => ({ roomIndex: o.roomIndex, roomName: o.roomName, priceFinal: o.priceFinal })),
        };
      })
      .filter(Boolean);
    for (const t of quoteTotals) {
      state.knownAmounts.add(t!.cheapestTotalFinal);
      state.knownAmounts.add(t!.cheapestTotalBeforeTax);
    }

    // Cerrar el tema: el modelo tiende a insistir en hoteles que simplemente no tienen disponibilidad.
    const withAvailability = new Set(available.map((o) => o.hotel));
    const hotelsWithoutAvailability = Object.values(HOTELS)
      .filter((h) => h.city === args.city && (!args.hotel || h.id === args.hotel) && !withAvailability.has(h.id))
      .map((h) => h.name);
    return {
      checkIn: args.checkIn,
      nights: args.nights,
      hotelsWithoutAvailability,
      planShown,
      ...(planIgnored
        ? { note: 'El cliente no pidió un plan de alimentación: se muestra solo Solo Desayuno. No vuelvas a consultar otros planes; avisa que existen bajo solicitud.' }
        : {}),
      otherPlansAvailableByHotel: otherPlansByHotel,
      quoteTotals,
      options,
    };
  },
});

export const confirmBookingTool = defineTool({
  name: 'confirm_or_check_booking',
  description:
    'Consulta el estado de una reserva existente en el PMS. Requiere el código/localizador y el primer nombre O el primer apellido del titular. ' +
    'Si el correo menciona el hotel, indícalo (la búsqueda es más rápida). Si no se encuentra, el correo se retiene y NO debes responder.',
  schema: z.object({
    locator: locatorSchema,
    guestName: z.string().min(2),
    hotel: hotelEnum.optional(),
  }),
  run: async (args, { deps, state }) => {
    const lookup = await deps.api.getBooking(args);
    if (!lookup.found) return holdEmail(state, 'suppressed', 'Reserva no encontrada');
    if (activeReservations(lookup.reservations).length === 0) {
      return holdEmail(state, 'escalated', 'La reserva figura cancelada en el PMS: la atiende un humano');
    }
    return {
      success: true,
      formattedDetails: formatBookingDetails(HOTELS[lookup.hotel].name, lookup.reservations),
    };
  },
});

export const paymentLinkTool = defineTool({
  name: 'generate_payment_link',
  description:
    'Genera el link de pago de una reserva EXISTENTE (no para reservas nuevas, que ya envían su link al crearse). ' +
    'amount es el valor en COP que el cliente indica en su correo; si no lo indica, NO lo inventes: pídeselo al cliente. ' +
    'Devuelve un summary que debes incluir tal cual en la respuesta.',
  schema: z.object({
    locator: locatorSchema,
    guestName: z.string().min(2),
    amount: z.number().positive().optional(),
    guestPhone: z.string().optional(),
    hotel: hotelEnum.optional(),
  }),
  run: async (args, { deps, state, email, thread }) => {
    if (!args.amount) {
      return { success: false, error: 'Falta el monto. Pide al cliente el valor exacto por el que necesita el link de pago.' };
    }
    // El link se genera solo si el cliente lo pide en SU correo actual. Un soporte de pago ya realizado (o un abono) NO es una petición.
    if (!customerRequestsPaymentLink(email.body)) {
      return holdEmail(state, 'escalated', 'El correo no pide un link de pago (posible soporte de un pago ya realizado)');
    }
    // El monto debe venir del CLIENTE: un monto escrito por nuestro equipo en el hilo no basta.
    const customerTexts = [...thread.filter((m) => !m.fromUs).map((m) => m.body), email.body];
    if (!textsMentionAmount(customerTexts, args.amount)) {
      return {
        success: false,
        error: 'Ese monto no aparece en el correo ni en el hilo. Usa solo el valor que el cliente indicó, o pídeselo.',
      };
    }
    const lookup = await deps.api.getBooking({ locator: args.locator, guestName: args.guestName, hotel: args.hotel });
    if (!lookup.found) return holdEmail(state, 'suppressed', 'Reserva no encontrada para generar link de pago');
    const active = activeReservations(lookup.reservations);
    if (active.length === 0) return holdEmail(state, 'escalated', 'La reserva está cancelada: no se genera link de pago');
    const reservation = active[0];
    // En dry-run no hay efectos externos: el link se simula (crearlo deja un registro real en Autocore).
    let link: { url: string; code: string };
    if (deps.mode === 'dry-run') {
      state.simulatedWrites.push('generate_payment_link');
      link = { url: 'https://pago.simulado/dry-run', code: 'SIMULADO' };
    } else {
      link = await deps.api.createPaymentLink({
        hotel: lookup.hotel,
        guestName: reservation.titular,
        guestEmail: extractAddress(email.from),
        guestPhone: args.guestPhone,
        amount: args.amount,
        checkIn: reservation.checkIn,
        checkOut: reservation.checkOut,
        reference: args.locator,
      });
    }
    const summary = [
      `Link de pago: ${link.url}`,
      link.code ? `Código de pago: ${link.code}` : null,
      `Monto: ${cop(args.amount)}`,
      `Reserva: ${args.locator} - ${HOTELS[lookup.hotel].name}`,
      `Fechas: ${reservation.checkIn} a ${reservation.checkOut}`,
      `Titular: ${reservation.titular}`,
      'Si requiere factura, por favor indíquenos sus datos de facturación respondiendo a este correo.',
    ]
      .filter(Boolean)
      .join('\n');
    state.paymentSummary = summary;
    return { success: true, summary };
  },
});

export const hotelInfoTool = defineTool({
  name: 'get_hotel_info',
  description:
    'Información fija de los hoteles. topic=bank_accounts (requiere hotel; devuelve el texto exacto a copiar), ' +
    'parking (requiere city), events (requiere hotel, o solo city si no es Bogotá; derivar al correo indicado, no cotizar), hotels (lista; city opcional).',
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
        if (args.hotel) return eventsContact(args.hotel);
        // Fuera de Bogotá el correo es el mismo para todos los hoteles: no se pregunta el hotel ni se ofrece una lista.
        if (args.city && args.city !== 'BOGOTA') return eventsContactForCity(args.city);
        return { error: 'Falta el hotel (en Bogotá el correo depende del hotel): pregunta cuál hotel y luego deriva al correo correcto.' };
      }
      case 'hotels': {
        const list = Object.values(HOTELS).filter((h) => !args.city || h.city === args.city);
        return { hotels: list.map((h) => ({ id: h.id, name: h.name, city: h.city, multiPlan: h.multiPlan })) };
      }
    }
  },
});
