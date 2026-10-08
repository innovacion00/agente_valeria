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
    channel: 'DESPEGAR',
    agreements: '** Rooms : 1 ... Si es colombiano cobrar IVA',
  });
  const text = formatBookingDetails('Aixo Suites', [reservation]);

  it('includes the structured data', () => {
    expect(text).toContain('Reserva 40725921402 - Aixo Suites');
    expect(text).toContain('Titular: ROBEIRO ANTONIO PENA MONTES');
    expect(text).toContain('Estado: GARANTIZADA');
    expect(text).toContain('Check-in: 2026-10-21');
    expect(text).toContain('Noches: 3');
    expect(text).toContain('Valor total: $619.807 COP');
    expect(text).toContain('Prepagado: $619.807 COP');
  });

  it('never leaks internal notes or the sales channel', () => {
    expect(text).not.toMatch(/IVA/i);
    expect(text).not.toMatch(/DESPEGAR/i);
    expect(text).not.toMatch(/Canal/i);
    expect(text).not.toMatch(/observaciones|acuerdos/i);
  });

  it('separates several records and shows cancelled ones as cancelled', () => {
    const out = formatBookingDetails('Aixo Suites', [
      makeReservation({ status: 'Cancelada', cancelled: true }),
      makeReservation({ status: 'Check In' }),
    ]);
    expect(out).toContain('Estado: Cancelada');
    expect(out).toContain('Estado: Check In');
    expect(out.split('\n\n')).toHaveLength(2);
  });
});
