/// <reference types="@cloudflare/workers-types" />

// 3dmm-web worker — serves the SPA assets for both 3dmm.app and
// watch.3dmm.app, plus the cloud-share API on top:
//
//   POST /upload            upload movie bytes (.zip bundle) -> R2 — the
//                           API lives on api.3dmm.app, so there's no
//                           /api/ prefix anywhere
//                           returns { key } where key = 'MMYY-<random>'
//   GET  /<MMYY-id>         the share link. A browser navigation gets the
//                           SPA (the app then fetches the same path via
//                           fetch(), which arrives with Sec-Fetch-Mode:
//                           cors and gets the movie bytes). There is no
//                           way to pull the raw file from a URL — only
//                           the app itself can fetch bytes, and only
//                           from the app origins.
//   scheduled (daily cron)  delete R2 objects older than 7 days
//
// Retention is 7 days by design — links are for sharing, not hosting.
// Uploads are rate-limited per client IP (CF-Connecting-IP) through the
// RateLimiter DO: one upload in flight, five uploads/day, and at most one
// live file — a new upload replaces (deletes) the previous link.
// CORS reflects only the app origins — no ACAO is emitted for anyone else.

interface Env {
  ASSETS: Fetcher;
  MOVIES: R2Bucket;
  SHARE_CACHE: DurableObjectNamespace;
  RATE_LIMIT: DurableObjectNamespace;
}

const MAX_BYTES = 5 * 1024 * 1024; // movies + bundled addons stay small — 5MB cap keeps abuse bounded
const RETENTION_MS = 7 * 24 * 60 * 60 * 1000;
const KEY_RE = /^(\d{4})-([a-z0-9]{4,16})$/; // MMYY-random
const SHARE_PATH_RE = /^\/(\d{4}-[a-z0-9]{4,16})\/?$/;

/** Only the app's own origins (+ localhost dev) may read the API cross-
 *  origin — anything else gets no ACAO so browsers refuse the response. */
const APP_ORIGINS = ['https://3dmm.app', 'https://watch.3dmm.app'];
const appOrigin = (o: string | null) =>
  !!o && (APP_ORIGINS.includes(o) || /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(o));

const corsFor = (request?: Request) => {
  const o = request?.headers.get('origin');
  return {
    ...(appOrigin(o) ? {
      'access-control-allow-origin': o!,
      'access-control-allow-methods': 'GET, POST, OPTIONS',
      'access-control-allow-headers': 'content-type, x-movie-name',
    } : {}),
    'vary': 'origin',
  };
};

const json = (v: any, status = 200, request?: Request) =>
  new Response(JSON.stringify(v), { status, headers: { 'content-type': 'application/json', ...corsFor(request) } });

/** 'MMYY' for a date — the key prefix that encodes the upload month. */
const mmyy = (d = new Date()) =>
  `${String(d.getUTCMonth() + 1).padStart(2, '0')}${String(d.getUTCFullYear() % 100).padStart(2, '0')}`;

/** A link's MMYY is only plausibly alive for up to ~8 days after upload
 *  (7-day retention + a day of cron lag) — an end-of-month upload's prefix
 *  spans at most two calendar months. Anything older or in the future is
 *  dead on arrival — reject before touching the DO or R2. */
const plausible = (mm: string) => {
  const now = new Date();
  const alive = [0, 1].map((back) => mmyy(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - back, 1))));
  return alive.includes(mm);
};

/** Loopback or missing client IP = local dev (wrangler dev / vite proxy) —
 *  real traffic through the custom domains always carries a public
 *  CF-Connecting-IP. */
const isLocal = (request: Request) => {
  const ip = request.headers.get('cf-connecting-ip') || '';
  return !ip || ip === '::1' || ip.startsWith('127.');
};

/** POST /upload — app-origins only, validate + store the movie bytes
 *  under a fresh key. Per-IP rate limiting runs through the RateLimiter
 *  DO: reserve() gates in-flight uploads and the 5/day counter, commit()
 *  records the key — and the previous live file gets deleted so each
 *  user keeps one link max. */
