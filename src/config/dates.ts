/** Fecha (YYYY-MM-DD) en hora de Colombia, que no tiene horario de verano (UTC-5 fijo). */
export function bogotaDate(now: Date): string {
  return new Date(now.getTime() - 5 * 3_600_000).toISOString().slice(0, 10);
}
