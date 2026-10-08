import { describe, it, expect } from 'vitest';
import { runCycle } from '../src/pipeline/run-cycle';
import { Store } from '../src/store/store';
import { Outbox } from '../src/outbox';
import { FakeBookingApi, FakeGateway, FakeLlm, POLICIES, makeEmail } from './helpers/fakes';

describe('runCycle', () => {
  it('processes every pending email and keeps going after a failure', async () => {
    const gateway = new FakeGateway();
    gateway.pending = [makeEmail({ id: 'a', from: 'x@booking.com' }), makeEmail({ id: 'b', from: 'y@expedia.com' })];
    const store = new Store(':memory:', 'auto');
    const original = store.recordOutcome.bind(store);
    let first = true;
    store.recordOutcome = (...args) => {
      if (first) { first = false; throw new Error('db boom'); }
      return original(...args);
    };
    const summary = await runCycle({
      store, gateway, outbox: new Outbox(gateway, 'auto', () => {}), api: new FakeBookingApi(),
      llm: new FakeLlm([]), policies: POLICIES, mode: 'auto', signature: 's', maxIterations: 3, maxAttempts: 3,
      legalForwardTo: 'l@x.com', now: () => new Date(), log: () => {},
    });
    expect(summary.total).toBe(2);
    expect(store.statusOf('b')?.status).toBe('ignored');
  });
});
