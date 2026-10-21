import { describe, it, expect, vi } from 'vitest';
import { buildReportData, classifyResponse, OpenClawReporter, type CycleReportInput } from '../src/reporting/openclaw';
import { makeEmail } from './helpers/fakes';

const base = (over: Partial<CycleReportInput> = {}): CycleReportInput => ({
  runAt: new Date('2026-10-09T15:00:00Z'),
  completedAt: new Date('2026-10-09T15:00:04Z'),
  mode: 'draft',
  total: 3,
  results: { drafted: 1, escalated: 1, ignored: 1 },
  items: [
    { email: makeEmail({ id: 'a', from: 'Ana <ana@x.com>' }), status: 'drafted', reason: '', responseBody: 'Estimado cliente, ...' },
    { email: makeEmail({ id: 'b', from: 'b@y.com' }), status: 'escalated', reason: 'Queja' },
    { email: makeEmail({ id: 'c', from: 'c@y.com' }), status: 'ignored', reason: 'OTA' },
  ],
  ...over,
});

describe('buildReportData', () => {
  it('mimics the previous agent schema', () => {
    const d = buildReportData(base()) as any;
    expect(d.schema).toBe('correos_reservas.email_review_run.v1');
    expect(d.run).toMatchObject({ durationMs: 4000, dryRun: true });
    expect(d.summary).toMatchObject({ totalUnread: 3, selected: 3, sent: 0, manualReview: 1, failed: 0 });
    expect(d.metrics.byStatus).toEqual({ drafted: 1, manual_review: 1, processed: 1 });
    expect(d.metrics.byAction).toEqual({ reply: 1, manual_review: 1, skip: 1 });
    expect(d.metrics.byDomain).toEqual({ 'x.com': 1, 'y.com': 2 });
    expect(d.items).toHaveLength(3);
    expect(d.items[0]).toMatchObject({ id: 'a', status: 'drafted', action: 'reply', sent: false });
    expect(d.items[1]).toMatchObject({ needsHuman: true, notes: ['Queja'] });
  });

  it('is not a dry run only in auto mode, and counts real sends', () => {
    const d = buildReportData(base({ mode: 'auto', items: [{ email: makeEmail(), status: 'replied', reason: '', responseBody: 'x'.repeat(20) }] })) as any;
    expect(d.run.dryRun).toBe(false);
    expect(d.summary.sent).toBe(1);
    expect(d.items[0].sent).toBe(true);
  });

  it('reports idle cycles with zero items', () => {
    const d = buildReportData(base({ total: 0, results: {}, items: [] })) as any;
    expect(d.summary).toMatchObject({ selected: 0, sent: 0 });
    expect(d.items).toEqual([]);
  });
});

describe('OpenClawReporter', () => {
  const cfg = { apiKey: 'k', baseUrl: 'http://h/api', agentName: 'Agente correos reservas' };

  it('posts agentName + data with the key header', async () => {
    const fetchImpl = vi.fn().mockResolvedValue({ ok: true, status: 201 });
    const ok = await new OpenClawReporter({ ...cfg, fetchImpl: fetchImpl as never }, () => {}).report(base());
    expect(ok).toBe(true);
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe('http://h/api');
    expect(init.headers['x-openclaw-key']).toBe('k');
    const body = JSON.parse(init.body);
    expect(body.agentName).toBe('Agente correos reservas');
    expect(body.data.schema).toBe('correos_reservas.email_review_run.v1');
  });

  it('never throws when the network fails or the API rejects', async () => {
    const log = vi.fn();
    const failing = vi.fn().mockRejectedValue(new Error('ECONNREFUSED'));
    expect(await new OpenClawReporter({ ...cfg, fetchImpl: failing as never }, log).report(base())).toBe(false);
    const rejecting = vi.fn().mockResolvedValue({ ok: false, status: 422 });
    expect(await new OpenClawReporter({ ...cfg, fetchImpl: rejecting as never }, log).report(base())).toBe(false);
    expect(log).toHaveBeenCalledTimes(2);
  });

  it('does nothing without an API key', async () => {
    const fetchImpl = vi.fn();
    const r = new OpenClawReporter({ ...cfg, apiKey: undefined, fetchImpl: fetchImpl as never }, () => {});
    expect(r.enabled).toBe(false);
    expect(await r.report(base())).toBe(false);
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

describe('classifyResponse', () => {
  const act = (tool: string, result: unknown = {}) => ({ tool, result: JSON.stringify(result) });
  it('classifies each kind of reply by what the agent did', () => {
    expect(classifyResponse([act('reply_to_email')])).toBe('data_request');
    expect(classifyResponse([act('check_availability', { options: [] }), act('reply_to_email')])).toBe('quotation');
    expect(classifyResponse([act('check_availability'), act('create_booking', { success: true, locator: 'CB1' }), act('reply_to_email')])).toBe('booking_created');
    expect(classifyResponse([act('confirm_or_check_booking', { success: true }), act('reply_to_email')])).toBe('booking_status');
    expect(classifyResponse([act('cancel_booking', { cancelled: true }), act('reply_to_email')])).toBe('booking_cancelled');
    expect(classifyResponse([act('generate_payment_link', { success: true }), act('reply_to_email')])).toBe('payment_link');
    expect(classifyResponse([act('get_hotel_info'), act('reply_to_email')])).toBe('hotel_info');
  });
  it('does not count a failed action', () => {
    expect(classifyResponse([act('create_booking', { success: false, error: 'x' }), act('reply_to_email')])).toBe('data_request');
  });
  it('reports category per item and a byCategory tally', () => {
    const d = buildReportData(base({ items: [
      { email: makeEmail({ id: 'a' }), status: 'replied', reason: '', responseBody: 'x', category: 'quotation' },
      { email: makeEmail({ id: 'b' }), status: 'replied', reason: '', responseBody: 'x', category: 'quotation' },
      { email: makeEmail({ id: 'c' }), status: 'escalated', reason: 'r' },
    ] })) as any;
    expect(d.metrics.byCategory).toEqual({ quotation: 2 });
    expect(d.items.map((i: any) => i.category)).toEqual(['quotation', 'quotation', null]);
  });
});
