import type { PmsReservation } from '../api/booking-api';

export function cop(amount: number): string {
  return `$${Math.round(amount).toLocaleString('es-CO')} COP`;
}

export function activeReservations(reservations: PmsReservation[]): PmsReservation[] {
  return reservations.filter((r) => !r.cancelled);
}

/** Texto determinista (sin emojis) con el estado de la reserva según el PMS. */
export function formatBookingDetails(hotelName: string, reservations: PmsReservation[]): string {
  const blocks = reservations.map((r) => {
    const lines = [
      `Reserva ${r.locator || r.code} - ${hotelName}`,
      `Titular: ${r.titular}`,
      `Estado: ${r.cancelled ? 'Cancelada' : r.status}`,
      `Check-in: ${r.checkIn}`,
      `Check-out: ${r.checkOut}`,
    ];
    if (r.channel) lines.push(`Canal de venta: ${r.channel}`);
    if (r.price > 0) lines.push(`Valor total: ${cop(r.price)}`);
    if (r.prepaid > 0) lines.push(`Prepagado: ${cop(r.prepaid)}`);
    if (r.guestPaid > 0) lines.push(`Pagos del huésped: ${cop(r.guestPaid)}`);
    if (r.agreements) lines.push(`Acuerdos y observaciones: ${r.agreements}`);
    return lines.join('\n');
  });
  return blocks.join('\n\n');
}
