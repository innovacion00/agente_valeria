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

const FOOD_PLAN_WORDS = [
  'pension', 'almuerzo', 'cena', 'alimentacion', 'todo incluido', 'all inclusive', 'half board', 'full board', 'meal plan', 'plan de comida',
];

/** ¿El cliente habló de un plan de alimentación (media pensión, pensión completa, almuerzo, cena...) en su correo o en el hilo? */
export function customerMentionsFoodPlan(customerTexts: string[]): boolean {
  const text = customerTexts.join(' ').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  return FOOD_PLAN_WORDS.some((w) => text.includes(w));
}

const PAYMENT_LINK_WORDS = [
  'link', 'enlace', 'liga de pago', 'payment link', 'pay link', 'pagar', 'forma de pago', 'formas de pago', 'como pago', 'como puedo pagar',
];

/** ¿El correo actual del cliente PIDE un link o una forma de pagar? (un soporte de pago ya hecho NO cuenta) */
export function customerRequestsPaymentLink(emailBody: string): boolean {
  const text = emailBody.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  return PAYMENT_LINK_WORDS.some((w) => text.includes(w));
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
