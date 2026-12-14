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
//                           cors and gets the movie bytes). Origin and
//                           Sec-Fetch-Mode are cheap filters, not access
//                           control — possession of the link grants access.
//   (retention)             R2 lifecycle rule 'expire-movies-7d' deletes objects after 7 days
//
// Retention is 7 days by design — links are for sharing, not hosting.
// Uploads are rate-limited per client IP (CF-Connecting-IP) through the
// RateLimiter DO: one upload in flight, five uploads/day, and at most one
// live file — a new upload replaces (deletes) the previous link.
// CORS reflects only the app origins — no ACAO is emitted for anyone else.

interface Env {
  ASSETS: Fetcher;
  MOVIES: R2Bucket;
  RATE_LIMIT: DurableObjectNamespace;
  UPLOAD_METRICS?: AnalyticsEngineDataset;
  TURNSTILE_SECRET?: string;
  DEV_LOCAL?: string;
}

/** Cloudflare Turnstile siteverify — fail closed. Only runs when the secret
 *  is configured; without it the check is off so dev/self-hosted workers and
 *  the pre-key rollout keep accepting uploads. */
const verifyTurnstile = async (env: Env, token: string | null, ip: string): Promise<boolean> => {
  if (!env.TURNSTILE_SECRET) return true; // enforcement armed by secret presence
  if (!token || token.length > 2048) return false;
  try {
    const res = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      signal: AbortSignal.timeout(10000),
      body: new URLSearchParams({ secret: env.TURNSTILE_SECRET, response: token, remoteip: ip }),
    });
    if (!res.ok) return false;
    const out = await res.json<any>();
    return out?.success === true && (!out.action || out.action === 'share');
  } catch { return false; } // network/parse failure — fail closed
};

/** Upload-outcome metric — one Analytics Engine datapoint per upload request
 *  (outcome blob + byte count) so abuse/429 spikes are visible and alertable
 *  in the Cloudflare dashboard. Never throws — metrics must not break uploads. */
const recordOutcome = (env: Env, outcome: string, bytes: number) => {
  try { env.UPLOAD_METRICS?.writeDataPoint({ blobs: [outcome], doubles: [bytes] }); } catch { /* non-fatal */ }
};

const MAX_BYTES = 5 * 1024 * 1024; // movies + bundled addons stay small — 5MB cap keeps abuse bounded
const SHARE_PATH_RE = /^\/(\d{4}-[a-z0-9]{4,16})\/?$/;

/** Only the app's own origins (+ localhost dev) get ACAO so browsers can
 *  read the API cross-origin. This is a cheap filter, not access control —
 *  non-browser clients can send any Origin. */
const APP_ORIGINS = ['https://3dmm.app', 'https://watch.3dmm.app'];
const appOrigin = (o: string | null) =>
  !!o && (APP_ORIGINS.includes(o) || /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(o));

