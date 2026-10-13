import { z } from 'zod';
import { evaluateCancellation } from '../config/cancellation';
import { HOTEL_IDS, HOTELS } from '../knowledge/hotels';
import { GROUP_ROOM_THRESHOLD } from '../filters/rooms';
import { extractCopAmounts } from './amounts';
import { holdEmail } from './context';
import { defineTool } from './define';
import { locatorSchema } from './schemas';
import { activeReservations, cop } from './format';
import { finalizeBody, stripEmoji, threadMentionsPrice } from './guards';

const hotelEnum = z.enum(HOTEL_IDS);
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Formato YYYY-MM-DD');

/** Solo las reservas creadas por este canal (chatbot de Autocore) se cancelan automáticamente. */
const CHATBOT_LOCATOR = /^CB[0-9A-F]{8}$/i;
const CANCELLABLE_STATUSES = ['garantizada', 'confirmada'];

const QUOTE_FORBIDDEN: { pattern: RegExp; message: string }[] = [
  {
    pattern: /equivalente (?:a|en) USD|\bUSD\b\s?\$?\s?\d|\d\s?USD\b|aprox\.?\s*(?:USD|US\$)/i,
    message: 'No incluyas el equivalente en dólares (USD) en las respuestas: quita esa parte y deja solo los valores en COP.',
  },
  {
    pattern: /pol[ií]tica de cancelaci[oó]n/i,
    message: 'No incluyas la política de cancelación en las respuestas: quita esa parte.',
  },
  {
    pattern: /\b\d+\s+(?:unidades|habitaciones)\s+disponibles\b|unidades disponibles\s*:|\(\d+\s+disponibles\)/i,
    message: 'No indiques cuántas habitaciones hay disponibles: cotiza solo las habitaciones y cantidades que el cliente pidió.',
  },
];

/** Dirección de correo de un remitente ("Ana <ana@x.com>" -> "ana@x.com"). */
function senderAddress(from: string): string {
  return from.match(/<([^>]+)>/)?.[1].trim() ?? from.trim();
}

/** Notas de la reserva en Autocore: especificaciones de lo reservado y quién la creó. */
export function bookingNotes(
  b: { hotel: keyof typeof HOTELS; checkIn: string; nights: number; quotedPrice: number },
  rooms: { roomId: string; rateId: string; adults: number; childrenAges: number[] }[],
  from: string,
): string {
  const detail = rooms
    .map((r, i) => `Hab ${i + 1}: ${r.adults} adulto(s)${r.childrenAges.length ? `, niños de ${r.childrenAges.join(', ')} años` : ', sin niños'} (room ${r.roomId}, tarifa ${r.rateId})`)
    .join('; ');
  return `${HOTELS[b.hotel].name}, entrada ${b.checkIn}, ${b.nights} noche(s), ${detail}. Total cotizado: ${cop(b.quotedPrice)}. Reserva creada por valeria Correos ${senderAddress(from)}`;
}

