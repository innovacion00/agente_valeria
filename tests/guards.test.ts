import { describe, it, expect } from 'vitest';
import { finalizeBody, stripEmoji, threadMentionsPrice } from '../src/tools/guards';
import type { ThreadMessage } from '../src/types';

const msg = (body: string, fromUs = true): ThreadMessage => ({ id: 'x', from: 'x', date: 'd', body, fromUs });

describe('threadMentionsPrice', () => {
  it('finds a price we quoted (thousand separators)', () => {
    expect(threadMentionsPrice([msg('Precio final: $538,000 COP')], 538000)).toBe(true);
    expect(threadMentionsPrice([msg('Precio final: $538.000 COP')], 538000)).toBe(true);
  });
  it('handles trailing decimals', () => {
    expect(threadMentionsPrice([msg('Total $538,000.00')], 538000)).toBe(true);
  });
  it('ignores prices only the customer wrote', () => {
    expect(threadMentionsPrice([msg('Quiero pagar 538000', false)], 538000)).toBe(false);
  });
  it('does not match substrings of other numbers', () => {
    expect(threadMentionsPrice([msg('Total $5,380,000')], 538000)).toBe(false);
    expect(threadMentionsPrice([msg('Fecha 2026-10-20')], 1020)).toBe(false);
  });
  it('returns false for an empty thread', () => {
    expect(threadMentionsPrice([], 1000)).toBe(false);
  });
});

describe('stripEmoji / finalizeBody', () => {
  it('removes emojis', () => {
    expect(stripEmoji('Hola 😀 mundo ✅')).toBe('Hola  mundo ');
  });
  it('appends the signature once', () => {
    const out = finalizeBody('Estimado cliente,\nGracias.', 'Atentamente,\nGeh Suites');
    expect(out.endsWith('Atentamente,\nGeh Suites')).toBe(true);
    expect(finalizeBody(out, 'Atentamente,\nGeh Suites')).toBe(out);
  });
});
