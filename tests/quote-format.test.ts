// Formato de las cotizaciones (decisión del 9 de octubre): sin equivalente en USD, sin política de cancelación
// y sin decir cuántas habitaciones hay disponibles; se cotiza solo lo que el cliente pide.
import { describe, it, expect } from 'vitest';
import { checkAvailabilityTool } from '../src/tools/read-tools';
import { replyTool } from '../src/tools/action-tools';
import { buildSystemPrompt } from '../src/agent/prompt';
import { makeCtx, makeEmail, makeOption } from './helpers/fakes';

const args = JSON.stringify({ city: 'CARTAGENA', checkIn: '2026-12-15', nights: 2, rooms: [{ adults: 2 }] });

describe('lo que recibe el modelo de check_availability', () => {
  it('has no USD price, no cancellation policy and no unit counts', async () => {
    const ctx = makeCtx();
    ctx.api.availability = { options: [makeOption({ priceUsd: 217.93, unitsAvailable: 14, refundable: 'full', cancellationPolicy: 'The guest can cancel free of charge' })] };
    const r = (await checkAvailabilityTool.execute(args, ctx)) as { options: Record<string, unknown>[] };
    const option = r.options[0];
    expect(option).not.toHaveProperty('priceUsd');
    expect(option).not.toHaveProperty('unitsAvailable');
    expect(option).not.toHaveProperty('cancellationPolicy');
    expect(option).not.toHaveProperty('refundable');
    expect(JSON.stringify(r)).not.toMatch(/217\.93|free of charge/);
  });

  it('still carries everything needed to quote and to book', async () => {
    const ctx = makeCtx();
    ctx.api.availability = { options: [makeOption({ roomId: '83528', rateId: '99093', priceFinal: 538000, priceBeforeTax: 452000 })] };
    const r = (await checkAvailabilityTool.execute(args, ctx)) as { options: Record<string, unknown>[] };
    expect(r.options[0]).toMatchObject({
      hotel: 'AZUAN', hotelName: 'Azuan Suites', roomIndex: 0, roomId: '83528', rateId: '99093',
      plan: 'SOLO_DESAYUNO', priceFinal: 538000, priceBeforeTax: 452000,
    });
  });
});

describe('reply_to_email rechaza lo que no debe aparecer en una cotización', () => {
  const reply = (body: string) => {
    const ctx = makeCtx({ mode: 'draft', email: makeEmail({ body: 'Cotización por favor, presupuesto $538.000' }) });
    return replyTool.execute(JSON.stringify({ body }), ctx) as Promise<{ success: boolean; error?: string }>;
  };

  it('rejects the exact text the user flagged', async () => {
    const r = await reply('Precio: $538.000 COP, equivalente a USD 1,688.69. Política de cancelación: reembolsable, se puede cancelar sin costo hasta el día de llegada.');
    expect(r.success).toBe(false);
  });

  it('rejects dollar equivalents in every usual form', async () => {
    for (const text of ['(aprox. USD 217,93)', 'equivalente a USD 1.207', 'USD $217.93', 'unos 217 USD']) {
      const r = await reply(`Estimado cliente, la habitación cuesta $538.000 COP ${text}.`);
      expect(r.success, text).toBe(false);
      expect(r.error, text).toMatch(/dólares|USD/);
    }
  });

  it('rejects cancellation policy text', async () => {
    const r = await reply('Estimado cliente, la tarifa es $538.000 COP. Política de cancelación: reembolsable.');
    expect(r.success).toBe(false);
    expect(r.error).toMatch(/política de cancelación/i);
  });

  it('rejects unit counts', async () => {
    for (const text of ['Hay 14 unidades disponibles', 'Quedan 3 habitaciones disponibles', 'Unidades disponibles: 12', 'Doble Standard (4 disponibles)']) {
      const r = await reply(`Estimado cliente, ${text}.`);
      expect(r.success, text).toBe(false);
      expect(r.error, text).toMatch(/cuántas habitaciones/);
    }
  });

  it('accepts a clean quote with only plan and COP prices', async () => {
    const r = await reply('Estimado cliente,\n\nHotel Azuan Suites - Habitación Doble Standard (Solo Desayuno)\n- Precio antes de impuestos: $538.000 COP\n- Precio final (con IVA): $538.000 COP');
    expect(r.success).toBe(true);
  });

  it('does not block normal sentences about availability without numbers', async () => {
    const r = await reply('Estimado cliente, tenemos disponibilidad para las fechas solicitadas y con gusto le ayudamos.');
    expect(r.success).toBe(true);
  });
});

describe('prompt: formato de la cotización', () => {
  const p = buildSystemPrompt('2026-10-09');
  it('prohíbe dólares, política de cancelación y cantidades disponibles', () => {
    expect(p).toContain('NO incluyas el equivalente en dólares, la política de cancelación ni cuántas habitaciones hay disponibles');
  });
  it('ya no pide "unidades disponibles" ni la política de cancelación en la cotización', () => {
    expect(p).not.toContain('indica: unidades disponibles');
    expect(p).not.toContain('tradúcela al español y di si es reembolsable');
  });
});