async function uploadMovie(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  const len = Number(request.headers.get('content-length') || 0);
  if (!len || len > MAX_BYTES) return json({ error: 'too_large' }, 413, request);
  const body = await request.arrayBuffer();
  if (body.byteLength < 64 || body.byteLength > MAX_BYTES) return json({ error: 'too_large' }, 413, request);
  const b = new Uint8Array(body, 0, Math.min(4, body.byteLength));
  const chunky = String.fromCharCode(...b) === 'CHN2' || String.fromCharCode(...b) === '2NHC';
  const zip = b[0] === 0x50 && b[1] === 0x4b; // PK — a .zip movie bundle
  if (!chunky && !zip) return json({ error: 'bad_file' }, 415, request);

  // gate the upload through the uploader's own DO instance — local dev
  // skips the limits entirely; spoof cf-connecting-ip to test them
  const limiter = isLocal(request) ? null : env.RATE_LIMIT.get(env.RATE_LIMIT.idFromName(request.headers.get('cf-connecting-ip')!));
  const gate = limiter ? await (await limiter.fetch('https://rl/reserve', { method: 'POST' })).json<any>() : { ok: true };
  if (!gate.ok) return json({ error: gate.reason }, 429, request);

  const id = Array.from(crypto.getRandomValues(new Uint8Array(8)))
    .map((v) => '0123456789abcdefghijklmnopqrstuvwxyz'[v % 36]).join('');
  const key = `${mmyy()}-${id}`;
  const name = (request.headers.get('x-movie-name') || '').slice(0, 200);
  try {
    await env.MOVIES.put(key, body, {
      customMetadata: { name },
      httpMetadata: { contentType: 'application/octet-stream' },
    });
  } catch (e) {
    if (limiter) ctx.waitUntil(limiter.fetch('https://rl/release', { method: 'POST' }).catch(() => {})); // un-hold the in-flight slot
    throw e;
  }
  if (limiter) ctx.waitUntil(limiter.fetch('https://rl/commit', { method: 'POST', body: JSON.stringify({ key }) }).catch(() => {}));
  if (gate.replace && gate.replace !== key) ctx.waitUntil(env.MOVIES.delete(gate.replace).catch(() => {})); // one live file per uploader
  return json({ key, replaced: !!gate.replace }, 200, request);
}

/** The movie bytes — only reachable by the app's own fetch() (the caller
 *  already gated on Sec-Fetch-Mode: cors + an app Origin). */
async function serveMovie(key: string, env: Env, request: Request): Promise<Response> {
  const obj = await env.MOVIES.get(key);
  if (!obj) return new Response('gone', { status: 404, headers: corsFor(request) });
  return new Response(obj.body, {
    headers: { ...corsFor(request), 'content-type': 'application/octet-stream', 'cache-control': 'public, max-age=300', 'x-content-type-options': 'nosniff' },
  });
}

/** Existence check through the shared DO — caches R2 HEAD results ~60s so
 *  a hot link doesn't hammer the bucket. Falls back to a direct HEAD if the
 *  DO is unavailable (e.g. free-tier daily limits exhausted) — it's only a
 *  cache, never a reason to 500 a share link. */
async function movieExists(key: string, env: Env): Promise<boolean> {
  try {
    const stub = env.SHARE_CACHE.get(env.SHARE_CACHE.idFromName('global'));
    const res = await stub.fetch(`https://share-cache/${key}`);
    const { exists } = await res.json<any>();
    return !!exists;
  } catch {
    return !!(await env.MOVIES.head(key));
  }
}

