import { describe, it, expect } from 'vitest';
import { checkAvailabilityTool, confirmBookingTool, paymentLinkTool, hotelInfoTool } from '../src/tools/read-tools';
import { makeCtx, makeEmail, makeOption, makeReservation } from './helpers/fakes';
import type { ThreadMessage } from '../src/types';

describe('check_availability', () => {
  const args = JSON.stringify({
    city: 'CARTAGENA',
    checkIn: '2026-12-15',
    nights: 2,
    rooms: [{ adults: 2 }],
  });

  it('returns API options with the hotel name', async () => {
    const ctx = makeCtx();
    ctx.api.availability = { options: [makeOption()] };
    const r = (await checkAvailabilityTool.execute(args, ctx)) as { options: { hotelName: string }[]; nights: number };
    expect(r.options).toHaveLength(1);
    expect(r.options[0].hotelName).toBe('Azuan Suites');
    expect(r.nights).toBe(2);
  });

  const mixed = () => [
    makeOption(),
    makeOption({ plan: 'MEDIA_PENSION' }), // Azuan no es multi-plan: se descarta
    makeOption({ hotel: 'AIXO', plan: 'SOLO_DESAYUNO' }),
    makeOption({ hotel: 'AIXO', plan: 'MEDIA_PENSION' }),
    makeOption({ hotel: 'AIXO', plan: 'PENSION_COMPLETA' }),
  ];
  type Out = {
    planShown: string;
    options: { hotel: string; plan: string }[];
    otherPlansAvailableByHotel: Record<string, string[]>;
  };

  it('without a plan shows only Solo Desayuno and reports the other plans per hotel', async () => {
    const ctx = makeCtx();
    ctx.api.availability = { options: mixed() };
    const r = (await checkAvailabilityTool.execute(args, ctx)) as Out;
    expect(r.planShown).toBe('SOLO_DESAYUNO');
    expect(r.options.map((o) => `${o.hotel}:${o.plan}`)).toEqual(['AZUAN:SOLO_DESAYUNO', 'AIXO:SOLO_DESAYUNO']);
    expect(r.otherPlansAvailableByHotel).toEqual({ 'Aixo Suites': ['MEDIA_PENSION', 'PENSION_COMPLETA'] });
  });

  it('with a plan shows only that plan, and never for hotels that are not multi-plan', async () => {
    const ctx = makeCtx({ email: makeEmail({ body: 'Quiero cotizar con media pensión' }) });
    ctx.api.availability = { options: mixed() };
    const r = (await checkAvailabilityTool.execute(
      JSON.stringify({ city: 'CARTAGENA', checkIn: '2026-12-15', nights: 2, rooms: [{ adults: 2 }], plan: 'MEDIA_PENSION' }),
      ctx,
    )) as Out;
    expect(r.planShown).toBe('MEDIA_PENSION');
    expect(r.options.map((o) => `${o.hotel}:${o.plan}`)).toEqual(['AIXO:MEDIA_PENSION']);
    expect(r.otherPlansAvailableByHotel).toEqual({});
  });

  it('rejects invalid dates', async () => {
    const bad = JSON.stringify({ city: 'CARTAGENA', checkIn: '15/12/2026', nights: 2, rooms: [{ adults: 2 }] });
    const r = (await checkAvailabilityTool.execute(bad, makeCtx())) as { error: string };
    expect(r.error).toMatch(/inválidos/);
  });
});

describe('confirm_or_check_booking', () => {
  const args = JSON.stringify({ locator: 'CBC7D1D367', guestName: 'Pérez' });

  it('returns deterministic details when found', async () => {
    const ctx = makeCtx();
    ctx.api.booking = { found: true, hotel: 'AZUAN', reservations: [makeReservation({ price: 538000 })] };
    const r = (await confirmBookingTool.execute(args, ctx)) as { success: boolean; formattedDetails: string };
    expect(r.success).toBe(true);
    expect(r.formattedDetails).toContain('Azuan Suites');
    expect(r.formattedDetails).toContain('Check-in: 2026-12-15');
    expect(r.formattedDetails).not.toMatch(/estado|COP|valor|prepag/i);
    expect(ctx.state.hold).toBeUndefined();
  });

  it('escalates (does not reply) when every record is cancelled', async () => {
    const ctx = makeCtx();
    ctx.api.booking = { found: true, hotel: 'AIXO', reservations: [makeReservation({ status: 'Cancelada', cancelled: true })] };
    const r = (await confirmBookingTool.execute(args, ctx)) as { success: boolean };
    expect(r.success).toBe(false);
    expect(ctx.state.hold?.kind).toBe('escalated');
    expect(ctx.state.hold?.reason).toMatch(/cancelada/i);
  });

  it('holds (suppresses) the email when not found', async () => {
    const ctx = makeCtx();
    const r = (await confirmBookingTool.execute(args, ctx)) as { success: boolean };
    expect(r.success).toBe(false);
    expect(ctx.state.hold?.kind).toBe('suppressed');
  });
});

