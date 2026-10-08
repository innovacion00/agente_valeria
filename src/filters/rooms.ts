import { normalize } from './text';

/** Desde este número de habitaciones la reserva es "grupal" y la gestiona una persona. */
export const GROUP_ROOM_THRESHOLD = 10;

const WORD_NUMBERS: Record<string, number> = {
  diez: 10, once: 11, doce: 12, trece: 13, catorce: 14, quince: 15, dieciseis: 16, diecisiete: 17,
  dieciocho: 18, diecinueve: 19, veinte: 20, treinta: 30, cuarenta: 40, cincuenta: 50,
};

const ROOM_WORD = '(?:habitaciones|habitacion|habs?\\.?|cuartos|rooms?)';

/**
 * Mayor cantidad de habitaciones que el texto pide en una sola mención ("12 habitaciones", "quince habitaciones").
 * Solo cuenta el número que PRECEDE a la palabra habitación (así "habitación 101" no cuenta). null si no hay ninguna mención.
 */
export function requestedRoomCount(text: string): number | null {
  const t = normalize(text);
  const counts: number[] = [];
  for (const m of t.matchAll(new RegExp(`\\b(\\d{1,3})\\s*(?:x\\s*)?${ROOM_WORD}\\b`, 'g'))) counts.push(Number(m[1]));
  for (const [word, value] of Object.entries(WORD_NUMBERS)) {
    if (new RegExp(`\\b${word}\\s+${ROOM_WORD}\\b`).test(t)) counts.push(value);
  }
  return counts.length ? Math.max(...counts) : null;
}
