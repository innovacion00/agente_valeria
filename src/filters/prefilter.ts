import type { InboundEmail } from '../types';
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
    label: 'Cambio de habitación',
    keywords: ['cambiar habitacion', 'cambio de habitacion', 'otra habitacion', 'cambio de cuarto', 'habitacion diferente'],
  },
  {
    label: 'Cambio de fechas',
    keywords: ['cambiar fechas', 'cambiar la fecha', 'cambio de fechas', 'adelantar reserva', 'posponer reserva', 'mover fechas', 'reprogramar'],
  },
  {
    label: 'Reembolso',
    keywords: ['reembolso', 'devolucion', 'devolver dinero', 'devolver el dinero', 'recuperar pago', 'dinero de vuelta'],
  },
  {
    label: 'Queja o reclamo',
    keywords: ['queja', 'reclamo', 'problema', 'mala experiencia', 'insatisfecho', 'no estoy conforme', 'decepcion'],
  },
];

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
  if (AUTOMATED_SUBJECTS.some((s) => subject.includes(s))) {
    return { kind: 'ignore', reason: 'Asunto de correo automático' };
  }
  for (const rule of ESCALATION_RULES) {
    const hit = rule.keywords.find((k) => text.includes(k));
    if (hit) return { kind: 'escalate', reason: `${rule.label}: "${hit}"` };
  }
  return { kind: 'process' };
}
