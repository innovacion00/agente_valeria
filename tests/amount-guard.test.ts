// La guarda de montos: ningún monto en pesos puede llegar al cliente si no proviene de las herramientas.
// Caso real (Olamtravel, 8 oct): el modelo escribió un total de $2.790.455 cuando la suma correcta era $2.792.455.
import { describe, it, expect } from 'vitest';
import { extractCopAmounts, legitimateTotals, parseAmountToken } from '../src/tools/amounts';
import { checkAvailabilityTool } from '../src/tools/read-tools';
import { replyTool } from '../src/tools/action-tools';
import { makeCtx, makeEmail, makeOption } from './helpers/fakes';

describe('parseAmountToken / extractCopAmounts', () => {
  it('parses thousands separators and drops decimals', () => {
    expect(parseAmountToken('538.000')).toBe(538000);
    expect(parseAmountToken('538,000.00')).toBe(538000);
    expect(parseAmountToken('2.792.455')).toBe(2792455);
    expect(parseAmountToken('1.207,48')).toBe(1207);
  });
  it('extracts peso amounts ($ prefix or COP suffix) and ignores small/USD amounts', () => {
    const text = 'Total: $2.792.455 COP (aprox. USD 983,54). Antes de impuestos 519.903 COP. Anticipo $50.000. Wifi $0';
    expect(extractCopAmounts(text).sort((a, b) => a - b)).toEqual([50000, 519903, 2792455]);
  });
  it('does not confuse dollars written with "$" and decimals with pesos', () => {
    expect(extractCopAmounts('USD $1,207.48 y $217.93')).toEqual([]);
  });
  it('ignores phone numbers, bank accounts and dates (no $ and no COP)', () => {
    expect(extractCopAmounts('Cuenta 098-0000-1054, celular 3001234567, reserva CB39449891, 2026-12-15')).toEqual([]);
  });
});

describe('legitimateTotals', () => {
  it('includes singles, multiples, mixed subtotals and the full sum', () => {
    // 3 dobles de $618.685 y 1 triple de $936.400
    const { amounts, complete } = legitimateTotals([[618685], [618685], [618685], [936400]]);
    expect(complete).toBe(true);
    expect(amounts.has(618685)).toBe(true);
    expect(amounts.has(618685 * 3)).toBe(true); // 3 dobles = 1.856.055
    expect(amounts.has(618685 * 3 + 936400)).toBe(true); // total correcto = 2.792.455
    expect(amounts.has(618685 * 2 + 936400)).toBe(true); // 2 dobles + 1 triple
  });
  it('does NOT include a wrong sum', () => {
    const { amounts } = legitimateTotals([[618685], [618685], [618685], [936400]]);
    expect(amounts.has(2790455)).toBe(false);
  });
  it('gives up (complete=false) instead of exploding with too many combinations', () => {
    // Precios en potencias de 10: cada combinación distinta da una suma distinta (126 sumas para 5 habitaciones).
    const many = Array.from({ length: 5 }, () => [1, 10, 100, 1000, 10000]);
    expect(legitimateTotals(many, 50).complete).toBe(false);
    expect(legitimateTotals(many, 50_000).complete).toBe(true);
  });
});

