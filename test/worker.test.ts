// Share-worker request flow — rate-limit ownership, rollover replacement,
// missing-IP handling, and host routing.
import { describe, it, expect, vi, afterEach } from 'vitest';
import worker, { RateLimiter, rateLimitKey, shareCacheShard } from '../worker/index.ts';

const movieBody = () => {
  const b = new Uint8Array(100);
  b.set([0x43, 0x48, 0x4e, 0x32]); // CHN2
  return b;
};

const uploadRequest = ({ ip = '203.0.113.10', origin = 'https://3dmm.app' } = {}) =>
  new Request('https://api.3dmm.app/upload', {
    method: 'POST',
    body: movieBody(),
    headers: {
      'content-length': '100',
      ...(ip ? { 'cf-connecting-ip': ip } : {}),
      ...(origin ? { origin } : {}),
    },
  });

const makeHarness = () => {
  const storage = new Map();
  const limiter = new RateLimiter({
    storage: {
      get: async (k) => storage.get(k),
      put: async (k, v) => { storage.set(k, v); },
    },
  } as any, {} as any);
  const deleted: string[] = [];
  const objects = new Map<string, Uint8Array>();
  const names: string[] = [];
  const shareNames: string[] = [];
  const env: any = {
    ASSETS: { fetch: async () => new Response('<!doctype html>spa', { headers: { 'content-type': 'text/html' } }) },
    MOVIES: {
      put: async (key, body) => { objects.set(key, new Uint8Array(body)); },
      delete: async (key) => { deleted.push(key); objects.delete(key); },
      head: async (key) => objects.has(key) ? { key } : null,
      get: async () => null,
      list: async () => ({ objects: [], truncated: false }),
    },
    RATE_LIMIT: {
      idFromName: (name) => { names.push(name); return name; },
      get: () => ({ fetch: (input, init) => limiter.fetch(new Request(input, init)) }),
    },
    SHARE_CACHE: {
      idFromName: (name) => { shareNames.push(name); return name; },
      get: () => ({
        fetch: async (input) => {
          const key = new URL(String(input)).pathname.slice(1);
          return new Response(JSON.stringify({ exists: objects.has(key) }), { headers: { 'content-type': 'application/json' } });
        },
      }),
    },
  };
  const pending: Promise<any>[] = [];
  const ctx: any = { waitUntil: (p) => pending.push(Promise.resolve(p)) };
  const flush = async () => { await Promise.all(pending.splice(0)); };
  return { env, ctx, flush, deleted, objects, names, shareNames };
};

afterEach(() => { vi.useRealTimers(); });


describe('rate-limit keys', () => {
  it('maps IPv6 addresses in the same /64 to the same DO name', () => {
    expect(rateLimitKey('2001:db8:1:2::1')).toBe('2001:db8:1:2::/64');
    expect(rateLimitKey('2001:0db8:0001:0002:aaaa:bbbb:cccc:dddd')).toBe('2001:db8:1:2::/64');
  });

  it('keeps distinct IPv4 addresses as distinct DO names', () => {
    expect(rateLimitKey('203.0.113.10')).toBe('203.0.113.10');
    expect(rateLimitKey('203.0.113.11')).toBe('203.0.113.11');
  });

  it('uses the normalized IPv6 key during upload', async () => {
    const h = makeHarness();
    const res = await worker.fetch(uploadRequest({ ip: '2001:db8:1:2::99' }), h.env, h.ctx);
    await h.flush();
    expect(res.status).toBe(200);
    expect(h.names).toEqual(['2001:db8:1:2::/64']);
  });
});

describe('share worker uploads', () => {
  it('replaces the prior live key across a UTC day rollover', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T12:00:00Z'));
    const h = makeHarness();
    const first = await worker.fetch(uploadRequest(), h.env, h.ctx);
    await h.flush();
    expect(first.status).toBe(200);
    const firstKey = ((await first.json()) as any).key;

    vi.setSystemTime(new Date('2026-01-02T00:00:01Z'));
    const second = await worker.fetch(uploadRequest(), h.env, h.ctx);
    await h.flush();
    expect(second.status).toBe(200);
    expect(((await second.json()) as any).key).not.toBe(firstKey);
    expect(h.deleted).toContain(firstKey);
  });

  it('origin-checks an upload with no client IP instead of treating it as local', async () => {
    const h = makeHarness();
    const res = await worker.fetch(uploadRequest({ ip: null, origin: null }), h.env, h.ctx);
    expect(res.status).toBe(403);
    expect(h.names).toEqual([]);
  });

  it('rate-limits an origin-valid upload with no client IP under the unknown bucket', async () => {
    const h = makeHarness();
    const res = await worker.fetch(uploadRequest({ ip: null }), h.env, h.ctx);
    await h.flush();
    expect(res.status).toBe(200);
    expect(h.names).toContain('unknown');
  });

  it('keeps the explicit DEV_LOCAL bypass local-only', async () => {
    const h = makeHarness();
    h.env.DEV_LOCAL = '1';
    const res = await worker.fetch(uploadRequest({ ip: null, origin: null }), h.env, h.ctx);
    await h.flush();
    expect(res.status).toBe(200);
    expect(h.names).toEqual([]);
  });
});

describe('share worker routing', () => {
  it('returns the API host 404 for a navigation to a non-API path', async () => {
    const h = makeHarness();
    const res = await worker.fetch(new Request('https://api.3dmm.app/.env', {
      headers: { 'sec-fetch-mode': 'navigate', accept: 'text/html' },
    }), h.env, h.ctx);
    expect(res.status).toBe(404);
    expect(await res.text()).toBe('not found');
  });

  it('shows the expired-link page for a missing share on navigation', async () => {
    const h = makeHarness();
    const now = new Date();
    const prefix = `${String(now.getUTCMonth() + 1).padStart(2, '0')}${String(now.getUTCFullYear() % 100).padStart(2, '0')}`;
    const res = await worker.fetch(new Request(`https://watch.3dmm.app/${prefix}-abcd`, {
      headers: { 'sec-fetch-mode': 'navigate', accept: 'text/html' },
    }), h.env, h.ctx);
    expect(res.status).toBe(404);
    expect(await res.text()).toContain('this link has expired');
    expect(h.shareNames).toEqual([shareCacheShard(`${prefix}-abcd`)]);
    expect(h.shareNames[0]).not.toBe('global');
  });

  it('serves an existing share navigation through a sharded cache lookup', async () => {
    const h = makeHarness();
    const now = new Date();
    const prefix = `${String(now.getUTCMonth() + 1).padStart(2, '0')}${String(now.getUTCFullYear() % 100).padStart(2, '0')}`;
    const key = `${prefix}-abcd`;
    h.objects.set(key, movieBody());
    const res = await worker.fetch(new Request(`https://watch.3dmm.app/${key}`, {
      headers: { 'sec-fetch-mode': 'navigate', accept: 'text/html' },
    }), h.env, h.ctx);
    expect(res.status).toBe(200);
    expect(await res.text()).toContain('spa');
    expect(h.shareNames).toEqual([shareCacheShard(key)]);
    expect(h.shareNames[0]).toMatch(/^shard-(?:[0-9]|1[0-5])$/);
  });
});
