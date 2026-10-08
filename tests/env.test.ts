import { describe, it, expect } from 'vitest';
import { loadEnv } from '../src/config/env';

const base = {
  OPENAI_API_KEY: 'sk-test',
  GMAIL_CLIENT_ID: 'id',
  GMAIL_CLIENT_SECRET: 'secret',
  GMAIL_REFRESH_TOKEN: 'refresh',
  BOOKING_API_BASE_URL: 'https://api.example.com',
  BOOKING_API_TOKEN: 'tok',
};

describe('loadEnv', () => {
  it('applies safe defaults (dry-run mode)', () => {
    const env = loadEnv(base);
    expect(env.MODE).toBe('dry-run');
    expect(env.POLL_INTERVAL_SECONDS).toBe(90);
    expect(env.MAX_EMAIL_ATTEMPTS).toBe(3);
    expect(env.MAILBOX_ADDRESS).toBe('reservas@gehsuites.com');
    expect(env.LEGAL_FORWARD_TO).toBe('alejandrodussan@gmail.com');
  });

  it('accepts explicit mode', () => {
    expect(loadEnv({ ...base, MODE: 'auto' }).MODE).toBe('auto');
  });

  it('rejects an invalid mode', () => {
    expect(() => loadEnv({ ...base, MODE: 'yolo' })).toThrow();
  });

  it('rejects missing credentials', () => {
    expect(() => loadEnv({ ...base, OPENAI_API_KEY: undefined })).toThrow();
  });
});