const corsFor = (request?: Request, preflight = false) => {
  const o = request?.headers.get('origin');
  return {
    ...(appOrigin(o) ? {
      'access-control-allow-origin': o!,
      'access-control-allow-methods': 'GET, POST, OPTIONS',
      'access-control-allow-headers': 'content-type, x-movie-name, cf-turnstile-response',
      ...(preflight ? { 'access-control-max-age': '86400' } : {}),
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
 *  (7-day retention + a day of lifecycle lag) — an end-of-month upload's prefix
 *  spans at most two calendar months. Anything older or in the future is
 *  dead on arrival — reject before touching the DO or R2. */
const plausible = (mm: string) => {
  const now = new Date();
  const alive = [0, 1].map((back) => mmyy(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - back, 1))));
  return alive.includes(mm);
};

/** Explicit local-dev bypass — `wrangler dev --var DEV_LOCAL:1` sets the
 *  flag; the deployed worker has no such var, so a missing CF-Connecting-IP
 *  is just an unknown remote client, never a bypass. */
const isLocal = (env: Env) => env.DEV_LOCAL === '1';

/** Expand an IPv6 address to its eight hextets, including the embedded-
 *  IPv4 form. Invalid input returns null so rate limiting never throws. */
const ipv6Parts = (ip: string): number[] | null => {
  let s = ip.trim().toLowerCase();
  if (!s.includes(':')) return null;
  if (s.includes('.')) {
    const at = s.lastIndexOf(':');
    const v4 = s.slice(at + 1).split('.');
    if (at < 0 || v4.length !== 4 || v4.some((n) => !/^\d{1,3}$/.test(n) || Number(n) > 255)) return null;
    s = `${s.slice(0, at)}:${((+v4[0] << 8) + +v4[1]).toString(16)}:${((+v4[2] << 8) + +v4[3]).toString(16)}`;
  }
  if ((s.match(/::/g) || []).length > 1) return null;
  const compressed = s.includes('::');
  const [l, r] = s.split('::');
  const left = l ? l.split(':') : [], right = r ? r.split(':') : [];
  if (left.concat(right).some((part) => !/^[0-9a-f]{1,4}$/.test(part))) return null;
  const fill = 8 - left.length - right.length;
  if ((!compressed && left.length + right.length !== 8) || (compressed && fill < 1)) return null;
  const parts = [...left, ...Array(Math.max(fill, 0)).fill('0'), ...right].map((part) => parseInt(part, 16));
  return parts.length === 8 ? parts : null;
};

/** Rate-limit DO name — IPv4 stays exact; IPv6 clients are keyed by their
 *  first 64 bits because a single customer commonly rotates within a /64. */
export const rateLimitKey = (ip: string) => {
  const parts = ipv6Parts(ip);
  return parts ? `${parts[0].toString(16)}:${parts[1].toString(16)}:${parts[2].toString(16)}:${parts[3].toString(16)}::/64` : ip;
};

/** Synthetic cache key for the share-link existence memo — Cache API URLs
 *  never hit the network, they're just the lookup key. */
const existsCacheKey = (key: string) => `https://share-cache.3dmm.app/${key}`;

/** POST /upload — app-origins only, validate + store the movie bytes
 *  under a fresh key. Per-IP rate limiting runs through the RateLimiter
 *  DO: reserve() gates in-flight uploads and the 5/day counter, commit()
 *  records the key — and the previous live file gets deleted so each
 *  user keeps one link max. */
async function uploadMovie(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  const len = Number(request.headers.get('content-length') || 0);
  if (!len || len > MAX_BYTES) { recordOutcome(env, 'too_large', len); return json({ error: 'too_large' }, 413, request); }

  // verify the bot token BEFORE buffering the body — a failed check never
  // gets to stream 5MB through the worker
  const clientIp = request.headers.get('cf-connecting-ip') || '';
  if (!(await verifyTurnstile(env, request.headers.get('cf-turnstile-response'), clientIp))) {
    recordOutcome(env, 'bot', len);
    return json({ error: 'bot_check' }, 403, request);
  }

  const body = await request.arrayBuffer();
  if (body.byteLength < 64 || body.byteLength > MAX_BYTES) { recordOutcome(env, 'too_large', body.byteLength); return json({ error: 'too_large' }, 413, request); }
  const magic = String.fromCharCode(...new Uint8Array(body, 0, Math.min(4, body.byteLength)));
  const chunky = magic === 'CHN2' || magic === '2NHC';
  const zip = magic[0] === 'P' && magic[1] === 'K'; // PK — a .zip movie bundle
  if (!chunky && !zip) { recordOutcome(env, 'bad_file', body.byteLength); return json({ error: 'bad_file' }, 415, request); }

  // gate the upload through the uploader's own DO instance — DEV_LOCAL
  // dev skips the limits entirely
  const ip = request.headers.get('cf-connecting-ip') || 'unknown'; // missing-IP clients share one bucket — non-local, still bounded
  const limiter = isLocal(env) ? null : env.RATE_LIMIT.get(env.RATE_LIMIT.idFromName(rateLimitKey(ip)));
  const gate = limiter ? await (await limiter.fetch('https://rl/reserve', { method: 'POST' })).json<any>() : { ok: true };
  if (!gate.ok) {
    recordOutcome(env, gate.reason || 'limit', body.byteLength);
    // 'busy' means a slot is held (2min window); 'limit' resets at UTC midnight
    const retryAfter = gate.reason === 'busy' ? 120
      : Math.max(60, Math.ceil((Math.floor(Date.now() / 86400000) + 1) * 86400 - Date.now() / 1000));
    const res = json({ error: gate.reason }, 429, request);
    res.headers.set('retry-after', String(retryAfter));
    return res;
  }

  // rejection sampling — 256 % 36 = 4, so a bare %36 would over-pick '0'-'3'
  const ALPHABET = '0123456789abcdefghijklmnopqrstuvwxyz';
  const id = Array.from(crypto.getRandomValues(new Uint8Array(16)))
    .filter((v) => v < 252).slice(0, 8)
    .map((v) => ALPHABET[v % 36]).join('');
  const key = `${mmyy()}-${id}`;
  const name = (request.headers.get('x-movie-name') || '').slice(0, 200);
  try {
    await env.MOVIES.put(key, body, {
      customMetadata: { name },
      httpMetadata: { contentType: 'application/octet-stream' },
    });
  } catch (e) {
    recordOutcome(env, 'error', body.byteLength);
    if (limiter) ctx.waitUntil(limiter.fetch('https://rl/release', { method: 'POST' }).catch(() => {})); // un-hold the in-flight slot
    throw e;
  }
  if (limiter) ctx.waitUntil(limiter.fetch('https://rl/commit', { method: 'POST', body: JSON.stringify({ key }) }).catch(() => {}));
  if (gate.replace && gate.replace !== key) ctx.waitUntil(env.MOVIES.delete(gate.replace).catch(() => {})); // one live file per uploader
  recordOutcome(env, 'ok', body.byteLength);
  return json({ key, replaced: !!gate.replace }, 200, request);
}

/** The movie bytes — the caller applied Sec-Fetch-Mode/Origin as a cheap
 *  filter. The unguessable share key itself is the access capability. */
async function serveMovie(key: string, env: Env, request: Request): Promise<Response> {
  const obj = await env.MOVIES.get(key);
  if (!obj) return new Response('gone', { status: 404, headers: { ...corsFor(request), 'cache-control': 'no-store' } });
  // movie bytes are immutable for the link's lifetime — cache hard so the
  // same viewer doesn't re-fetch a multi-MB body on every play
  return new Response(obj.body, {
    headers: { ...corsFor(request), 'content-type': 'application/octet-stream', 'cache-control': 'public, max-age=86400, immutable', 'x-content-type-options': 'nosniff' },
  });
}

/** Existence check through the Cache API — memoizes R2 HEAD results ~60s so
 *  a hot link doesn't hammer the bucket (no billed DO hop). Falls back to a
 *  direct HEAD if the cache read/write fails — it's only a cache, never a
 *  reason to 500 a share link. */
async function movieExists(key: string, env: Env, ctx: ExecutionContext): Promise<boolean> {
  try {
    // workers-types' CacheStorage lacks .default — the runtime always has it
    const cache = (caches as unknown as { default: Cache }).default;
    const cacheKey = existsCacheKey(key);
    const hit = await cache.match(cacheKey);
    if (hit && hit.ok) {
      const { exists, t } = await hit.json<any>();
      if (typeof t === 'number' && Date.now() - t < 60000) return !!exists;
    }
    const exists = !!(await env.MOVIES.head(key));
    ctx.waitUntil(cache.put(cacheKey, json({ exists, t: Date.now() })).catch(() => {}));
    return exists;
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
  { status: 404, headers: { 'content-type': 'text/html', 'vary': 'origin', 'cache-control': 'no-store' } });

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    const path = url.pathname;
    const onApiHost = url.hostname === 'api.3dmm.app';
    const apiHost = onApiHost || isLocal(env); // the API lives on its own subdomain — dev (miniflare normalizes every host to 3dmm.app) is exempt via DEV_LOCAL
    if (request.method === 'OPTIONS') return new Response(null, { headers: corsFor(request, true) });
    if (request.method === 'POST' && path === '/upload' && apiHost) {
      // the API answers only to the app's own origins — browsers send
      // Origin on every POST fetch; explicit DEV_LOCAL dev is exempt
      if (!isLocal(env) && !appOrigin(request.headers.get('origin'))) return json({ error: 'forbidden' }, 403, request);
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
      // curl/script sends nothing or can forge either value. Treat these as
      // a cheap filter against casual embedding — the link grants access.
      const appFetch = request.headers.get('sec-fetch-mode') === 'cors' && (!origin || appOrigin(origin));
      if (appFetch) return serveMovie(key, env, request);
      if (!(await movieExists(key, env, ctx))) return gone();
      return env.ASSETS.fetch(request); // the SPA detects the /MMYY-id path and fetches it for the movie
    }
    return env.ASSETS.fetch(request);
  },
};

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
    // serialize the whole read-modify-write — concurrent /reserve calls could
    // otherwise interleave their storage.get/put and both take the in-flight
    // slot (or lose a counted commit)
    return this.state.blockConcurrencyWhile(() => this.handle(request));
  }

  private async handle(request: Request): Promise<Response> {
    const path = new URL(request.url).pathname;
    const { key } = path === '/commit' ? await request.json<any>().catch(() => ({})) : { key: null }; // inside the concurrency block — no await can interleave with another request
    const now = Date.now(), today = Math.floor(now / 86400000);
    const rec: any = (await this.state.storage.get('rec')) || { day: today, count: 0, key: null, inFlight: 0 };
    if (rec.day !== today) { rec.day = today; rec.count = 0; } // day rollover resets only the counter — keep the live-file key so the next upload still replaces it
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
