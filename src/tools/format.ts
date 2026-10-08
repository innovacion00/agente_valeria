import type { PmsReservation } from '../api/booking-api';

export function cop(amount: number): string {
  return `$${Math.round(amount).toLocaleString('es-CO')} COP`;
}

export function activeReservations(reservations: PmsReservation[]): PmsReservation[] {
  return reservations.filter((r) => !r.cancelled);
}

function nightsBetween(checkIn: string, checkOut: string): number {
  const ms = new Date(`${checkOut}T00:00:00Z`).getTime() - new Date(`${checkIn}T00:00:00Z`).getTime();
  return Math.round(ms / 86_400_000);
}

/**
 * Texto determinista (sin emojis) para el CLIENTE con los datos de su reserva vigente.
 * A propósito NO incluye:
 *  - el canal de venta ni "acuerdos y observaciones": el PMS mezcla ahí notas internas del hotel;
 *  - el estado, el valor total ni los pagos: no se informan por correo.
 * Solo se muestran reservas vigentes; las canceladas las filtra quien llama (se escalan a un humano).
 */
export function formatBookingDetails(hotelName: string, reservations: PmsReservation[]): string {
  const blocks = activeReservations(reservations).map((r) =>
    [
      `Reserva ${r.locator || r.code} - ${hotelName}`,
      `Titular: ${r.titular}`,
      `Check-in: ${r.checkIn}`,
      `Check-out: ${r.checkOut}`,
      `Noches: ${nightsBetween(r.checkIn, r.checkOut)}`,
    ].join('\n'),
  );
  return blocks.join('\n\n');
}
