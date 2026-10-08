import { describe, it, expect } from 'vitest';
import {
  createBookingTool, cancelBookingTool, escalateTool, replyTool,
} from '../src/tools/action-tools';
import { makeCtx } from './helpers/fakes';
import type { BookingDetails } from '../src/api/booking-api';
import type { ThreadMessage } from '../src/types';

const quoted: ThreadMessage[] = [
  { id: 'q', from: 'reservas@gehsuites.com', date: 'd', body: 'Doble Estándar - Precio final $538,000 COP', fromUs: true },
];

const bookingArgs = (over = {}) =>
  JSON.stringify({
    hotel: 'AZUAN', roomType: 'Doble Estándar', rateCode: 'STD', plan: 'SOLO_DESAYUNO',
    checkIn: '2026-12-15', nights: 2, rooms: [{ adults: 2 }],
    guest: { name: 'Juan Pérez', email: 'juan@gmail.com', phone: '3001234567' },
    quotedPrice: 538000, ...over,
  });

describe('create_booking', () => {
  it('refuses when the price was never quoted in the thread', async () => {
    const ctx = makeCtx();
    const r = (await createBookingTool.execute(bookingArgs(), ctx)) as { success: boolean; error: string };
    expect(r.success).toBe(false);
    expect(r.error).toMatch(/cotiz/i);
    expect(ctx.api.calls).not.toContain('createBooking');
  });

  it('refuses incomplete guest data', async () => {
    const ctx = makeCtx({ thread: quoted });
    const r = (await createBookingTool.execute(bookingArgs({ guest: { name: 'Juan', email: 'no-es-email', phone: '1' } }), ctx)) as { error: string };
    expect(r.error).toMatch(/inválidos/);
  });

  it('creates the booking in auto mode after a quote', async () => {
    const ctx = makeCtx({ thread: quoted, mode: 'auto' });
    const r = (await createBookingTool.execute(bookingArgs(), ctx)) as { success: boolean; locator: string };
    expect(r.success).toBe(true);
    expect(r.locator).toBe('LOC123');
    expect(ctx.api.calls).toContain('createBooking');
  });

  it('simulates (no API write) in draft and dry-run modes', async () => {
    for (const mode of ['draft', 'dry-run'] as const) {
      const ctx = makeCtx({ thread: quoted, mode });
      const r = (await createBookingTool.execute(bookingArgs(), ctx)) as { simulated?: boolean };
      expect(r.simulated).toBe(true);
      expect(ctx.api.calls).not.toContain('createBooking');
      expect(ctx.state.simulatedWrites).toContain('create_booking');
    }
  });
});

const found = (over: Partial<BookingDetails> = {}) => ({
  success: true as const,
  booking: {
    locator: 'ABC123', hotel: 'AZUAN' as const, guestName: 'Juan Pérez', status: 'Garantizada',
    checkIn: '2026-12-15', checkOut: '2026-12-17', rateCode: 'STD', totalPrice: 538000, deposit: 0,
    formattedDetails: 'x', ...over,
  },
});
const cancelArgs = (over = {}) =>
  JSON.stringify({ locator: 'ABC123', guestName: 'Pérez', explicitRequest: true, ...over });

describe('cancel_booking', () => {
  it('cancels when identity, policy and explicit request all hold', async () => {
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
    expect(ctx.api.calls).not.toContain('cancelBooking');
  });

  it('escalates when identity cannot be verified', async () => {
    const ctx = makeCtx();
    await cancelBookingTool.execute(cancelArgs(), ctx);
    expect(ctx.state.hold?.kind).toBe('escalated');
    expect(ctx.api.calls).not.toContain('cancelBooking');
  });

  it('escalates non-refundable rates', async () => {
    const ctx = makeCtx();
    ctx.api.booking = found({ rateCode: 'NR' });
    await cancelBookingTool.execute(cancelArgs(), ctx);
    expect(ctx.state.hold?.kind).toBe('escalated');
    expect(ctx.api.calls).not.toContain('cancelBooking');
  });

  it('escalates when past the free-cancellation deadline', async () => {
    const ctx = makeCtx({ now: new Date('2026-12-14T12:00:00Z') });
    ctx.api.booking = found();
    await cancelBookingTool.execute(cancelArgs(), ctx);
    expect(ctx.state.hold?.kind).toBe('escalated');
  });

  it('escalates when the API refuses to cancel', async () => {
    const ctx = makeCtx({ mode: 'auto' });
    ctx.api.booking = found();
    ctx.api.cancelResult = { cancelled: false, message: 'no se pudo' };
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
    ctx.state.paymentSummary = 'Link de pago: https://pay/x\nMonto: $538,000 COP';
    const bad = (await replyTool.execute(JSON.stringify({ body: 'Aquí su link: https://pay/x' }), ctx)) as { success: boolean };
    expect(bad.success).toBe(false);
    const ok = (await replyTool.execute(
      JSON.stringify({ body: 'Estimado cliente,\n\nLink de pago: https://pay/x\nMonto: $538,000 COP' }),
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