describe('generate_payment_link', () => {
  const found = { found: true as const, hotel: 'MARINA' as const, reservations: [makeReservation()] };
  const client = (body: string): ThreadMessage => ({ id: 'c', from: 'c@x.com', date: 'd', body, fromUs: false });

  it('asks for the amount when the model has none (no hold)', async () => {
    const ctx = makeCtx();
    const r = (await paymentLinkTool.execute(JSON.stringify({ locator: 'CB236E3B9A', guestName: 'Perez' }), ctx)) as { success: boolean; error: string };
    expect(r.success).toBe(false);
    expect(r.error).toMatch(/monto/i);
    expect(ctx.state.hold).toBeUndefined();
    expect(ctx.api.calls).toHaveLength(0);
  });

  it('refuses an amount the customer never mentioned', async () => {
    const ctx = makeCtx({ email: makeEmail({ body: 'Necesito el link de pago' }) });
    ctx.api.booking = found;
    const r = (await paymentLinkTool.execute(JSON.stringify({ locator: 'CB236E3B9A', guestName: 'Perez', amount: 999000 }), ctx)) as { success: boolean };
    expect(r.success).toBe(false);
    expect(ctx.api.calls).not.toContain('createPaymentLink');
  });

  it('builds the summary from the PMS data and the customer amount', async () => {
    const ctx = makeCtx({ email: makeEmail({ from: 'Juan <juan@gmail.com>', body: 'Envíenme el link por $725.000' }) });
    ctx.api.booking = found;
    const r = (await paymentLinkTool.execute(JSON.stringify({ locator: 'CB236E3B9A', guestName: 'Perez', amount: 725000 }), ctx)) as { success: boolean; summary: string };
    expect(r.success).toBe(true);
    expect(r.summary).toContain('Link de pago: https://pay/x');
    expect(r.summary).toContain('$725.000 COP');
    expect(r.summary).toContain('Marina Suites');
    expect(ctx.state.paymentSummary).toBe(r.summary);
    expect(ctx.api.lastPaymentRequest).toMatchObject({
      hotel: 'MARINA', guestEmail: 'juan@gmail.com', amount: 725000, checkIn: '2026-12-15', checkOut: '2026-12-17', reference: 'CB236E3B9A',
    });
  });

  it('accepts an amount that appears in an earlier thread message', async () => {
    const ctx = makeCtx({ email: makeEmail({ body: 'Envíenme el link de pago por favor' }), thread: [client('Quiero pagar 725000')] });
    ctx.api.booking = found;
    const r = (await paymentLinkTool.execute(JSON.stringify({ locator: 'CB236E3B9A', guestName: 'Perez', amount: 725000 }), ctx)) as { success: boolean };
    expect(r.success).toBe(true);
  });

  it('suppresses the email when the booking does not exist', async () => {
    const ctx = makeCtx({ email: makeEmail({ body: 'link por 725000' }) });
    const r = (await paymentLinkTool.execute(JSON.stringify({ locator: 'CB236E3B9A', guestName: 'Perez', amount: 725000 }), ctx)) as { success: boolean };
    expect(r.success).toBe(false);
    expect(ctx.state.hold?.kind).toBe('suppressed');
  });

  it('escalates when the booking is cancelled', async () => {
    const ctx = makeCtx({ email: makeEmail({ body: 'link por 725000' }) });
    ctx.api.booking = { found: true, hotel: 'MARINA', reservations: [makeReservation({ status: 'Cancelada', cancelled: true })] };
    await paymentLinkTool.execute(JSON.stringify({ locator: 'CB236E3B9A', guestName: 'Perez', amount: 725000 }), ctx);
    expect(ctx.state.hold?.kind).toBe('escalated');
    expect(ctx.api.calls).not.toContain('createPaymentLink');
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
    expect(r.text).toContain('Windsor');
  });

  it('routes events to the right mailbox', async () => {
    const r = (await hotelInfoTool.execute(JSON.stringify({ topic: 'events', hotel: 'WINDSOR' }), makeCtx())) as { email: string };
    expect(r.email).toBe('eventos1@gehsuites.com');
  });

  it('lists hotels by city', async () => {
    const r = (await hotelInfoTool.execute(JSON.stringify({ topic: 'hotels', city: 'BOGOTA' }), makeCtx())) as {
      hotels: { name: string }[];
    };
    expect(r.hotels.map((h) => h.name).sort()).toEqual(['Windsor House']);
  });
});

