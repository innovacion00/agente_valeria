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
 * Texto determinista (sin emojis) para el CLIENTE con el estado de la reserva según el PMS.
 * A propósito NO incluye el canal de venta ni "acuerdos y observaciones": el PMS mezcla ahí notas
 * internas del hotel (por ejemplo instrucciones de cobro de IVA) que el huésped no debe ver.
 */
export function formatBookingDetails(hotelName: string, reservations: PmsReservation[]): string {
  const blocks = reservations.map((r) => {
    const lines = [
      `Reserva ${r.locator || r.code} - ${hotelName}`,
      `Titular: ${r.titular}`,
      `Estado: ${r.cancelled ? 'Cancelada' : r.status}`,
      `Check-in: ${r.checkIn}`,
      `Check-out: ${r.checkOut}`,
      `Noches: ${nightsBetween(r.checkIn, r.checkOut)}`,
    ];
    if (r.price > 0) lines.push(`Valor total: ${cop(r.price)}`);
    if (r.prepaid > 0) lines.push(`Prepagado: ${cop(r.prepaid)}`);
    if (r.guestPaid > 0) lines.push(`Pagos del huésped: ${cop(r.guestPaid)}`);
    return lines.join('\n');
  });
  return blocks.join('\n\n');
}
