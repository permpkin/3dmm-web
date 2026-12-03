// Boot asset fetch retry — including failures that surface while streaming
// the response body, which are the mobile Safari/Chrome "Load failed" cases.
import { describe, it, expect, vi, afterEach } from 'vitest';
import { fetchBytesWithRetry, runLoadQueue } from '../src/engine/library.ts';

afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

describe('fetchBytesWithRetry', () => {
  it('recovers when the first network request fails', async () => {
    const fetchMock = vi.fn()
      .mockRejectedValueOnce(new TypeError('Load failed'))
      .mockResolvedValueOnce(new Response(new Uint8Array([1, 2, 3])));
    vi.stubGlobal('fetch', fetchMock);
    expect([...await fetchBytesWithRetry('https://example.test/asset')]).toEqual([1, 2, 3]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('retries a failure raised while reading the body', async () => {
    const broken = {
      ok: true,
      headers: new Headers(),
      body: { getReader: () => ({ read: async () => { throw new TypeError('network error'); } }) },
    };
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(broken)
      .mockResolvedValueOnce(new Response(new Uint8Array([4, 5])));
    vi.stubGlobal('fetch', fetchMock);
    expect([...await fetchBytesWithRetry('https://example.test/asset')]).toEqual([4, 5]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('throws after three persistent retries', async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn().mockRejectedValue(new TypeError('Load failed'));
    vi.stubGlobal('fetch', fetchMock);
    const attempt = fetchBytesWithRetry('https://example.test/asset');
    const assertion = expect(attempt).rejects.toThrow('Load failed');
    await vi.runAllTimersAsync();
    await assertion;
    expect(fetchMock).toHaveBeenCalledTimes(4); // initial attempt + 3 retries
    vi.useRealTimers();
  });
});

describe('runLoadQueue', () => {
  it('moves a failed item to the end of the queue behind the other items', async () => {
    const order: string[] = [];
    let failedOnce = false;
    const settled = await runLoadQueue(['a', 'b', 'c'], 1, async (key) => {
      order.push(key);
      if (key === 'a' && !failedOnce) { failedOnce = true; throw new TypeError('Load failed'); }
      return key;
    });
    expect(order).toEqual(['a', 'b', 'c', 'a']);
    expect([...settled.values()].every((item) => item.ok)).toBe(true);
  });

  it('settles an item as failed after three retries', async () => {
    let calls = 0;
    const settled = await runLoadQueue(['x'], 1, async () => { calls++; throw new TypeError('Load failed'); });
    expect(calls).toBe(4); // initial attempt + 3 retries
    expect(settled.get('x')?.ok).toBe(false);
    expect(settled.get('x')?.error).toBeInstanceOf(TypeError);
  });

  it('reports every settled item exactly once for progress', async () => {
    const settledKeys: string[] = [];
    await runLoadQueue(['ok', 'flaky'], 2, async (key) => {
      if (key === 'flaky') throw new TypeError('Load failed');
    }, (key) => settledKeys.push(key));
    expect(settledKeys.sort()).toEqual(['flaky', 'ok']);
  });
});
