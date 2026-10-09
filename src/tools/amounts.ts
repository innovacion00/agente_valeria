/** Montos en pesos por debajo de esto se ignoran al verificar (así no se confunden con dólares como "$217,93"). */
const MIN_COP_AMOUNT = 20_000;

/** Convierte "538.000", "538,000.00" o "1.207,48" a número; los dos últimos decimales se descartan. */
export function parseAmountToken(token: string): number {
  // Un punto o coma al final es puntuación de la frase ("$217.93."), no parte del número.
  const withoutDecimals = token.replace(/[.,]+$/, '').replace(/[.,]\d{1,2}$/, '');
  return Number(withoutDecimals.replace(/[.,]/g, ''));
}

/**
 * Montos en pesos escritos en un texto: los que van precedidos de "$" o seguidos de "COP".
 * Los dólares (USD 217,93) se ignoran porque son pequeños y no van con "COP".
 */
export function extractCopAmounts(text: string): number[] {
  const found: number[] = [];
  const patterns = [/\$\s?(\d[\d.,]*)/g, /(\d[\d.,]*)\s*COP\b/gi];
  for (const re of patterns) {
    for (const m of text.matchAll(re)) {
      const value = parseAmountToken(m[1]);
      if (Number.isFinite(value) && value >= MIN_COP_AMOUNT) found.push(value);
    }
  }
  return [...new Set(found)];
}

/**
 * Todos los totales que una cotización honesta puede mostrar para un hotel y plan:
 *  - cada precio individual y sus múltiplos (3 x $618.685),
 *  - combinaciones de dos tipos de habitación (2 dobles + 1 triple),
 *  - la suma de elegir una opción por cada habitación pedida.
 * `pricesByRoom[i]` son los precios posibles de la habitación i.
 */
export function legitimateTotals(pricesByRoom: number[][], maxSetSize = 50_000): { amounts: Set<number>; complete: boolean } {
  const amounts = new Set<number>();
  const rooms = pricesByRoom.length;
  const singles = [...new Set(pricesByRoom.flat())];

  for (const p of singles) for (let k = 1; k <= rooms; k++) amounts.add(p * k);
  for (const a of singles) {
    for (const b of singles) {
      if (a === b) continue;
      for (let k = 1; k < rooms; k++) for (let m = 1; k + m <= rooms; m++) amounts.add(a * k + b * m);
    }
  }

  let sums = new Set<number>([0]);
  for (const prices of pricesByRoom) {
    const next = new Set<number>();
    for (const s of sums) for (const p of prices) next.add(s + p);
    sums = next;
    if (sums.size > maxSetSize) return { amounts, complete: false };
  }
  for (const s of sums) if (s > 0) amounts.add(s);
  return { amounts, complete: true };
}
