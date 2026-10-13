import { describe, it, expect } from 'vitest';
import {
  createBookingTool, cancelBookingTool, escalateTool, replyTool,
} from '../src/tools/action-tools';
import { makeCtx, makeOption, makeReservation } from './helpers/fakes';
import type { PmsReservation } from '../src/api/booking-api';
import type { ThreadMessage } from '../src/types';

const quoted: ThreadMessage[] = [
  { id: 'q', from: 'reservas@gehsuites.com', date: 'd', body: 'Doble Standard - Precio final $538,000 COP', fromUs: true },
];

const bookingArgs = (over = {}) =>
  JSON.stringify({
    hotel: 'AZUAN', checkIn: '2026-12-15', nights: 2,
    rooms: [{ roomId: '83528', rateId: '99093', adults: 2 }],
    guest: { firstName: 'Juan', lastName: 'Pérez', email: 'juan@gmail.com', phone: '3001234567' },
    quotedPrice: 538000, ...over,
  });

function readyCtx(mode: 'auto' | 'draft' | 'dry-run' = 'auto') {
  const ctx = makeCtx({ thread: quoted, mode });
  ctx.api.availability = { options: [makeOption()] };
  return ctx;
}

describe('create_booking', () => {
  it('refuses when the price was never quoted in the thread', async () => {
    const ctx = makeCtx();
    ctx.api.availability = { options: [makeOption()] };
    const r = (await createBookingTool.execute(bookingArgs(), ctx)) as { success: boolean; error: string };
    expect(r.success).toBe(false);
    expect(r.error).toMatch(/cotiz/i);
    expect(ctx.api.calls).not.toContain('createBooking');
  });

  it('refuses incomplete guest data', async () => {
    const ctx = readyCtx();
    const r = (await createBookingTool.execute(bookingArgs({ guest: { firstName: 'Juan', lastName: 'P', email: 'no-es-email', phone: '1' } }), ctx)) as { error: string };
    expect(r.error).toMatch(/inválidos/);
  });

  it('refuses when the room/rate is no longer available', async () => {
    const ctx = readyCtx();
    ctx.api.availability = { options: [makeOption({ rateId: 'OTRA' })] };
    const r = (await createBookingTool.execute(bookingArgs(), ctx)) as { success: boolean; error: string };
    expect(r.success).toBe(false);
    expect(r.error).toMatch(/ya no está disponible/);
    expect(ctx.api.calls).not.toContain('createBooking');
  });

  it('refuses when the current price differs from the quote', async () => {
    const ctx = readyCtx();
    ctx.api.availability = { options: [makeOption({ priceFinal: 600000 })] };
    const r = (await createBookingTool.execute(bookingArgs(), ctx)) as { success: boolean; error: string };
    expect(r.success).toBe(false);
    expect(r.error).toMatch(/precio vigente/i);
  });

  it('sums the price of several rooms', async () => {
    const ctx = makeCtx({
      thread: [{ id: 'q', from: 'x', date: 'd', body: 'Total: $1,076,000', fromUs: true }],
    });
    ctx.api.availability = { options: [makeOption({ roomIndex: 0 }), makeOption({ roomIndex: 1 })] };
    const r = (await createBookingTool.execute(
      bookingArgs({
        rooms: [
          { roomId: '83528', rateId: '99093', adults: 2 },
          { roomId: '83528', rateId: '99093', adults: 2 },
        ],
        quotedPrice: 1076000,
      }),
      ctx,
    )) as { success: boolean };
    expect(r.success).toBe(true);
  });

  it('creates the booking in auto mode and asks Autocore to send the payment link', async () => {
    const ctx = readyCtx('auto');
    const r = (await createBookingTool.execute(bookingArgs(), ctx)) as { success: boolean; locator: string };
    expect(r.success).toBe(true);
    expect(r.locator).toBe('CB3E9AE80E');
    expect(ctx.api.calls).toContain('createBooking');
    expect(ctx.api.lastBooking).toMatchObject({ hotel: 'AZUAN', sendLink: true, nights: 2 });
  });

  it('simulates (no API write) in draft and dry-run modes', async () => {
    for (const mode of ['draft', 'dry-run'] as const) {
      const ctx = readyCtx(mode);
      const r = (await createBookingTool.execute(bookingArgs(), ctx)) as { simulated?: boolean };
      expect(r.simulated).toBe(true);
      expect(ctx.api.calls).not.toContain('createBooking');
      expect(ctx.state.simulatedWrites).toContain('create_booking');
    }
  });
});

