import { describe, it, expect, vi, afterEach } from 'vitest';

/** Minimal DOM + turnstile global — records render params and teardown order. */
const setup = (behave: (opts: any) => void) => {
  const hosts: any[] = [];
  const order: string[] = [];
  const turnstile = {
    render: vi.fn((_host, opts) => { behave(opts); return 'w1'; }),
    remove: vi.fn((id) => { order.push(`remove:${id}`); }),
  };
  vi.stubGlobal('window', { turnstile });
  vi.stubGlobal('document', {
    createElement: () => { const h = { style: {} as any, remove: vi.fn(() => order.push('host')) }; hosts.push(h); return h; },
    body: { appendChild: vi.fn() },
  });
  return { turnstile, hosts, order };
};

const load = async () => { vi.resetModules(); return import('../src/app/turnstile.ts'); };

describe('turnstileToken', () => {
  afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.useRealTimers(); });

  it('is a no-op without a sitekey', async () => {
    vi.stubEnv('VITE_TURNSTILE_SITE_KEY', '');
    const { turnstileToken } = await load();
    expect(await turnstileToken('share')).toBeNull();
  });

  it('renders a managed widget (no invisible size) and removes it by id before its host', async () => {
    vi.stubEnv('VITE_TURNSTILE_SITE_KEY', 'site');
    vi.useFakeTimers();
    const t = setup((opts) => queueMicrotask(() => opts.callback('tok')));
    const { turnstileToken } = await load();
    expect(await turnstileToken('share')).toBe('tok');
    const opts = t.turnstile.render.mock.calls[0][1];
    expect(opts.size).toBeUndefined();
    expect(opts.appearance).toBe('interaction-only');
    expect(opts.action).toBe('share');
    vi.runAllTimers();
    expect(t.order).toEqual(['remove:w1', 'host']);
  });

  it('settles and tears down once when several callbacks fire', async () => {
    vi.stubEnv('VITE_TURNSTILE_SITE_KEY', 'site');
    vi.useFakeTimers();
    const t = setup((opts) => queueMicrotask(() => { opts['error-callback'](); opts['expired-callback'](); opts.callback('late'); }));
    const { turnstileToken } = await load();
    await expect(turnstileToken('share')).rejects.toThrow('turnstile verification failed');
    vi.runAllTimers();
    expect(t.order).toEqual(['remove:w1', 'host']);
  });

  it('rejects and drops the host without a remove() when render throws', async () => {
    vi.stubEnv('VITE_TURNSTILE_SITE_KEY', 'site');
    const t = setup(() => { throw new Error('bad param'); });
    const { turnstileToken } = await load();
    await expect(turnstileToken('share')).rejects.toThrow('bad param');
    expect(t.turnstile.remove).not.toHaveBeenCalled();
    expect(t.order).toEqual(['host']);
  });
});
