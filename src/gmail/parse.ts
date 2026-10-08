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