const found = (...rs: PmsReservation[]) => ({
  found: true as const,
  hotel: 'AZUAN' as const,
  reservations: rs.length ? rs : [makeReservation()],
});
const cancelArgs = (over = {}) =>
  JSON.stringify({ locator: 'CB236E3B9A', guestName: 'Perez', explicitRequest: true, ...over });

describe('cancel_booking', () => {
  it('cancels when identity, status, payments, policy and explicit request all hold', async () => {
    const ctx = makeCtx({ mode: 'auto' });
    ctx.api.booking = found();
    const r = (await cancelBookingTool.execute(cancelArgs(), ctx)) as { cancelled: boolean };
    expect(r.cancelled).toBe(true);
    expect(ctx.api.calls).toContain('cancelBooking');
    expect(ctx.state.hold).toBeUndefined();
  });

  it('escalates when the request is not explicit', async () => {
    const ctx = makeCtx();
    ctx.api.booking = found();
    await cancelBookingTool.execute(cancelArgs({ explicitRequest: false }), ctx);
    expect(ctx.state.hold?.kind).toBe('escalated');
    expect(ctx.api.calls).toHaveLength(0);
  });

  it('escalates locators that are not direct (CB...) bookings', async () => {
    const ctx = makeCtx();
    ctx.api.booking = found();
    await cancelBookingTool.execute(cancelArgs({ locator: '5336792195' }), ctx);
    expect(ctx.state.hold?.kind).toBe('escalated');
    expect(ctx.api.calls).toHaveLength(0);
  });

  it('escalates when identity cannot be verified', async () => {
    const ctx = makeCtx();
    await cancelBookingTool.execute(cancelArgs(), ctx);
    expect(ctx.state.hold?.kind).toBe('escalated');
    expect(ctx.api.calls).not.toContain('cancelBooking');
  });

  it('escalates reservations already cancelled in the PMS', async () => {
    const ctx = makeCtx();
    ctx.api.booking = found(makeReservation({ status: 'Cancelada', cancelled: true }));
    await cancelBookingTool.execute(cancelArgs(), ctx);
    expect(ctx.state.hold?.kind).toBe('escalated');
  });

  it('escalates reservations already checked in', async () => {
    const ctx = makeCtx();
    ctx.api.booking = found(makeReservation({ status: 'Check In' }));
    await cancelBookingTool.execute(cancelArgs(), ctx);
    expect(ctx.state.hold?.kind).toBe('escalated');
    expect(ctx.api.calls).not.toContain('cancelBooking');
  });

  it('escalates reservations with payments (refund needed)', async () => {
    const ctx = makeCtx();
    ctx.api.booking = found(makeReservation({ guestPaid: 100000 }));
    await cancelBookingTool.execute(cancelArgs(), ctx);
    expect(ctx.state.hold?.kind).toBe('escalated');
    expect(ctx.state.hold?.reason).toMatch(/pagos/);
  });

  it('escalates when the hotel has no cancellation policy', async () => {
    const ctx = makeCtx();
    ctx.api.booking = { found: true, hotel: 'WINDSOR', reservations: [makeReservation()] };
    await cancelBookingTool.execute(cancelArgs(), ctx);
    expect(ctx.state.hold?.kind).toBe('escalated');
  });

  it('escalates when past the free-cancellation deadline', async () => {
    const ctx = makeCtx({ now: new Date('2026-12-14T12:00:00Z') });
    ctx.api.booking = found();
    await cancelBookingTool.execute(cancelArgs(), ctx);
    expect(ctx.state.hold?.kind).toBe('escalated');
  });

  it('escalates when Autocore refuses to cancel', async () => {
    const ctx = makeCtx({ mode: 'auto' });
    ctx.api.booking = found();
    ctx.api.cancelResult = { cancelled: false, message: 'HTTP 404' };
    await cancelBookingTool.execute(cancelArgs(), ctx);
    expect(ctx.state.hold?.kind).toBe('escalated');
  });

  it('simulates in non-auto modes', async () => {
    const ctx = makeCtx({ mode: 'draft' });
    ctx.api.booking = found();
    const r = (await cancelBookingTool.execute(cancelArgs(), ctx)) as { simulated?: boolean };
    expect(r.simulated).toBe(true);
    expect(ctx.api.calls).not.toContain('cancelBooking');
    expect(ctx.state.simulatedWrites).toContain('cancel_booking');
  });
});

