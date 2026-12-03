// Boot asset fetch retry — including failures that surface while streaming
// the response body, which are the mobile Safari/Chrome "Load failed" cases.
import { describe, it, expect, vi, afterEach } from 'vitest';
import { fetchBytesWithRetry } from '../src/engine/library.ts';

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

  it('throws after the second persistent failure', async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn().mockRejectedValue(new TypeError('Load failed'));
    vi.stubGlobal('fetch', fetchMock);
    const attempt = fetchBytesWithRetry('https://example.test/asset');
    const assertion = expect(attempt).rejects.toThrow('Load failed');
    await vi.runAllTimersAsync();
    await assertion;
    expect(fetchMock).toHaveBeenCalledTimes(2);
    vi.useRealTimers();
  });
});
