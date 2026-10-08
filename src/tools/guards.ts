import type { ThreadMessage } from '../types';

/** ¿Alguno de estos textos contiene exactamente este monto como número (con o sin separadores de miles)? */
export function textsMentionAmount(texts: string[], amount: number): boolean {
  const needle = String(Math.round(amount));
  return texts.some((text) => {
    const tokens = text.match(/\d[\d.,]*/g) ?? [];
    return tokens.some((t) => t.replace(/[.,]00$/, '').replace(/[.,]/g, '') === needle);
  });
}

/** ¿Alguno de NUESTROS mensajes en el hilo contiene exactamente este precio? */
export function threadMentionsPrice(thread: ThreadMessage[], price: number): boolean {
  return textsMentionAmount(
    thread.filter((m) => m.fromUs).map((m) => m.body),
    price,
  );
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
