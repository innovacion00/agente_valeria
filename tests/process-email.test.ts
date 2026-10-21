import { describe, it, expect } from 'vitest';
import { processEmail, type PipelineDeps } from '../src/pipeline/process-email';
import { Store } from '../src/store/store';
import { Outbox } from '../src/outbox';
import { FakeBookingApi, FakeGateway, FakeLlm, POLICIES, done, makeEmail, toolCall } from './helpers/fakes';
import type { AssistantMessage } from '../src/agent/agent';
import type { Mode, ThreadMessage } from '../src/types';

function setup(mode: Mode, script: AssistantMessage[] = []) {
  const gateway = new FakeGateway();
  const api = new FakeBookingApi();
  const store = new Store(':memory:', mode);
  const llm = new FakeLlm(script);
  const deps: PipelineDeps = {
    store, gateway, api, llm,
    outbox: new Outbox(gateway, mode, () => {}),
    policies: POLICIES,
    mode,
    signature: 'Atentamente,\nGeh Suites Hotels',
    maxIterations: 6,
    maxAttempts: 2,
    legalForwardTo: 'legal@example.com',
    now: () => new Date('2026-10-08T12:00:00Z'),
    log: () => {},
  };
  return { deps, gateway, api, store, llm };
}

const clientMsg = (body: string): ThreadMessage => ({ id: 'm1', from: 'Cliente <cliente@gmail.com>', date: 'd', body, fromUs: false });

describe('processEmail', () => {
  it('ignores OTA mail without calling the LLM, and marks it read in auto', async () => {
    const { deps, gateway, store, llm } = setup('auto');
    const status = await processEmail(deps, makeEmail({ from: 'x@booking.com' }));
    expect(status).toBe('ignored');
    expect(gateway.called('markRead')).toBe(true);
    expect(llm.seen).toHaveLength(0);
    expect(store.statusOf('m1')?.status).toBe('ignored');
  });

  it('forwards legal mail to the configured address', async () => {
    const { deps, gateway } = setup('auto');
    const status = await processEmail(deps, makeEmail({ body: 'Presento un derecho de petición' }));
    expect(status).toBe('forwarded');
    expect(gateway.calls.find((c) => c.method === 'forward')?.args).toEqual(['m1', 'legal@example.com']);
  });

  it('escalates keywords: no reply, stays unread', async () => {
    const { deps, gateway, store } = setup('auto');
    const status = await processEmail(deps, makeEmail({ body: 'Quiero un reembolso' }));
    expect(status).toBe('escalated');
    expect(gateway.called('reply')).toBe(false);
    expect(gateway.called('markRead')).toBe(false);
    expect(store.statusOf('m1')?.reason).toContain('Reembolso');
  });

  it('answers a request end to end (auto)', async () => {
    const { deps, gateway, store } = setup('auto', [
      toolCall('get_hotel_info', { topic: 'parking', city: 'BOGOTA' }),
      toolCall('reply_to_email', { body: 'Estimado cliente, el parqueadero es gratis en ambos hoteles.' }),
      done,
    ]);
    gateway.threads['t1'] = [clientMsg('¿Hay parqueadero en Bogotá?')];
    const status = await processEmail(deps, makeEmail({ body: '¿Hay parqueadero en Bogotá?' }));
    expect(status).toBe('replied');
    expect(gateway.called('reply')).toBe(true);
    expect(gateway.called('markRead')).toBe(true);
    expect(store.actionsFor('m1').map((a) => a.tool)).toEqual(['get_hotel_info', 'reply_to_email']);
  });

  it('answers a thread with 2 previous messages (request + our reply) and escalates a longer one', async () => {
    const msg = (id: string, fromUs: boolean): ThreadMessage => ({ id, from: fromUs ? 'reservas@gehsuites.com' : 'Cliente <cliente@gmail.com>', date: 'd', body: fromUs ? 'Respuesta\nAtentamente,\nGeh Suites Hotels' : 'texto', fromUs });
    const short = setup('auto', [toolCall('reply_to_email', { body: 'Estimado cliente, con gusto le ayudamos.' }), done]);
    short.gateway.threads['t1'] = [msg('a', false), msg('b', true), msg('m1', false)];
    expect(await processEmail(short.deps, makeEmail({ body: 'La ciudad es Cartagena' }))).toBe('replied');

    const long = setup('auto');
    long.gateway.threads['t1'] = [msg('a', false), msg('b', true), msg('c', false), msg('d', true), msg('m1', false)];
    expect(await processEmail(long.deps, makeEmail({ body: 'La ciudad es Cartagena' }))).toBe('escalated');
    expect(long.llm.seen).toHaveLength(0);
    expect(long.store.statusOf('m1')?.reason).toContain('Hilo largo');
  });

  it('draft mode records "drafted" and does not send', async () => {
    const { deps, gateway } = setup('draft', [
      toolCall('reply_to_email', { body: 'Estimado cliente, con gusto le ayudamos.' }),
      done,
    ]);
    const status = await processEmail(deps, makeEmail());
    expect(status).toBe('drafted');
    expect(gateway.called('createReplyDraft')).toBe(true);
    expect(gateway.called('reply')).toBe(false);
  });

  it('dry-run records dry_run and touches nothing', async () => {
    const { deps, gateway } = setup('dry-run', [
      toolCall('reply_to_email', { body: 'Estimado cliente, con gusto le ayudamos.' }),
      done,
    ]);
    expect(await processEmail(deps, makeEmail())).toBe('dry_run');
    expect(gateway.calls.filter((c) => c.method !== 'getThread')).toHaveLength(0);
  });

  it('leaves the email unanswered when the booking is not found', async () => {
    const { deps, gateway, store } = setup('auto', [
      toolCall('confirm_or_check_booking', { locator: 'ZZZ999', guestName: 'Pérez' }),
      toolCall('reply_to_email', { body: 'No encontramos su reserva.' }),
      done,
    ]);
    const status = await processEmail(deps, makeEmail({ body: 'Confirmo mi reserva ZZZ999, Pérez' }));
    expect(status).toBe('suppressed');
    expect(gateway.called('reply')).toBe(false);
    expect(store.statusOf('m1')?.reason).toContain('no encontrada');
  });

  it('escalates when the agent ends without replying or holding', async () => {
    const { deps } = setup('auto', [done, done]); // el segundo "done" es la respuesta tras el empujón
    expect(await processEmail(deps, makeEmail())).toBe('escalated');
  });

  it('retries on errors and escalates after maxAttempts', async () => {
    const { deps, api } = setup('auto', [
      toolCall('check_availability', { city: 'CARTAGENA', checkIn: '2026-12-15', nights: 2, rooms: [{ adults: 2 }] }),
      toolCall('check_availability', { city: 'CARTAGENA', checkIn: '2026-12-15', nights: 2, rooms: [{ adults: 2 }] }),
    ]);
    api.failWith = new Error('API caída');
    expect(await processEmail(deps, makeEmail())).toBe('error');
    expect(await processEmail(deps, makeEmail())).toBe('escalated');
  });

  it('skips emails already processed', async () => {
    const { deps, gateway } = setup('auto');
    await processEmail(deps, makeEmail({ from: 'x@booking.com' }));
    gateway.calls.length = 0;
    expect(await processEmail(deps, makeEmail({ from: 'x@booking.com' }))).toBe('skipped');
    expect(gateway.calls).toHaveLength(0);
  });
});