export const createBookingTool = defineTool({
  name: 'create_booking',
  description:
    'Crea una reserva nueva (queda pendiente de pago y el sistema envía el link de pago al correo del huésped). SOLO después de haber enviado ' +
    'una cotización en este hilo con ese precio exacto y con todos los datos del huésped. Usa roomId y rateId de check_availability. ' +
    'quotedPrice es el TOTAL final (con IVA) en COP de todas las habitaciones, tal como se cotizó.',
  schema: z.object({
    hotel: hotelEnum,
    checkIn: date,
    nights: z.number().int().min(1).max(60),
    rooms: z
      .array(
        z.object({
          roomId: z.string().min(1),
          rateId: z.string().min(1),
          adults: z.number().int().min(1),
          childrenAges: z.array(z.number().int().min(0).max(17)).default([]),
        }),
      )
      .min(1),
    guest: z.object({
      firstName: z.string().min(2),
      lastName: z.string().min(2),
      email: z.string().email(),
      phone: z.string().min(7),
    }),
    quotedPrice: z.number().positive(),
  }),
  run: async (args, { deps, thread, state, email }) => {
    if (args.rooms.length >= GROUP_ROOM_THRESHOLD) {
      return holdEmail(state, 'escalated', `Reserva grupal de ${args.rooms.length} habitaciones: la gestiona una persona`);
    }
    if (!threadMentionsPrice(thread, args.quotedPrice)) {
      return {
        success: false,
        error: 'Ese precio no fue cotizado antes en este hilo. Cotiza primero con check_availability, envía la cotización y espera la confirmación del cliente.',
      };
    }
    const rooms = args.rooms.map((r) => ({ ...r, childrenAges: r.childrenAges ?? [] }));

    // Revalida habitación, tarifa y precio contra la disponibilidad vigente.
    const availability = await deps.api.checkAvailability({
      city: HOTELS[args.hotel].city,
      hotel: args.hotel,
      checkIn: args.checkIn,
      nights: args.nights,
      rooms: rooms.map((r) => ({ adults: r.adults, childrenAges: r.childrenAges })),
    });
    let total = 0;
    for (const [index, room] of rooms.entries()) {
      const option = availability.options.find(
        (o) => o.roomIndex === index && o.roomId === room.roomId && o.rateId === room.rateId,
      );
      if (!option) {
        return {
          success: false,
          error: `La habitación ${room.roomId} con la tarifa ${room.rateId} ya no está disponible para la habitación ${index + 1}. Vuelve a consultar disponibilidad.`,
        };
      }
      total += option.priceFinal;
    }
    if (Math.round(total) !== Math.round(args.quotedPrice)) {
      return {
        success: false,
        error: `El precio vigente es ${cop(total)}, distinto al cotizado (${cop(args.quotedPrice)}). Informa al cliente antes de reservar.`,
      };
    }

    if (deps.mode !== 'auto') {
      state.simulatedWrites.push('create_booking');
      return { success: true, simulated: true, locator: 'SIMULADO', message: 'SIMULADO: no se creó ninguna reserva real (modo sin ejecución).' };
    }
    const created = await deps.api.createBooking({
      hotel: args.hotel,
      checkIn: args.checkIn,
      nights: args.nights,
      rooms,
      guest: args.guest,
      notes: bookingNotes(args, rooms, email.from),
      sendLink: true,
    });
    return {
      success: true,
      locator: created.locator,
      message: created.message,
      note: 'La reserva queda pendiente de pago. El sistema envía el link de pago al correo del huésped.',
    };
  },
});

export const cancelBookingTool = defineTool({
  name: 'cancel_booking',
  description:
    'Cancela una reserva SOLO si el cliente lo pide de forma explícita e inequívoca. Verifica identidad en el PMS (código + nombre), que la reserva ' +
    'sea cancelable y la política de cancelación; si algo no se cumple, el correo se retiene para un humano y NO debes responder. ' +
    'Si la solicitud es ambigua, usa escalate_to_human.',
  schema: z.object({
    locator: locatorSchema,
    guestName: z.string().min(2),
    hotel: hotelEnum.optional(),
    explicitRequest: z.boolean().describe('true solo si el cliente pide cancelar de forma clara'),
  }),
  run: async (args, { deps, state }) => {
    if (!args.explicitRequest) return holdEmail(state, 'escalated', 'Solicitud de cancelación no explícita');
    if (!CHATBOT_LOCATOR.test(args.locator.trim())) {
      return holdEmail(state, 'escalated', 'El localizador no es de una reserva directa (CB…): la cancelación es manual');
    }
    const lookup = await deps.api.getBooking({ locator: args.locator.trim(), guestName: args.guestName, hotel: args.hotel });
    if (!lookup.found) return holdEmail(state, 'escalated', 'No se pudo verificar la reserva/titular para cancelar');

    const active = activeReservations(lookup.reservations);
    if (active.length === 0) return holdEmail(state, 'escalated', 'La reserva ya figura cancelada en el PMS');
    if (active.some((r) => !CANCELLABLE_STATUSES.includes(r.status.toLowerCase()))) {
      return holdEmail(state, 'escalated', `Estado de la reserva no permite cancelación automática: ${active.map((r) => r.status).join(', ')}`);
    }
    if (active.some((r) => r.guestPaid > 0 || r.prepaid > 0)) {
      return holdEmail(state, 'escalated', 'La reserva tiene pagos registrados: la devolución debe gestionarla un humano');
    }
    const checkIn = active.map((r) => r.checkIn).sort()[0];
    // El PMS no informa la tarifa: se aplica la regla por defecto del hotel.
    const decision = evaluateCancellation(deps.policies, {
      hotel: lookup.hotel,
      rateCode: '',
      checkIn,
      now: deps.now(),
    });
    if (!decision.allowed) return holdEmail(state, 'escalated', `Cancelación no automática: ${decision.reason}`);

    if (deps.mode !== 'auto') {
      state.simulatedWrites.push('cancel_booking');
      return { cancelled: true, simulated: true, message: 'SIMULADO: no se canceló ninguna reserva real (modo sin ejecución).' };
    }
    const res = await deps.api.cancelBooking({ locator: args.locator.trim() });
    if (!res.cancelled) return holdEmail(state, 'escalated', `Autocore no pudo cancelar: ${res.message}`);
    return { cancelled: true, message: res.message };
  },
});

