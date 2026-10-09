import { describe, it, expect } from 'vitest';
import { loadEnv } from '../src/config/env';

const base = {
  OPENAI_API_KEY: 'sk-test',
  GMAIL_CLIENT_ID: 'id',
  GMAIL_CLIENT_SECRET: 'secret',
  GMAIL_REFRESH_TOKEN: 'refresh',
  AUTOCORE_ACCESS_KEY: 'ak',
  AUTOCORE_SECRET_KEY: 'sk',
};

describe('loadEnv', () => {
  it('applies safe defaults (dry-run mode)', () => {
    const env = loadEnv(base);
    expect(env.MODE).toBe('dry-run');
    expect(env.POLL_INTERVAL_SECONDS).toBe(90);
    expect(env.MAX_EMAIL_ATTEMPTS).toBe(3);
    expect(env.MAILBOX_ADDRESS).toBe('reservas@gehsuites.com');
    expect(env.LEGAL_FORWARD_TO).toBe('alejandrodussan@gmail.com');
    expect(env.LOOKBACK_DAYS).toBe(3);
    expect(env.MIN_EMAIL_AGE_MINUTES).toBe(5);
    expect(env.MAX_THREADS_PER_CYCLE).toBe(100);
    expect(env.GEH_API_BASE_URL).toBe('https://webhook.gehsuitesapps.com');
    expect(env.AUTOCORE_BASE_URL).toBe('https://api.autocore.pro');
  });

  it('accepts explicit mode', () => {
    expect(loadEnv({ ...base, MODE: 'auto' }).MODE).toBe('auto');
  });

  it('rejects an invalid mode', () => {
    expect(() => loadEnv({ ...base, MODE: 'yolo' })).toThrow();
  });

  it('rejects missing credentials', () => {
    expect(() => loadEnv({ ...base, OPENAI_API_KEY: undefined })).toThrow();
    expect(() => loadEnv({ ...base, AUTOCORE_SECRET_KEY: undefined })).toThrow();
  });
});

describe('loadEnv: espera mínima antes de responder', () => {
  const required = {
    OPENAI_API_KEY: 'k', GMAIL_CLIENT_ID: 'i', GMAIL_CLIENT_SECRET: 's', GMAIL_REFRESH_TOKEN: 'r',
    AUTOCORE_ACCESS_KEY: 'a', AUTOCORE_SECRET_KEY: 's',
  };
  it('defaults to 5 minutes', () => {
    expect(loadEnv(required).MIN_EMAIL_AGE_MINUTES).toBe(5);
  });
  it('can be overridden, including 0 to disable the wait', () => {
    expect(loadEnv({ ...required, MIN_EMAIL_AGE_MINUTES: '12' }).MIN_EMAIL_AGE_MINUTES).toBe(12);
    expect(loadEnv({ ...required, MIN_EMAIL_AGE_MINUTES: '0' }).MIN_EMAIL_AGE_MINUTES).toBe(0);
  });
  it('rejects negative values', () => {
    expect(() => loadEnv({ ...required, MIN_EMAIL_AGE_MINUTES: '-1' })).toThrow();
  });
});
