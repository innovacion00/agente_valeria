import { describe, it, expect } from 'vitest';
import { bogotaDate } from '../src/config/dates';

describe('bogotaDate (UTC-5, sin horario de verano)', () => {
  it('uses the Colombian calendar date in the evening, when UTC is already tomorrow', () => {
    // 2026-10-08 20:30 en Bogotá = 2026-10-09T01:30:00Z
    expect(bogotaDate(new Date('2026-10-09T01:30:00Z'))).toBe('2026-10-08');
  });
  it('matches UTC during the day', () => {
    expect(bogotaDate(new Date('2026-10-08T15:00:00Z'))).toBe('2026-10-08');
  });
  it('handles the boundary at midnight Colombian time', () => {
    expect(bogotaDate(new Date('2026-10-08T04:59:59Z'))).toBe('2026-10-07');
    expect(bogotaDate(new Date('2026-10-08T05:00:00Z'))).toBe('2026-10-08');
  });
  it('crosses month and year boundaries', () => {
    expect(bogotaDate(new Date('2027-01-01T03:00:00Z'))).toBe('2026-12-31');
  });
});
