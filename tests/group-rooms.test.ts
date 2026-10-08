import { describe, it, expect } from 'vitest';
import { GROUP_ROOM_THRESHOLD, requestedRoomCount } from '../src/filters/rooms';
import { classify } from '../src/filters/prefilter';
import { checkAvailabilityTool } from '../src/tools/read-tools';
import { createBookingTool } from '../src/tools/action-tools';
import { buildSystemPrompt } from '../src/agent/prompt';
import { makeCtx, makeEmail, makeOption } from './helpers/fakes';

describe('requestedRoomCount', () => {
  it('reads digits and number words before the word "habitaciones"', () => {
    expect(requestedRoomCount('Necesito 12 habitaciones dobles')).toBe(12);
    expect(requestedRoomCount('Quince habitaciones para un grupo')).toBe(15);
    expect(requestedRoomCount('diez habitaciones')).toBe(10);
    expect(requestedRoomCount('reservar 3 habitaciones dobles y 1 habitación triple')).toBe(3);
  });
  it('takes the largest single mention, not the sum of repeated mentions', () => {
    expect(requestedRoomCount('Quiero 4 habitaciones. ¿Las 4 habitaciones tienen balcón? Sí, las 4 habitaciones')).toBe(4);
  });
  it('ignores room numbers that follow the word and unrelated numbers', () => {
    expect(requestedRoomCount('Estuve en la habitación 101 el día 15 de octubre')).toBeNull();
    expect(requestedRoomCount('Somos 12 personas')).toBeNull();
  });
  it('understands accents, "hab." and English', () => {
    expect(requestedRoomCount('RESERVA DE 10 HABITACIONES')).toBe(10); // mayúsculas y acentos no importan
    expect(requestedRoomCount('We need 10 rooms')).toBe(10);
    expect(requestedRoomCount('10 hab. dobles')).toBe(10);
  });
});

describe('reservas de 10 o más habitaciones', () => {
  it(`the threshold is ${GROUP_ROOM_THRESHOLD}`, () => {
    expect(GROUP_ROOM_THRESHOLD).toBe(10);
  });

  it('the prefilter escalates a request for 10 or more rooms, without the model', () => {
    const d = classify(makeEmail({ body: 'Solicito cotización para 12 habitaciones del 3 al 5 de enero para un grupo' }));
    expect(d.kind).toBe('escalate');
    expect(d).toMatchObject({ reason: expect.stringContaining('12 habitaciones') });
    expect(classify(makeEmail({ body: 'Necesitamos diez habitaciones' })).kind).toBe('escalate');
  });

  it('requests for fewer than 10 rooms still reach the agent (the Olamtravel case: 3 dobles + 1 triple)', () => {
    const olam = 'Solicito amablemente reservar 3 habitaciones dobles y una habitación triple con desayuno incluido en el hotel Avexi Suites para las fechas del 24 al 27 de marzo del 2027.';
    expect(classify(makeEmail({ body: olam })).kind).toBe('process');
    expect(classify(makeEmail({ body: 'Quiero 9 habitaciones' })).kind).toBe('process');
  });

  it('check_availability refuses to quote 10 or more rooms and holds the email', async () => {
    const ctx = makeCtx();
    ctx.api.availability = { options: [makeOption()] };
    const rooms = Array.from({ length: 10 }, () => ({ adults: 2 }));
    const r = (await checkAvailabilityTool.execute(JSON.stringify({ city: 'CARTAGENA', checkIn: '2026-12-15', nights: 2, rooms }), ctx)) as { success: boolean };
    expect(r.success).toBe(false);
    expect(ctx.state.hold?.kind).toBe('escalated');
    expect(ctx.api.calls).not.toContain('checkAvailability');
  });

  it('check_availability still quotes 9 rooms', async () => {
    const ctx = makeCtx();
    ctx.api.availability = { options: [makeOption()] };
    const rooms = Array.from({ length: 9 }, () => ({ adults: 2 }));
    await checkAvailabilityTool.execute(JSON.stringify({ city: 'CARTAGENA', checkIn: '2026-12-15', nights: 2, rooms }), ctx);
    expect(ctx.state.hold).toBeUndefined();
    expect(ctx.api.calls).toContain('checkAvailability');
  });

  it('create_booking refuses 10 or more rooms', async () => {
    const ctx = makeCtx();
    const rooms = Array.from({ length: 10 }, () => ({ roomId: '1', rateId: '2', adults: 2 }));
    await createBookingTool.execute(
      JSON.stringify({
        hotel: 'AZUAN', checkIn: '2026-12-15', nights: 2, rooms,
        guest: { firstName: 'Juan', lastName: 'Pérez', email: 'j@x.com', phone: '3001234567' }, quotedPrice: 1000000,
      }),
      ctx,
    );
    expect(ctx.state.hold?.kind).toBe('escalated');
    expect(ctx.api.calls).not.toContain('createBooking');
  });
});

describe('prompt: respetar la configuración pedida', () => {
  const p = buildSystemPrompt('2026-10-08');
  it('exige cotizar exactamente los tipos de habitación pedidos', () => {
    expect(p).toContain('RESPETA EXACTAMENTE la configuración que pide el cliente');
    expect(p).toContain('nunca cambies el tipo de habitación según las edades');
  });
  it('fija el umbral de 10 habitaciones', () => {
    expect(p).toContain('Las reservas de 10 o más habitaciones las atiende una persona');
  });
});