describe('processEmail: nunca reintenta un correo ya respondido', () => {
  it('records "replied" (not "error") if the agent fails after the reply was sent', async () => {
    const reply = toolCall('reply_to_email', { body: 'Estimado cliente, con gusto le ayudamos.' });
    const failing = toolCall('check_availability', { city: 'CARTAGENA', checkIn: '2026-12-15', nights: 2, rooms: [{ adults: 2 }] });
    // El modelo devuelve las dos llamadas en el mismo turno: primero responde y luego una consulta que falla.
    const both = { ...reply, tool_calls: [...reply.tool_calls!, ...failing.tool_calls!] };
    const { deps, gateway, api, store } = setup('auto', [both]);
    api.failWith = new Error('API caída');
    const status = await processEmail(deps, makeEmail());
    expect(status).toBe('replied');
    expect(gateway.calls.filter((c) => c.method === 'reply')).toHaveLength(1);
    expect(store.statusOf('m1')?.status).toBe('replied');
    // Un segundo ciclo no vuelve a procesarlo ni a responder
    expect(await processEmail(deps, makeEmail())).toBe('skipped');
    expect(gateway.calls.filter((c) => c.method === 'reply')).toHaveLength(1);
  });
});

describe('processEmail: correos sin texto', () => {
  it('escalates an email whose body is empty or only quoted text, without calling the LLM', async () => {
    for (const body of ['', '   \n  ', '> texto citado\n> más texto citado']) {
      const { deps, gateway, llm, store } = setup('auto');
      const status = await processEmail(deps, makeEmail({ body }));
      expect(status).toBe('escalated');
      expect(llm.seen).toHaveLength(0);
      expect(gateway.called('reply')).toBe(false);
      expect(store.statusOf('m1')?.reason).toMatch(/no trae texto/);
    }
  });
});