/** The dead-link page — shared movies only live 7 days. */
const gone = () => new Response(
  `<!doctype html><meta charset=utf-8><title>link expired — 3dmm web</title>
   <body style="background:#1a1a1e;color:#d8d8dc;font-family:sans-serif;text-align:center;padding-top:18vh">
   <h2>this link has expired</h2>
   <p>shared movies live for 7 days, then they're deleted automatically.<br>
   <a style="color:#7db4ff" href="https://3dmm.app">open 3dmm web</a></p>`,
  { status: 404, headers: { 'content-type': 'text/html', 'vary': 'origin' } });

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    const path = url.pathname;
    const onApiHost = url.hostname === 'api.3dmm.app';
    const apiHost = onApiHost || isLocal(request); // the API lives on its own subdomain — dev (miniflare normalizes every host to 3dmm.app) is exempt via the loopback check
    if (request.method === 'OPTIONS') return new Response(null, { headers: corsFor(request) });
    if (request.method === 'POST' && path === '/upload' && apiHost) {
      // the API answers only to the app's own origins — browsers send
      // Origin on every POST fetch; local dev (no/loopback IP) is exempt
      if (!isLocal(request) && !appOrigin(request.headers.get('origin'))) return json({ error: 'forbidden' }, 403, request);
      return uploadMovie(request, env, ctx);
    }
    if (request.method === 'GET' && path === '/health') return json({ ok: true, app: '3dmm-share' }, 200, request); // health stays ungated — the dev probe hits it on localhost
    if (onApiHost) return new Response('not found', { status: 404 }); // api.3dmm.app serves the API only — no SPA, no share paths
    const share = path.match(SHARE_PATH_RE);
    if (share && request.method === 'GET') {
      const key = share[1];
      if (!plausible(key.slice(0, 4))) return gone(); // dead month prefix — skip the DO/R2 lookup entirely
      const origin = request.headers.get('origin');
      // fetch() sends Sec-Fetch-Mode: cors; navigations send 'navigate',
      // curl/script sends nothing. Bytes only ever leave through an app
      // fetch — the URL itself always serves the app, never a download.
      const appFetch = request.headers.get('sec-fetch-mode') === 'cors' && (!origin || appOrigin(origin));
      if (appFetch) return serveMovie(key, env, request);
      if (!(await movieExists(key, env))) return gone();
      return env.ASSETS.fetch(request); // the SPA detects the /MMYY-id path and fetches it for the movie
    }
    return env.ASSETS.fetch(request);
  },

  /** Daily cleanup — delete every upload past the 7-day retention window. */
  async scheduled(_event: ScheduledEvent, env: Env): Promise<void> {
    const cutoff = Date.now() - RETENTION_MS;
    let cursor: string | undefined;
    do {
      const list = await env.MOVIES.list({ limit: 1000, cursor });
      const dead = list.objects.filter((o) => o.uploaded.getTime() < cutoff).map((o) => o.key);
      if (dead.length) await env.MOVIES.delete(dead);
      cursor = list.truncated ? list.cursor : undefined;
    } while (cursor);
  },
};

/** ShareCache — a single DO memoizing movie existence so share-link hits
 *  don't re-HEAD the bucket on every request. Entries live ~60s. */
export class ShareCache {
  state: DurableObjectState;
  env: Env;
  cache = new Map<string, { exists: boolean; t: number }>();
  constructor(state: DurableObjectState, env: Env) { this.state = state; this.env = env; }

  async fetch(request: Request): Promise<Response> {
    const key = new URL(request.url).pathname.slice(1);
    const hit = this.cache.get(key);
    if (hit && Date.now() - hit.t < 60000) return json(hit);
    const head = await this.env.MOVIES.head(key);
    const rec = { exists: !!head, t: Date.now() };
    this.cache.set(key, rec);
    if (this.cache.size > 10000) this.cache.clear(); // bound memory — re-checks are cheap
    return json(rec);
  }
}

/** RateLimiter — one DO instance per uploader IP. Its storage record
 *  {day, count, key, inFlight} serializes three rules atomically: a single
 *  upload in flight (inFlight timestamps out after 2min so a crashed
 *  request can't wedge the slot), five commits per UTC day, and one live
 *  file — reserve() hands back the previous key so the worker can delete it. */
export class RateLimiter {
  state: DurableObjectState;
  env: Env;
  constructor(state: DurableObjectState, env: Env) { this.state = state; this.env = env; }

  async fetch(request: Request): Promise<Response> {
    const path = new URL(request.url).pathname;
    const { key } = path === '/commit' ? await request.json<any>().catch(() => ({})) : { key: null }; // parse before touching storage — non-storage awaits can interleave with other requests
    const now = Date.now(), today = Math.floor(now / 86400000);
    const rec: any = (await this.state.storage.get('rec')) || { day: today, count: 0, key: null, inFlight: 0 };
    if (rec.day !== today) { rec.day = today; rec.count = 0; rec.key = null; } // day rollover resets the counter AND the live-file slot — yesterday's key is dead anyway
    let out: any = { ok: true };
    if (path === '/reserve') {
      if (now - (rec.inFlight || 0) < 120000) out = { ok: false, reason: 'busy' };
      else if (rec.count >= 5) out = { ok: false, reason: 'limit' };
      else { rec.inFlight = now; out = { ok: true, replace: rec.key }; }
    } else if (path === '/commit') {
      rec.inFlight = 0; rec.count += 1;
      if (key) rec.key = key;
    } else if (path === '/release') {
      rec.inFlight = 0;
    } else return new Response('nope', { status: 404 });
    await this.state.storage.put('rec', rec);
    return json(out);
  }
}