describe('escalate_to_human', () => {
  it('holds the email', async () => {
    const ctx = makeCtx();
    await escalateTool.execute(JSON.stringify({ reason: 'Cancelación ambigua' }), ctx);
    expect(ctx.state.hold).toEqual({ kind: 'escalated', reason: 'Cancelación ambigua' });
  });
});

describe('reply_to_email', () => {
  it('sends the body with signature, without emojis (auto)', async () => {
    const ctx = makeCtx({ mode: 'auto' });
    const r = (await replyTool.execute(JSON.stringify({ body: 'Estimado cliente 😀,\nGracias.' }), ctx)) as { success: boolean };
    expect(r.success).toBe(true);
    const sent = ctx.gateway.calls.find((c) => c.method === 'reply')!.args[1] as string;
    expect(sent).not.toContain('😀');
    expect(sent.endsWith('Geh Suites Hotels')).toBe(true);
    expect(ctx.state.replied).toBe('sent');
  });

  it('refuses to reply when the email is on hold', async () => {
    const ctx = makeCtx();
    ctx.state.hold = { kind: 'suppressed', reason: 'Reserva no encontrada' };
    const r = (await replyTool.execute(JSON.stringify({ body: 'hola, buen día' }), ctx)) as { success: boolean };
    expect(r.success).toBe(false);
    expect(ctx.gateway.called('reply')).toBe(false);
  });

  it('refuses a second reply', async () => {
    const ctx = makeCtx();
    await replyTool.execute(JSON.stringify({ body: 'uno, primer mensaje' }), ctx);
    const r = (await replyTool.execute(JSON.stringify({ body: 'dos, segundo mensaje' }), ctx)) as { success: boolean };
    expect(r.success).toBe(false);
  });

  it('requires the payment summary verbatim when a link was generated', async () => {
    const ctx = makeCtx();
    ctx.state.paymentSummary = 'Link de pago: https://pay/x\nMonto: $538.000 COP';
    const bad = (await replyTool.execute(JSON.stringify({ body: 'Aquí su link: https://pay/x' }), ctx)) as { success: boolean };
    expect(bad.success).toBe(false);
    const ok = (await replyTool.execute(
      JSON.stringify({ body: 'Estimado cliente,\n\nLink de pago: https://pay/x\nMonto: $538.000 COP' }),
      ctx,
    )) as { success: boolean };
    expect(ok.success).toBe(true);
  });

  it('adds a simulated-action banner to drafts', async () => {
    const ctx = makeCtx({ mode: 'draft' });
    ctx.state.simulatedWrites.push('create_booking');
    await replyTool.execute(JSON.stringify({ body: 'Su reserva fue creada' }), ctx);
    const draft = ctx.gateway.calls.find((c) => c.method === 'createReplyDraft')!.args[1] as string;
    expect(draft).toMatch(/^\[BORRADOR/);
    expect(draft).toContain('create_booking');
    expect(ctx.state.replied).toBe('drafted');
  });
});

describe('bookingNotes', () => {
  it('lists the booking specs and who created it', async () => {
    const { bookingNotes } = await import('../src/tools/action-tools');
    const n = bookingNotes(
      { hotel: 'AZUAN', checkIn: '2026-12-01', nights: 2, quotedPrice: 538000 },
      [{ roomId: '83', rateId: '51', adults: 2, childrenAges: [7] }],
      'Ana Pérez <ana@x.com>',
    );
    expect(n).toContain('Azuan Suites');
    expect(n).toContain('2026-12-01');
    expect(n).toContain('niños de 7 años');
    expect(n).toMatch(/Reserva creada por valeria Correos ana@x.com$/);
  });
});