describe('reply_to_email rechaza montos que no provienen de las herramientas', () => {
  const rooms = [{ adults: 2 }, { adults: 2 }, { adults: 2 }, { adults: 3 }];
  const args = JSON.stringify({ city: 'CARTAGENA', hotel: 'AVEXI', checkIn: '2027-03-24', nights: 3, rooms });

  async function ctxWithQuote() {
    const ctx = makeCtx({ mode: 'draft', email: makeEmail({ body: 'Quiero 3 habitaciones dobles y 1 triple en Avexi del 24 al 27 de marzo' }) });
    const opt = (roomIndex: number, priceFinal: number, roomName: string) =>
      makeOption({ hotel: 'AVEXI', roomIndex, roomName, priceFinal, priceBeforeTax: Math.round(priceFinal / 1.19) });
    ctx.api.availability = {
      options: [opt(0, 618685, 'Doble'), opt(1, 618685, 'Doble'), opt(2, 618685, 'Doble'), opt(3, 936400, 'Triple')],
    };
    await checkAvailabilityTool.execute(args, ctx);
    return ctx;
  }

  it('REJECTS the real Olamtravel error: a total off by $2.000', async () => {
    const ctx = await ctxWithQuote();
    const r = (await replyTool.execute(
      JSON.stringify({ body: 'Estimado cliente,\n3 dobles a $618.685 COP cada una y 1 triple a $936.400 COP.\nTotal: $2.790.455 COP' }),
      ctx,
    )) as { success: boolean; error?: string };
    expect(r.success).toBe(false);
    expect(r.error).toContain('$2.790.455 COP');
    expect(r.error).toMatch(/quoteTotals/);
    expect(ctx.state.replied).toBeUndefined();
    expect(ctx.gateway.called('createReplyDraft')).toBe(false);
  });

  it('ACCEPTS the correct total, unit prices and the 3-room subtotal', async () => {
    const ctx = await ctxWithQuote();
    const r = (await replyTool.execute(
      JSON.stringify({
        body: 'Estimado cliente,\n3 dobles x $618.685 COP = $1.856.055 COP.\n1 triple: $936.400 COP.\nTotal: $2.792.455 COP',
      }),
      ctx,
    )) as { success: boolean };
    expect(r.success).toBe(true);
    expect(ctx.state.replied).toBe('drafted');
  });

  it('check_availability hands the model the correct total already summed by code', async () => {
    const ctx = makeCtx({ email: makeEmail({ body: 'Cotización' }) });
    const opt = (roomIndex: number, priceFinal: number) => makeOption({ hotel: 'AVEXI', roomIndex, priceFinal, priceBeforeTax: priceFinal - 1000 });
    ctx.api.availability = { options: [opt(0, 618685), opt(1, 618685), opt(2, 618685), opt(3, 936400)] };
    const r = (await checkAvailabilityTool.execute(args, ctx)) as { quoteTotals: { hotelName: string; cheapestTotalFinal: number }[] };
    expect(r.quoteTotals).toHaveLength(1);
    expect(r.quoteTotals[0]).toMatchObject({ hotelName: 'Avexi Suites', cheapestTotalFinal: 2792455 });
  });

  it('REJECTS an invented price even for a single room', async () => {
    const ctx = await ctxWithQuote();
    const r = (await replyTool.execute(JSON.stringify({ body: 'Estimado cliente, la doble cuesta $450.000 COP por noche.' }), ctx)) as { success: boolean };
    expect(r.success).toBe(false);
  });

  it('accepts an amount the CUSTOMER wrote (echoing it back is not inventing it)', async () => {
    const ctx = makeCtx({ mode: 'draft', email: makeEmail({ body: 'Mi presupuesto es de $1.500.000 COP en total' }) });
    const r = (await replyTool.execute(JSON.stringify({ body: 'Estimado cliente, tomamos nota de su presupuesto de $1.500.000 COP.' }), ctx)) as { success: boolean };
    expect(r.success).toBe(true);
  });

  it('accepts a price we already quoted earlier in the thread', async () => {
    const ctx = makeCtx({
      mode: 'draft',
      email: makeEmail({ body: 'Perfecto, quiero reservar' }),
      thread: [{ id: 'q', from: 'reservas@gehsuites.com', date: 'd', fromUs: true, body: 'Total: $538.000 COP' }],
    });
    const r = (await replyTool.execute(JSON.stringify({ body: 'Estimado cliente, el valor cotizado fue $538.000 COP.' }), ctx)) as { success: boolean };
    expect(r.success).toBe(true);
  });

  it('does not block replies without amounts or with dollar-only figures', async () => {
    const ctx = makeCtx({ mode: 'draft' });
    const r = (await replyTool.execute(JSON.stringify({ body: 'Estimado cliente, con gusto le ayudamos con su solicitud.' }), ctx)) as { success: boolean };
    expect(r.success).toBe(true);
  });

  it('skips the check when the totals were too many to enumerate', async () => {
    const ctx = makeCtx({ mode: 'draft' });
    ctx.state.amountsVerifiable = false;
    const r = (await replyTool.execute(JSON.stringify({ body: 'Estimado cliente, el total es $999.999 COP.' }), ctx)) as { success: boolean };
    expect(r.success).toBe(true);
  });
});

describe('parseAmountToken: puntuación al final de la frase', () => {
  it('ignores a trailing period or comma', () => {
    expect(parseAmountToken('538.000.')).toBe(538000);
    expect(parseAmountToken('2.792.455,')).toBe(2792455);
    expect(parseAmountToken('217.93.')).toBe(217);
  });
  it('a dollar amount at the end of a sentence is not mistaken for pesos', () => {
    expect(extractCopAmounts('Son unos USD $217.93.')).toEqual([]);
    expect(extractCopAmounts('El total es $538.000.')).toEqual([538000]);
  });
});
