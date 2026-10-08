import { describe, it, expect } from 'vitest';
import { Outbox } from '../src/outbox';
import { FakeGateway, makeEmail } from './helpers/fakes';

describe('Outbox', () => {
  it('auto: sends replies and marks read', async () => {
    const gw = new FakeGateway();
    const out = new Outbox(gw, 'auto', () => {});
    expect(await out.reply(makeEmail(), 'hola')).toBe('sent');
    await out.markHandled('m1');
    expect(gw.called('reply')).toBe(true);
    expect(gw.called('markRead')).toBe(true);
  });

  it('draft: creates a draft, never sends, never marks read', async () => {
    const gw = new FakeGateway();
    const out = new Outbox(gw, 'draft', () => {});
    expect(await out.reply(makeEmail(), 'hola')).toBe('drafted');
    await out.markHandled('m1');
    expect(gw.called('createReplyDraft')).toBe(true);
    expect(gw.called('reply')).toBe(false);
    expect(gw.called('markRead')).toBe(false);
  });

  it('dry-run: performs no mail operation at all', async () => {
    const gw = new FakeGateway();
    const out = new Outbox(gw, 'dry-run', () => {});
    expect(await out.reply(makeEmail(), 'hola')).toBe('dry_run');
    expect(await out.forward(makeEmail(), 'x@y.com')).toBe('dry_run');
    await out.markHandled('m1');
    expect(gw.calls.filter((c) => c.method !== 'listPending')).toHaveLength(0);
  });

  it('forward: auto sends, draft drafts', async () => {
    const auto = new FakeGateway();
    expect(await new Outbox(auto, 'auto', () => {}).forward(makeEmail(), 'x@y.com')).toBe('sent');
    expect(auto.called('forward')).toBe(true);
    const draft = new FakeGateway();
    expect(await new Outbox(draft, 'draft', () => {}).forward(makeEmail(), 'x@y.com')).toBe('drafted');
    expect(draft.called('createForwardDraft')).toBe(true);
  });
});
