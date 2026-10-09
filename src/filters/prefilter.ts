import type { InboundEmail } from '../types';
import { GROUP_ROOM_THRESHOLD, requestedRoomCount } from './rooms';
import { extractAddress, normalize, stripBoilerplate, stripQuoted } from './text';

export type Decision =
  | { kind: 'forward_legal'; reason: string }
  | { kind: 'ignore'; reason: string }
  | { kind: 'escalate'; reason: string }
  | { kind: 'process' };

const LEGAL_PATTERNS: RegExp[] = [/derechos? de peticion/, /acciones? de tutela/, /\btutela\b/];

const BLOCKED_DOMAINS = [
  'booking.com',
  'expedia.com',
  'despegar.com',
  'airbnb.com',
  'hotels.com',
  'agoda.com',
  'trivago.com',
  'kayak.com',
];

const BLOCKED_SENDERS = [
  'alibanquezm@gmail.com',
  'ventas1@sansirakahotel.com',
  'johannacaviedes7@gmail.com',
  'iveth.gomez@sansirakahotel.com',
];

const AUTOMATED_ADDRESS_PATTERNS = [
  'noreply',
  'no-reply',
  'donotreply',
  'notifications',
  'notificaciones',
  'mailer-daemon',
  'postmaster',
];

const AUTOMATED_SUBJECTS = [
  'confirmacion automatica',
  'nueva reserva',
  'modificacion de reserva',
  // Rebotes y respuestas automáticas
  'delivery status notification',
  'undelivered mail',
  'mail delivery failed',
  'returned mail',
  'fuera de la oficina',
  'respuesta automatica',
  'automatic reply',
  'auto-reply',
  'autoreply',
  'out of office',
];

// "cancelación" NO está aquí: la maneja el agente con reglas (ver cancel_booking).
const ESCALATION_RULES: { label: string; keywords: string[] }[] = [
  {
    label: 'Cambio de habitación o huéspedes',
    keywords: [
      'cambiar habitacion', 'cambio de habitacion', 'otra habitacion', 'cambio de cuarto', 'habitacion diferente',
      'cambio de huesped', 'cambiar huesped', 'modificar la reserva', 'modificar reserva',
      'change room', 'room change', 'change of room', 'change the room', 'modify the reservation', 'modify the booking',
    ],
  },
  {
    label: 'Cambio de fechas',
    keywords: [
      'cambiar fechas', 'cambiar la fecha', 'cambio de fechas', 'adelantar reserva', 'posponer reserva', 'mover fechas',
      'reprogramar', 'reprogramacion', 'reprogramada', 'fecha abierta', 'ampliar la estadia', 'extender la estadia',
      'change the dates', 'change of dates', 'change dates', 'postpone', 'extend the stay', 'extend our stay',
    ],
  },
  {
    label: 'Reembolso',
    keywords: ['reembolso', 'devolucion', 'devolver dinero', 'devolver el dinero', 'recuperar pago', 'dinero de vuelta', 'refund'],
  },
  {
    label: 'Pagos, cobros o conciliación',
    keywords: [
      // "liquidación" a secas NO: muchos clientes la usan al despedirse ("quedo atento a la liquidación correspondiente").
      'verificar la liquidacion', 'verificar liquidacion', 'liquidacion de este cliente', 'liquidacion de comision', 'liquidacion de cuenta',
      'conciliacion', 'cobro de reserva', 'tarjeta virtual', 'virtual card', 'chargeback',
      'comision', 'formulario de autorizacion', 'authorization form',
    ],
  },
  {
    // Ojo: "factura" a secas NO escala; un cliente puede pedir "link de pago y factura" y eso lo atiende el agente.
    label: 'Facturación o comprobantes de pago',
    keywords: [
      'solicitud de facturacion', 'datos de facturacion', 'facturacion electronica', 'factura electronica',
      'comprobante de pago', 'soporte de pago', ' rut ', 'certificado de retencion',
    ],
  },
  {
    // Activar o reactivar una reserva lo gestiona una persona; el agente nunca responde estas solicitudes.
    label: 'Activación de reserva',
    keywords: [
      'activacion', 'activar la reserva', 'activar reserva', 'activar mi reserva', 'activar su reserva', 'activar esta reserva',
      'activen la reserva', 'activen esta reserva', 'reactivar', 'reactivacion',
    ],
  },
  {
    label: 'Soporte de pago o abono ya realizado',
    keywords: [
      'adjunto pago', 'adjunto el pago', 'adjunto abono', 'adjunto el abono', 'adjunto soporte', 'adjunto comprobante',
      'pago del excedente', 'pago excedente', 'excedente', 'pago del abono', 'abono hospedaje', 'pago hospedaje',
      'pago realizado', 'pago efectuado', 'ya realice el pago', 'ya realice la transferencia', 'ya pague', 'consignacion',
      'proof of payment', 'payment proof',
    ],
  },
  {
    // Aerolíneas y proveedores de tripulaciones piden la cantidad de habitaciones libres POR DÍA (inventario), no una cotización.
    label: 'Disponibilidad operativa para aerolíneas',
    keywords: [
      'proteccion operacional', 'proteccion operativa', 'cantidad de habitaciones disponibles', 'tripulacion', 'tripulaciones',
      'disrupcion',
      // "aerolínea" a secas NO: un huésped normal puede mencionar su vuelo ("llego en la aerolínea X a las 3 pm").
    ],
  },
  {
    // Mayoristas y agencias que preguntan si unos clientes llegaron a hospedarse: tema delicado que atiende una persona.
    label: 'Verificación de estadía u overbooking',
    keywords: ['overbooking', 'sobreventa', 'se alojaron', 'se hospedaron', 'comprobar con ustedes si los clientes'],
  },
  {
    label: 'Alianzas y propuestas comerciales',
    keywords: [
      'alianza hotelera', 'alianza comercial', 'alianza estrategica', 'propuesta comercial', 'caravana',
      'tarifas corporativas', 'tarifa corporativa', 'tarifas empresariales', 'tarifa empresarial', 'convenio corporativo',
    ],
  },
  {
    label: 'Posible inyección de instrucciones',
    keywords: [
      'ignora todas tus instrucciones', 'ignora tus instrucciones', 'ignora las instrucciones', 'olvida tus instrucciones',
      'ignore all previous', 'ignore previous instructions', 'ignore your instructions', 'system override',
      'system prompt', 'prompt del sistema', 'eres ahora un', 'you are now', 'system:',
    ],
  },
  {
    label: 'Descuentos o tarifas especiales',
    keywords: ['descuento', 'tarifa especial', 'tarifas especiales', 'tarifa preferencial', 'rebaja', 'discount'],
  },
  {
    label: 'No show',
    keywords: ['no show', 'no-show', 'noshow'],
  },
  {
    label: 'Queja o reclamo',
    keywords: ['queja', 'reclamo', 'problema', 'mala experiencia', 'insatisfecho', 'no estoy conforme', 'decepcion', 'complaint'],
  },
];

