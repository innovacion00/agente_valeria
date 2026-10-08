import type { gmail_v1 } from 'googleapis';
import { getHeader } from './parse';

// Un borrador NUNCA cuenta como mensaje enviado, y la papelera y el spam no son correos por atender.
const IGNORED_LABELS = ['DRAFT', 'TRASH', 'SPAM'];

type Message = gmail_v1.Schema$Message;

const hasLabel = (m: Message, label: string) => (m.labelIds ?? []).includes(label);

/** Mensajes realmente enviados o recibidos: sin borradores, papelera ni spam. */
export function isRealMessage(m: Message): boolean {
  return !(m.labelIds ?? []).some((label) => IGNORED_LABELS.includes(label));
}

/**
 * Devuelve el mensaje del hilo que está pendiente de respuesta, o null si no hay nada que atender.
 * Es el último mensaje real del hilo, siempre que:
 *  - NO lo hayamos escrito nosotros (si es nuestro, el hilo ya está respondido), y
 *  - NO haya un borrador posterior (alguien ya está preparando la respuesta: no se escribe encima).
 * Los mensajes del hilo vienen en orden cronológico.
 */
export function pickPendingMessage(messages: Message[], mailbox: string): Message | null {
  const last = messages.filter(isRealMessage).at(-1);
  if (!last) return null;

  const draftAfter = messages.slice(messages.indexOf(last) + 1).some((m) => hasLabel(m, 'DRAFT'));
  if (draftAfter) return null;

  const from = getHeader(last.payload, 'From').toLowerCase();
  return from.includes(mailbox.toLowerCase()) ? null : last;
}