export const escalateTool = defineTool({
  name: 'escalate_to_human',
  description:
    'Retiene el correo para un agente humano cuando la solicitud es ambigua, delicada o fuera de tu alcance (por ejemplo hoteles que no atiendes). Después de usarla, NO respondas.',
  schema: z.object({ reason: z.string().min(3) }),
  run: async (args, { state }) => holdEmail(state, 'escalated', args.reason),
});

export const replyTool = defineTool({
  name: 'reply_to_email',
  description:
    'Responde al correo actual. Escribe solo el cuerpo (sin firma: se añade sola, sin emojis). Solo se puede usar una vez.',
  schema: z.object({ body: z.string().min(10) }),
  run: async (args, { deps, state, email, thread }) => {
    if (state.hold) return { success: false, error: `No se puede responder: ${state.hold.reason}` };
    if (state.replied) return { success: false, error: 'Este correo ya fue respondido.' };
    const cleaned = stripEmoji(args.body);
    if (state.paymentSummary && !cleaned.includes(stripEmoji(state.paymentSummary).trim())) {
      return {
        success: false,
        error: 'Debes incluir el summary del link de pago EXACTAMENTE como lo devolvió generate_payment_link.',
      };
    }
    // Todo monto en pesos de la respuesta debe provenir de las herramientas o del propio cliente: el modelo se equivoca al sumar.
    if (state.amountsVerifiable) {
      const allowed = new Set<number>([
        ...state.knownAmounts,
        ...extractCopAmounts([email.body, ...thread.map((m) => m.body), state.paymentSummary ?? ''].join('\n')),
      ]);
      const unknown = [...new Set(extractCopAmounts(cleaned))].filter((a) => !allowed.has(a));
      if (unknown.length > 0) {
        return {
          success: false,
          error:
            `Estos montos en pesos no provienen de las herramientas ni del cliente: ${unknown.map(cop).join(', ')}. ` +
            'Usa EXACTAMENTE los precios que devolvió check_availability y los totales de quoteTotals; no hagas sumas propias ni inventes montos.',
        };
      }
    }
    // Las cotizaciones no deben mostrar dólares, política de cancelación ni cuántas habitaciones hay disponibles.
    const forbidden = QUOTE_FORBIDDEN.find((f) => f.pattern.test(cleaned));
    if (forbidden) return { success: false, error: forbidden.message };
    let final = finalizeBody(args.body, deps.signature);
    if (state.simulatedWrites.length > 0) {
      final = `[BORRADOR: acciones simuladas que NO se ejecutaron en el sistema: ${state.simulatedWrites.join(', ')}]\n\n${final}`;
    }
    state.replied = await deps.outbox.reply(email, final);
    return { success: true, result: state.replied };
  },
});