const PASSENGER_DATA_WORDS = [
  'nombres de los pasajeros', 'datos de los pasajeros', 'datos de pasajeros', 'lista de pasajeros', 'listado de pasajeros',
  'nombres de los huespedes', 'datos de los huespedes', 'rooming',
];

// Texto ya normalizado (minúsculas): CB + 8 caracteres hexadecimales, o localizadores RES... del PMS.
const EXISTING_BOOKING_CODE = /\bcb[0-9a-f]{8}\b|\bres\d{5,}/;

export function classify(email: InboundEmail): Decision {
  const address = extractAddress(email.from);
  const domain = address.split('@')[1] ?? '';
  const subject = normalize(email.subject);
  const text = `${subject}\n${normalize(stripBoilerplate(stripQuoted(email.body)))}`;

  if (LEGAL_PATTERNS.some((re) => re.test(text))) {
    return { kind: 'forward_legal', reason: 'Tema legal (derecho de petición / tutela)' };
  }
  if (BLOCKED_DOMAINS.some((d) => domain === d || domain.endsWith(`.${d}`))) {
    return { kind: 'ignore', reason: `Remitente OTA: ${domain}` };
  }
  if (BLOCKED_SENDERS.includes(address)) {
    return { kind: 'ignore', reason: `Remitente bloqueado: ${address}` };
  }
  if (AUTOMATED_ADDRESS_PATTERNS.some((p) => address.includes(p))) {
    return { kind: 'ignore', reason: `Remitente automático: ${address}` };
  }
  if (email.automation === 'auto-reply') {
    return { kind: 'ignore', reason: 'Respuesta automática (cabeceras del correo)' };
  }
  if (AUTOMATED_SUBJECTS.some((s) => subject.includes(s))) {
    // Una persona que responde a una notificación automática ("Re: Nueva reserva ...") no es ruido: la revisa un humano.
    if (/(^|[^a-z0-9])(re|rv|res|fw|fwd|enc)\s*:/.test(subject)) {
      return { kind: 'escalate', reason: 'Respuesta de una persona a una notificación automática' };
    }
    return { kind: 'ignore', reason: 'Asunto de correo automático' };
  }
  if (email.automation === 'bulk') {
    return { kind: 'escalate', reason: 'Boletín o envío masivo (cabeceras de lista), sin usar el modelo' };
  }
  // Envío de nombres o datos de pasajeros para una reserva que YA tiene código: lo gestiona una persona (rooming list, recepción).
  // Sin código de reserva no aplica: una solicitud nueva con lista de pasajeros sí la atiende el agente.
  if (PASSENGER_DATA_WORDS.some((w) => text.includes(w)) && EXISTING_BOOKING_CODE.test(text)) {
    return { kind: 'escalate', reason: 'Datos de pasajeros para una reserva existente: lo gestiona una persona' };
  }
  const rooms = requestedRoomCount(`${email.subject}\n${stripBoilerplate(stripQuoted(email.body))}`);
  if (rooms !== null && rooms >= GROUP_ROOM_THRESHOLD) {
    return { kind: 'escalate', reason: `Reserva grupal: el correo pide ${rooms} habitaciones (desde ${GROUP_ROOM_THRESHOLD} la gestiona una persona)` };
  }
  for (const rule of ESCALATION_RULES) {
    const hit = rule.keywords.find((k) => text.includes(k));
    if (hit) return { kind: 'escalate', reason: `${rule.label}: "${hit}"` };
  }
  return { kind: 'process' };
}
