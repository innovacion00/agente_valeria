import { describe, it, expect } from 'vitest';
import { evaluateCancellation, parsePolicies, type CancellationPolicies } from '../src/config/cancellation';

const policies: CancellationPolicies = {
  AZUAN: {
    default: { refundable: true, freeCancellationHoursBeforeCheckIn: 72 },
    rates: { NR: { refundable: false }, FLEX: { refundable: true, freeCancellationHoursBeforeCheckIn: 24 } },
  },
};

// check-in 2026-10-20 00:00 hora Colombia (UTC-5) = 2026-10-20T05:00:00Z
const base = { hotel: 'AZUAN', rateCode: 'STD', checkIn: '2026-10-20' };

describe('evaluateCancellation', () => {
  it('allows when before the free-cancellation deadline (default rule)', () => {
    const r = evaluateCancellation(policies, { ...base, now: new Date('2026-10-10T12:00:00Z') });
    expect(r.allowed).toBe(true);
  });

  it('denies after the deadline (72h before check-in)', () => {
    const r = evaluateCancellation(policies, { ...base, now: new Date('2026-10-17T06:00:00Z') });
    expect(r.allowed).toBe(false);
    expect(r.reason).toMatch(/plazo/i);
  });

  it('allows exactly at the deadline', () => {
    // 2026-10-20T05:00Z - 72h = 2026-10-17T05:00Z
    const r = evaluateCancellation(policies, { ...base, now: new Date('2026-10-17T05:00:00Z') });
    expect(r.allowed).toBe(true);
  });

  it('denies non-refundable rates', () => {
    const r = evaluateCancellation(policies, { ...base, rateCode: 'NR', now: new Date('2026-10-01T00:00:00Z') });
    expect(r.allowed).toBe(false);
    expect(r.reason).toMatch(/no reembolsable/i);
  });

  it('rate-specific rule overrides the default', () => {
    const r = evaluateCancellation(policies, { ...base, rateCode: 'FLEX', now: new Date('2026-10-18T12:00:00Z') });
    expect(r.allowed).toBe(true);
  });

  it('denies when the hotel has no policy', () => {
    const r = evaluateCancellation(policies, { ...base, hotel: 'WINDSOR', now: new Date('2026-10-01T00:00:00Z') });
    expect(r.allowed).toBe(false);
    expect(r.reason).toMatch(/sin pol[ií]tica/i);
  });
});

describe('parsePolicies', () => {
  it('accepts a valid file', () => {
    expect(() => parsePolicies({ AZUAN: { default: { refundable: false } } })).not.toThrow();
  });
  it('rejects unknown hotels', () => {
    expect(() => parsePolicies({ NOEXISTE: { default: { refundable: false } } })).toThrow();
  });
  it('rejects refundable rules without a deadline', () => {
    expect(() => parsePolicies({ AZUAN: { default: { refundable: true } } })).toThrow();
  });
});
