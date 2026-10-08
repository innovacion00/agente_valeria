import { describe, it, expect } from 'vitest';
import { formatBookingDetails } from '../src/tools/format';
import { makeReservation } from './helpers/fakes';

describe('formatBookingDetails (texto para el cliente)', () => {
  const reservation = makeReservation({
    code: '',
    locator: '40725921402',
    titular: 'ROBEIRO ANTONIO PENA MONTES',
    checkIn: '2026-10-21',
    checkOut: '2026-10-24',
    price: 619807,
    prepaid: 619807,
    guestPaid: 100000,
    channel: 'DESPEGAR',
    agreements: '** Rooms : 1 ... Si es colombiano cobrar IVA',
  });
  const text = formatBookingDetails('Aixo Suites', [reservation]);

  it('includes only identification and dates', () => {
    expect(text).toBe(
      [
        'Reserva 40725921402 - Aixo Suites',
        'Titular: ROBEIRO ANTONIO PENA MONTES',
        'Check-in: 2026-10-21',
        'Check-out: 2026-10-24',
        'Noches: 3',
      ].join('\n'),
    );
  });

  it('never shows status, amounts, payments, channel or internal notes', () => {
    expect(text).not.toMatch(/estado|garantizada/i);
    expect(text).not.toMatch(/valor|\$|COP|prepag|pago/i);
    expect(text).not.toMatch(/IVA/i);
    expect(text).not.toMatch(/DESPEGAR|canal/i);
    expect(text).not.toMatch(/observaciones|acuerdos/i);
  });

  it('shows only active records when a locator has several', () => {
    const out = formatBookingDetails('Aixo Suites', [
      makeReservation({ code: 'OLD', status: 'Cancelada', cancelled: true }),
      makeReservation({ code: 'NEW', status: 'Check In' }),
    ]);
    expect(out).toContain('Reserva NEW');
    expect(out).not.toContain('OLD');
    expect(out.split('\n\n')).toHaveLength(1);
  });
});