describe('locator validation (regresión: el nombre del huésped no es un código)', () => {
  it('rejects a guest name used as locator without calling the PMS', async () => {
    const ctx = makeCtx();
    const r = (await confirmBookingTool.execute(
      JSON.stringify({ locator: 'Evelin Delvalle Moreno Sanchez', guestName: 'Evelin' }),
      ctx,
    )) as { error: string };
    expect(r.error).toMatch(/pídeselo al cliente/);
    expect(ctx.api.calls).toHaveLength(0);
    expect(ctx.state.hold).toBeUndefined();
  });

  it('rejects codes without any digit and codes that are too short', async () => {
    for (const locator of ['Evelin', 'ABC', 'sin-numeros']) {
      const r = (await confirmBookingTool.execute(JSON.stringify({ locator, guestName: 'Perez' }), makeCtx())) as { error?: string };
      expect(r.error, locator).toBeDefined();
    }
  });

  it('accepts the real code formats', async () => {
    for (const locator of ['CB236E3B9A', '4QLUAX', 'RES003773-21365', '5336792195']) {
      const ctx = makeCtx();
      await confirmBookingTool.execute(JSON.stringify({ locator, guestName: 'Perez' }), ctx);
      expect(ctx.api.calls, locator).toContain('getBooking');
    }
  });
});

describe('check_availability: planes de alimentación solo si el cliente los pidió', () => {
  const base = { city: 'CARTAGENA', checkIn: '2026-12-15', nights: 2, rooms: [{ adults: 2 }] };
  const options = () => [
    makeOption({ hotel: 'AIXO', plan: 'SOLO_DESAYUNO' }),
    makeOption({ hotel: 'AIXO', plan: 'MEDIA_PENSION' }),
  ];

  it('ignores a plan chosen by the model when the customer never mentioned food plans', async () => {
    const ctx = makeCtx({ email: makeEmail({ body: 'Cotización en Cartagena del 15 al 17 de diciembre para 2 adultos' }) });
    ctx.api.availability = { options: options() };
    const r = (await checkAvailabilityTool.execute(JSON.stringify({ ...base, plan: 'MEDIA_PENSION' }), ctx)) as {
      planShown: string; note?: string; options: { plan: string }[];
    };
    expect(r.planShown).toBe('SOLO_DESAYUNO');
    expect(r.options.every((o) => o.plan === 'SOLO_DESAYUNO')).toBe(true);
    expect(r.note).toMatch(/no pidió un plan/);
  });

  it('honors the plan when the customer asked for it', async () => {
    const ctx = makeCtx({ email: makeEmail({ body: 'Queremos cotizar con media pensión en Aixo' }) });
    ctx.api.availability = { options: options() };
    const r = (await checkAvailabilityTool.execute(JSON.stringify({ ...base, plan: 'MEDIA_PENSION' }), ctx)) as {
      planShown: string; options: { plan: string }[];
    };
    expect(r.planShown).toBe('MEDIA_PENSION');
    expect(r.options.map((o) => o.plan)).toEqual(['MEDIA_PENSION']);
  });

  it('honors the plan when it was mentioned earlier in the thread by the customer', async () => {
    const ctx = makeCtx({
      email: makeEmail({ body: 'En Cartagena, por favor' }),
      thread: [{ id: 'a', from: 'c@x.com', date: 'd', body: 'Busco pensión completa para 2', fromUs: false }],
    });
    ctx.api.availability = { options: [makeOption({ hotel: 'AIXO', plan: 'PENSION_COMPLETA' })] };
    const r = (await checkAvailabilityTool.execute(JSON.stringify({ ...base, plan: 'PENSION_COMPLETA' }), ctx)) as { planShown: string };
    expect(r.planShown).toBe('PENSION_COMPLETA');
  });
});

