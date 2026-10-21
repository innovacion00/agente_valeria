import { describe, it, expect } from 'vitest';
import { Store } from '../src/store/store';

const ref = { emailId: 'e1', threadId: 't1', from: 'a@b.com', subject: 'Hola' };

describe('Store', () => {
  it('unknown emails are not final', () => {
    expect(new Store(':memory:', 'auto').isFinal('e1')).toBe(false);
  });

  it('recorded outcomes are final', () => {
    const s = new Store(':memory:', 'auto');
    s.recordOutcome(ref, 'replied');
    expect(s.isFinal('e1')).toBe(true);
    expect(s.statusOf('e1')?.status).toBe('replied');
  });

  it('errors are not final and count attempts', () => {
    const s = new Store(':memory:', 'auto');
    expect(s.recordError(ref, 'boom', 3)).toBe('error');
    expect(s.isFinal('e1')).toBe(false);
    expect(s.statusOf('e1')?.attempts).toBe(1);
  });

  it('escalates after max attempts', () => {
    const s = new Store(':memory:', 'auto');
    s.recordError(ref, 'boom', 2);
    expect(s.recordError(ref, 'boom', 2)).toBe('escalated');
    expect(s.isFinal('e1')).toBe(true);
    expect(s.statusOf('e1')?.reason).toContain('boom');
  });

  it('dry_run outcomes are re-evaluated when the mode changes', () => {
    const dry = new Store(':memory:', 'dry-run');
    dry.recordOutcome(ref, 'dry_run');
    expect(dry.isFinal('e1')).toBe(true);
    expect(dry.statusOf('e1')?.status).toBe('dry_run');
    expect(dry.isFinalFor('e1', 'auto')).toBe(false);
  });

  it('drafted outcomes stay final across modes', () => {
    const s = new Store(':memory:', 'draft');
    s.recordOutcome(ref, 'drafted');
    expect(s.isFinalFor('e1', 'auto')).toBe(true);
  });

  it('logs actions', () => {
    const s = new Store(':memory:', 'auto');
    s.logAction('e1', 'check_availability', { a: 1 }, { ok: true });
    const actions = s.actionsFor('e1');
    expect(actions).toHaveLength(1);
    expect(actions[0].tool).toBe('check_availability');
    expect(JSON.parse(actions[0].args)).toEqual({ a: 1 });
  });

  it('stores tool arguments that already arrive as JSON text without encoding them twice', () => {
    const s = new Store(':memory:', 'auto');
    s.logAction('e1', 'reply_to_email', '{"body":"Estimado cliente"}', { success: true });
    expect(JSON.parse(s.actionsFor('e1')[0].args)).toEqual({ body: 'Estimado cliente' });
  });
});
