import type { gmail_v1 } from 'googleapis';
import { getHeader } from './parse';

// Un borrador NUNCA cuenta como respuesta enviada, y la papelera y el spam no son correos por atender.
const IGNORED_LABELS = ['DRAFT', 'TRASH', 'SPAM'];

/**
 * Devuelve el mensaje del hilo que está pendiente de respuesta: el último mensaje real del hilo,
 * si NO lo escribimos nosotros. Si el último mensaje es nuestro, el hilo ya está respondido (null).
 * Se ignoran borradores, papelera y spam. Los mensajes del hilo vienen en orden cronológico.
 */
export function pickPendingMessage(
  messages: gmail_v1.Schema$Message[],
  mailbox: string,
): gmail_v1.Schema$Message | null {
  const real = messages.filter((m) => !(m.labelIds ?? []).some((label) => IGNORED_LABELS.includes(label)));
  const last = real.at(-1);
  if (!last) return null;
  const from = getHeader(last.payload, 'From').toLowerCase();
  return from.includes(mailbox.toLowerCase()) ? null : last;
}