describe('check_availability: hoteles sin disponibilidad', () => {
  const santaMarta = JSON.stringify({ city: 'SANTA_MARTA', checkIn: '2026-12-15', nights: 2, rooms: [{ adults: 2 }] });

  it('lists the city hotels that returned no availability so the model stops chasing them', async () => {
    const ctx = makeCtx();
    ctx.api.availability = { options: [makeOption({ hotel: 'SANSIRAKA' })] };
    const r = (await checkAvailabilityTool.execute(santaMarta, ctx)) as { hotelsWithoutAvailability: string[] };
    expect(r.hotelsWithoutAvailability).toEqual(['Axis Inn', 'Rodadero Inn', 'Playa Salguero']);
  });

  it('is empty when every hotel of the city has availability', async () => {
    const ctx = makeCtx();
    ctx.api.availability = {
      options: (['SANSIRAKA', 'AXIS', 'RODADERO', 'PLAYA_SALGUERO'] as const).map((hotel) => makeOption({ hotel })),
    };
    const r = (await checkAvailabilityTool.execute(santaMarta, ctx)) as { hotelsWithoutAvailability: string[] };
    expect(r.hotelsWithoutAvailability).toEqual([]);
  });

  it('respects the hotel filter and reports a filtered hotel with no availability', async () => {
    const ctx = makeCtx();
    ctx.api.availability = { options: [] };
    const r = (await checkAvailabilityTool.execute(
      JSON.stringify({ city: 'SANTA_MARTA', hotel: 'AXIS', checkIn: '2026-12-15', nights: 2, rooms: [{ adults: 2 }] }),
      ctx,
    )) as { hotelsWithoutAvailability: string[] };
    expect(r.hotelsWithoutAvailability).toEqual(['Axis Inn']);
  });

  it('Bogotá now has a single hotel (Windsor House)', async () => {
    const ctx = makeCtx();
    ctx.api.availability = { options: [] };
    const r = (await checkAvailabilityTool.execute(
      JSON.stringify({ city: 'BOGOTA', checkIn: '2026-12-15', nights: 2, rooms: [{ adults: 2 }] }),
      ctx,
    )) as { hotelsWithoutAvailability: string[] };
    expect(r.hotelsWithoutAvailability).toEqual(['Windsor House']);
  });
});

describe('generate_payment_link: dry-run sin efectos externos', () => {
  const args = JSON.stringify({ locator: 'CB236E3B9A', guestName: 'Perez', amount: 725000 });
  const found = { found: true as const, hotel: 'MARINA' as const, reservations: [makeReservation()] };

  it('simulates the link in dry-run and never calls Autocore', async () => {
    const ctx = makeCtx({ mode: 'dry-run', email: makeEmail({ body: 'Envíenme el link por $725.000' }) });
    ctx.api.booking = found;
    const r = (await paymentLinkTool.execute(args, ctx)) as { success: boolean; summary: string };
    expect(r.success).toBe(true);
    expect(r.summary).toContain('https://pago.simulado/dry-run');
    expect(ctx.api.calls).not.toContain('createPaymentLink');
    expect(ctx.state.simulatedWrites).toContain('generate_payment_link');
  });

  it('creates the real link in draft and auto modes', async () => {
    for (const mode of ['draft', 'auto'] as const) {
      const ctx = makeCtx({ mode, email: makeEmail({ body: 'Envíenme el link por $725.000' }) });
      ctx.api.booking = found;
      await paymentLinkTool.execute(args, ctx);
      expect(ctx.api.calls, mode).toContain('createPaymentLink');
      expect(ctx.state.simulatedWrites, mode).not.toContain('generate_payment_link');
    }
  });
});

describe('get_hotel_info events: solo ciudad fuera de Bogotá', () => {
  it('gives eventos@ right away for a city outside Bogotá, without asking for the hotel', async () => {
    const r = (await hotelInfoTool.execute(JSON.stringify({ topic: 'events', city: 'SANTA_MARTA' }), makeCtx())) as { email: string };
    expect(r.email).toBe('eventos@gehsuites.com');
  });
  it('in Bogotá (or without city) the hotel is still required', async () => {
    for (const a of [{ topic: 'events', city: 'BOGOTA' }, { topic: 'events' }]) {
      const r = (await hotelInfoTool.execute(JSON.stringify(a), makeCtx())) as { error?: string };
      expect(r.error, JSON.stringify(a)).toMatch(/hotel/i);
    }
  });
});
