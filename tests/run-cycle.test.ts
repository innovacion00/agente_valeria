import { describe, it, expect } from 'vitest';
import { runCycle } from '../src/pipeline/run-cycle';
import { Store } from '../src/store/store';
import { Outbox } from '../src/outbox';
import { FakeBookingApi, FakeGateway, FakeLlm, POLICIES, done, makeEmail, toolCall } from './helpers/fakes';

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

  it('reports the body and category of the reply the agent sent', async () => {
    const gateway = new FakeGateway();
    gateway.pending = [makeEmail({ id: 'a', body: 'Hola, ¿el parqueadero es gratis?' })];
    const store = new Store(':memory:', 'auto');
    const body = 'Estimado cliente, el parqueadero es gratis en ambos hoteles.';
    const summary = await runCycle({
      store, gateway, outbox: new Outbox(gateway, 'auto', () => {}), api: new FakeBookingApi(),
      llm: new FakeLlm([toolCall('get_hotel_info', { topic: 'parking', city: 'BOGOTA' }), toolCall('reply_to_email', { body }), done]),
      policies: POLICIES, mode: 'auto', signature: 's', maxIterations: 6, maxAttempts: 3,
      legalForwardTo: 'l@x.com', now: () => new Date('2026-10-08T12:00:00Z'), log: () => {},
    });
    expect(summary.items).toHaveLength(1);
    expect(summary.items[0].status).toBe('replied');
    expect(summary.items[0].responseBody).toBe(body);
    expect(summary.items[0].category).toBe('hotel_info');
  });
});
