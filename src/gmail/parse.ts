import type { gmail_v1 } from 'googleapis';
import { stripQuoted } from '../filters/text';
import type { InboundEmail, ThreadMessage } from '../types';

type Part = gmail_v1.Schema$MessagePart;

export function decodeBase64Url(data: string): string {
  return Buffer.from(data, 'base64url').toString('utf8');
}

export function getHeader(payload: Part | undefined, name: string): string {
  return payload?.headers?.find((h) => h.name?.toLowerCase() === name.toLowerCase())?.value ?? '';
}

export function htmlToText(html: string): string {
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|tr|li)>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function findPart(part: Part | undefined, mime: string): string | null {
  if (!part) return null;
  if (part.mimeType === mime && part.body?.data) return decodeBase64Url(part.body.data);
  for (const child of part.parts ?? []) {
    const found = findPart(child, mime);
    if (found) return found;
  }
  return null;
}

export function extractBody(payload: Part | undefined): string {
  const plain = findPart(payload, 'text/plain');
  if (plain) return plain.trim();
  const html = findPart(payload, 'text/html');
  return html ? htmlToText(html) : '';
}

function dateOf(msg: gmail_v1.Schema$Message): string {
  return getHeader(msg.payload, 'Date') || new Date(Number(msg.internalDate ?? Date.now())).toISOString();
}

/**
 * Clasifica el correo por sus cabeceras estándar (RFC 3834 y listas de correo).
 * Conservador a propósito: solo 'auto-replied' cuenta como respuesta automática; el resto de envíos
 * "automáticos" (p. ej. mesas de ayuda) se tratan como masivos, que se escalan y no se descartan.
 */
export function detectAutomation(payload: Part | undefined): InboundEmail['automation'] {
  const autoSubmitted = getHeader(payload, 'Auto-Submitted').trim().toLowerCase();
  const precedence = getHeader(payload, 'Precedence').trim().toLowerCase();
  const has = (name: string) => getHeader(payload, name) !== '';

  if (
    autoSubmitted.startsWith('auto-replied') ||
    precedence === 'auto_reply' ||
    has('X-Autoreply') ||
    has('X-Autorespond')
  ) {
    return 'auto-reply';
  }
  if (
    has('List-Unsubscribe') ||
    has('List-Id') ||
    ['bulk', 'list', 'junk'].includes(precedence) ||
    (autoSubmitted !== '' && autoSubmitted !== 'no')
  ) {
    return 'bulk';
  }
  return undefined;
}

export function parseInbound(msg: gmail_v1.Schema$Message): InboundEmail {
  const p = msg.payload;
  return {
    id: msg.id!,
    threadId: msg.threadId!,
    from: getHeader(p, 'From'),
    subject: getHeader(p, 'Subject'),
    body: extractBody(p),
    receivedAt: dateOf(msg),
    rfcMessageId: getHeader(p, 'Message-ID') || undefined,
    references: getHeader(p, 'References') || undefined,
    automation: detectAutomation(p),
  };
}

export function parseThreadMessage(msg: gmail_v1.Schema$Message, mailbox: string): ThreadMessage {
  const from = getHeader(msg.payload, 'From');
  return {
    id: msg.id!,
    from,
    date: dateOf(msg),
    body: stripQuoted(extractBody(msg.payload)),
    fromUs: from.toLowerCase().includes(mailbox.toLowerCase()),
  };
}
