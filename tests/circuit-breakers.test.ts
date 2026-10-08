import { describe, it, expect } from 'vitest';
import { processEmail, type PipelineDeps } from '../src/pipeline/process-email';
import { Store } from '../src/store/store';
import { Outbox } from '../src/outbox';
import { loadEnv } from '../src/config/env';
import { FakeBookingApi, FakeGateway, FakeLlm, POLICIES, done, makeEmail, toolCall } from './helpers/fakes';
import type { Mode } from '../src/types';

const replyScript = () => [toolCall('reply_to_email', { body: 'Estimado cliente, con gusto le ayudamos.' }), done];

function setup(mode: Mode, limits?: PipelineDeps['limits']) {
  const gateway = new FakeGateway();
  const store = new Store(':memory:', mode);
  const deps: PipelineDeps = {
    store, gateway, api: new FakeBookingApi(), llm: new FakeLlm(replyScript()),
    outbox: new Outbox(gateway, mode, () => {}),
    policies: POLICIES, mode, signature: 'Atentamente,\nGeh Suites Hotels',
    maxIterations: 6, maxAttempts: 2, legalForwardTo: 'legal@example.com',
    now: () => new Date(), log: () => {}, limits,
  };
  return { deps, gateway, store };
}

const seed = (store: Store, n: number, threadId: string, prefix: string) => {
  for (let i = 0; i < n; i++) {
    store.recordOutcome({ emailId: `${prefix}${i}`, threadId, from: 'x@y.com', subject: 's' }, 'replied');
  }
};

describe('frenos de emergencia en modo auto', () => {
  it('escalates instead of replying once the hourly cap is reached', async () => {
    const { deps, gateway, store } = setup('auto', { repliesPerHour: 3, repliesPerThreadPerDay: 99 });
    seed(store, 3, 'otros-hilos', 'h');
    expect(await processEmail(deps, makeEmail({ id: 'nuevo' }))).toBe('escalated');
    expect(gateway.called('reply')).toBe(false);
    expect(store.statusOf('nuevo')?.reason).toMatch(/Freno de emergencia.*última hora/);
  });

  it('escalates when one thread already got its daily share of automatic replies (loop guard)', async () => {
    const { deps, gateway, store } = setup('auto', { repliesPerHour: 99, repliesPerThreadPerDay: 2 });
    seed(store, 2, 't1', 'p');
    expect(await processEmail(deps, makeEmail({ id: 'otro-mensaje', threadId: 't1' }))).toBe('escalated');
    expect(gateway.called('reply')).toBe(false);
    expect(store.statusOf('otro-mensaje')?.reason).toMatch(/en este hilo hoy/);
  });

  it('still replies when under the limits, and a different thread is unaffected', async () => {
    const { deps, gateway, store } = setup('auto', { repliesPerHour: 99, repliesPerThreadPerDay: 2 });
    seed(store, 2, 'otro-hilo', 'q');
    expect(await processEmail(deps, makeEmail({ id: 'ok', threadId: 't1' }))).toBe('replied');
    expect(gateway.called('reply')).toBe(true);
  });

  it('does not apply in dry-run or draft modes', async () => {
    for (const mode of ['dry-run', 'draft'] as const) {
      const { deps, store } = setup(mode, { repliesPerHour: 1, repliesPerThreadPerDay: 1 });
      seed(store, 5, 't1', `m${mode}`);
      const status = await processEmail(deps, makeEmail({ id: `nuevo-${mode}`, threadId: 't1' }));
      expect(status, mode).not.toBe('escalated');
    }
  });

  it('uses safe defaults (20 per hour, 3 per thread per day) when no limits are configured', async () => {
    const { deps, store } = setup('auto');
    seed(store, 3, 't1', 'd');
    expect(await processEmail(deps, makeEmail({ id: 'x', threadId: 't1' }))).toBe('escalated');
  });
});

describe('configuración de los frenos', () => {
  it('defaults to 20 replies per hour and 3 per thread per day', () => {
    const env = loadEnv({
      OPENAI_API_KEY: 'k', GMAIL_CLIENT_ID: 'i', GMAIL_CLIENT_SECRET: 's', GMAIL_REFRESH_TOKEN: 'r',
      AUTOCORE_ACCESS_KEY: 'a', AUTOCORE_SECRET_KEY: 's',
    });
    expect(env.MAX_REPLIES_PER_HOUR).toBe(20);
    expect(env.MAX_REPLIES_PER_THREAD_PER_DAY).toBe(3);
  });
});

describe('Store.repliesSince', () => {
  const ref = (id: string, threadId: string) => ({ emailId: id, threadId, from: 'a@b.com', subject: 's' });
  it('counts only replied emails, optionally per thread', () => {
    const s = new Store(':memory:', 'auto');
    s.recordOutcome(ref('1', 'tA'), 'replied');
    s.recordOutcome(ref('2', 'tA'), 'replied');
    s.recordOutcome(ref('3', 'tB'), 'replied');
    s.recordOutcome(ref('4', 'tA'), 'escalated');
    s.recordOutcome(ref('5', 'tA'), 'ignored');
    const since = new Date(Date.now() - 60_000).toISOString();
    expect(s.repliesSince(since)).toBe(3);
    expect(s.repliesSince(since, 'tA')).toBe(2);
    expect(s.repliesSince(since, 'tB')).toBe(1);
  });
  it('ignores replies older than the window', () => {
    const s = new Store(':memory:', 'auto');
    s.recordOutcome(ref('1', 'tA'), 'replied');
    expect(s.repliesSince(new Date(Date.now() + 60_000).toISOString())).toBe(0);
  });
});
