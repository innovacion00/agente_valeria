import { describe, it, expect } from 'vitest';
import { checkAvailabilityTool, confirmBookingTool, paymentLinkTool, hotelInfoTool } from '../src/tools/read-tools';
import { makeCtx, makeEmail } from './helpers/fakes';
import type { RoomOption } from '../src/api/booking-api';

const option = (over: Partial<RoomOption>): RoomOption => ({
  hotel: 'AZUAN',
  roomType: 'Doble Estándar',
  unitsAvailable: 3,
  plan: 'SOLO_DESAYUNO',
  rateCode: 'STD',
  priceBeforeTax: 452000,
  priceFinal: 538000,
  refundable: true,
  cancellationText: 'Hasta 72 horas antes',
  ...over,
});

describe('check_availability', () => {
  const args = JSON.stringify({
    city: 'CARTAGENA',
    checkIn: '2026-12-15',
    nights: 2,
    rooms: [{ adults: 2 }],
  });

  it('returns API options', async () => {
    const ctx = makeCtx();
    ctx.api.availability = { options: [option({})] };
    const r = (await checkAvailabilityTool.execute(args, ctx)) as { options: RoomOption[] };
    expect(r.options).toHaveLength(1);
  });

  it('drops non-breakfast plans for hotels that are not multi-plan', async () => {
    const ctx = makeCtx();
    ctx.api.availability = {
      options: [option({}), option({ plan: 'MEDIA_PENSION' }), option({ hotel: 'AIXO', plan: 'MEDIA_PENSION' })],
    };
    const r = (await checkAvailabilityTool.execute(args, ctx)) as { options: RoomOption[] };
    expect(r.options.map((o) => `${o.hotel}:${o.plan}`)).toEqual(['AZUAN:SOLO_DESAYUNO', 'AIXO:MEDIA_PENSION']);
  });

  it('rejects invalid dates', async () => {
    const bad = JSON.stringify({ city: 'CARTAGENA', checkIn: '15/12/2026', nights: 2, rooms: [{ adults: 2 }] });
    const r = (await checkAvailabilityTool.execute(bad, makeCtx())) as { error: string };
    expect(r.error).toMatch(/inválidos/);
  });
});

describe('confirm_or_check_booking', () => {
  const args = JSON.stringify({ locator: 'CBC7D1D367', guestName: 'Pérez' });

  it('returns details when found', async () => {
    const ctx = makeCtx();
    ctx.api.booking = {
      success: true,
      booking: {
        locator: 'CBC7D1D367', hotel: 'AZUAN', guestName: 'Juan Pérez', status: 'Garantizada',
        checkIn: '2026-12-15', checkOut: '2026-12-17', rateCode: 'STD', totalPrice: 538000, deposit: 0,
        formattedDetails: 'Reserva garantizada...',
      },
    };
    const r = (await confirmBookingTool.execute(args, ctx)) as { success: boolean; formattedDetails: string };
    expect(r.success).toBe(true);
    expect(r.formattedDetails).toBe('Reserva garantizada...');
    expect(ctx.state.hold).toBeUndefined();
  });

  it('holds (suppresses) the email when not found', async () => {
    const ctx = makeCtx();
    const r = (await confirmBookingTool.execute(args, ctx)) as { success: boolean };
    expect(r.success).toBe(false);
    expect(ctx.state.hold?.kind).toBe('suppressed');
  });
});

describe('generate_payment_link', () => {
  const args = JSON.stringify({ locator: '5732280532', guestName: 'Pérez' });

  it('uses the sender address, stores the summary verbatim', async () => {
    const ctx = makeCtx({ email: makeEmail({ from: 'Juan <juan@gmail.com>' }) });
    let seen: unknown;
    ctx.api.createPaymentLink = async (q) => {
      seen = q;
      return { url: 'https://pay/x', paymentCode: 'P1', amount: 538000, summary: 'Link: https://pay/x' };
    };
    const r = (await paymentLinkTool.execute(args, ctx)) as { success: boolean; summary: string };
    expect(r.success).toBe(true);
    expect(ctx.state.paymentSummary).toBe('Link: https://pay/x');
    expect((seen as { guestEmail: string }).guestEmail).toBe('juan@gmail.com');
  });

  it('suppresses the email when the booking does not exist', async () => {
    const ctx = makeCtx();
    ctx.api.payment = null;
    const r = (await paymentLinkTool.execute(args, ctx)) as { success: boolean };
    expect(r.success).toBe(false);
    expect(ctx.state.hold?.kind).toBe('suppressed');
  });
});

describe('get_hotel_info', () => {
  it('requires a hotel for bank accounts', async () => {
    const r = (await hotelInfoTool.execute(JSON.stringify({ topic: 'bank_accounts' }), makeCtx())) as { error: string };
    expect(r.error).toMatch(/hotel/i);
  });

  it('returns the exact bank text for the hotel', async () => {
    const r = (await hotelInfoTool.execute(
      JSON.stringify({ topic: 'bank_accounts', hotel: 'AZUAN' }),
      makeCtx(),
    )) as { text: string };
    expect(r.text).toContain('057169989969');
    expect(r.text).toContain('Azuan Suites');
  });

  it('returns parking by city', async () => {
    const r = (await hotelInfoTool.execute(JSON.stringify({ topic: 'parking', city: 'BOGOTA' }), makeCtx())) as { text: string };
    expect(r.text).toContain('Madisson');
  });

  it('routes events to the right mailbox', async () => {
    const r = (await hotelInfoTool.execute(JSON.stringify({ topic: 'events', hotel: 'WINDSOR' }), makeCtx())) as { email: string };
    expect(r.email).toBe('eventos1@gehsuites.com');
  });

  it('lists hotels by city', async () => {
    const r = (await hotelInfoTool.execute(JSON.stringify({ topic: 'hotels', city: 'BOGOTA' }), makeCtx())) as {
      hotels: { name: string }[];
    };
    expect(r.hotels.map((h) => h.name).sort()).toEqual(['Madisson Inn', 'Windsor House']);
  });
});
