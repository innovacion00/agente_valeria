import { describe, it, expect, vi, afterEach } from 'vitest';
import { startPolling } from '../src/scheduler';

afterEach(() => vi.useRealTimers());

describe('startPolling', () => {
  it('does not start a new run while the previous one is still running', async () => {
    vi.useFakeTimers();
    let calls = 0;
    let release!: () => void;
    const run = () => {
      calls++;
      return new Promise<void>((resolve) => { release = resolve; });
    };
    const handle = startPolling(run, 1000, () => {});
    await vi.advanceTimersByTimeAsync(3500);
    expect(calls).toBe(1);
    release();
    await vi.advanceTimersByTimeAsync(1000);
    expect(calls).toBe(2);
    handle.stop();
  });

  it('survives a failing run', async () => {
    vi.useFakeTimers();
    let calls = 0;
    const run = async () => { calls++; throw new Error('boom'); };
    const handle = startPolling(run, 1000, () => {});
    await vi.advanceTimersByTimeAsync(2500);
    expect(calls).toBeGreaterThanOrEqual(2);
    handle.stop();
  });
});
