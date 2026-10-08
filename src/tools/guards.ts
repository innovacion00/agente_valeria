import type { ThreadMessage } from '../types';

/** ¿Alguno de NUESTROS mensajes en el hilo contiene exactamente este precio como número? */
export function threadMentionsPrice(thread: ThreadMessage[], price: number): boolean {
  const needle = String(Math.round(price));
  return thread
    .filter((m) => m.fromUs)
    .some((m) => {
      const tokens = m.body.match(/\d[\d.,]*/g) ?? [];
      return tokens.some((t) => t.replace(/[.,]00$/, '').replace(/[.,]/g, '') === needle);
    });
}

const EMOJI = /[\p{Extended_Pictographic}️‍]/gu;

export function stripEmoji(text: string): string {
  return text.replace(EMOJI, '');
}

export function finalizeBody(body: string, signature: string): string {
  const clean = stripEmoji(body).replace(/[ \t]+\n/g, '\n').trim();
  const sig = signature.trim();
  return clean.includes(sig) ? clean : `${clean}\n\n${sig}`;
}
