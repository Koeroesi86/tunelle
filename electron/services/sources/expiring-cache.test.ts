import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createCachedLoad, createExpiringCache } from './expiring-cache';

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(0);
});
afterEach(() => void vi.useRealTimers());

describe('an expiring cache', () => {
  const cache = () => createExpiringCache<number>({ expiresAfter: 1000, limit: 2 });

  it('gives a value while it is fresh, and still the last one after that', () => {
    const values = cache();
    values.set('a', 1);
    vi.setSystemTime(999);
    expect(values.get('a')).toBe(1);

    vi.setSystemTime(1000);

    expect(values.get('a')).toBeUndefined();
    expect(values.last('a')).toBe(1);
  });

  it('removes the value that was used the longest ago past the limit', () => {
    const values = cache();
    values.set('a', 1);
    values.set('b', 2);
    values.get('a');

    values.set('c', 3);

    expect(['a', 'b', 'c'].map(values.last)).toEqual([1, undefined, 3]);
  });

  it('forgets a key only while it has the value that is named', () => {
    const values = cache();
    values.set('a', 1);
    values.forget('a', 2);
    expect(values.get('a')).toBe(1);

    values.forget('a', 1);

    expect(values.get('a')).toBeUndefined();
  });
});

describe('a cached load', () => {
  it('loads a key once for the requests of the same time and those within the expiry, and again after it', async () => {
    const load = vi.fn(async (key: string) => key.toUpperCase());
    const cached = createCachedLoad({ expiresAfter: 1000, limit: 2 }, load);

    expect(await Promise.all([cached('a'), cached('a')])).toEqual(['A', 'A']);
    vi.setSystemTime(999);
    await cached('a');
    expect(load).toHaveBeenCalledTimes(1);

    vi.setSystemTime(1000);
    await cached('a');
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('shares a failure with those who wait, and does not keep it', async () => {
    const load = vi.fn<(key: string) => Promise<string>>().mockRejectedValueOnce(new Error('offline')).mockResolvedValue('A');
    const cached = createCachedLoad({ expiresAfter: 1000, limit: 2 }, load);

    const both = await Promise.allSettled([cached('a'), cached('a')]);

    expect(both.map(({ status }) => status)).toEqual(['rejected', 'rejected']);
    await expect(cached('a')).resolves.toBe('A');
    expect(load).toHaveBeenCalledTimes(2);
  });
});
