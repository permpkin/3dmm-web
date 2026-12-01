/// <reference types="@cloudflare/workers-types" />

// 3dmm-web worker — serves the SPA assets for both 3dmm.app and
// watch.3dmm.app, plus the cloud-share API on top:
//
//   POST /api/movies        upload movie bytes (.zip bundle) -> R2,
//                           returns { key } where key = 'MMYY-<random>'
//   GET  /<MMYY-id>?dl      the raw movie bytes — the SPA fetches its own
//                           share path to get the movie (no public /dl)
//   GET  /<MMYY-id>         the share link: fast-404s dead month prefixes,
//                           checks existence (DO-cached), then serves the
//                           SPA in theatre/embed mode
//   scheduled (daily cron)  delete R2 objects older than 30 days
//
// Retention is 30 days by design — links are for sharing, not hosting.

interface Env {
  ASSETS: Fetcher;
  MOVIES: R2Bucket;
  SHARE_CACHE: DurableObjectNamespace;
}

const MAX_BYTES = 25 * 1024 * 1024; // movies + bundled addons stay small — 25MB cap keeps abuse bounded
const RETENTION_MS = 30 * 24 * 60 * 60 * 1000;
const KEY_RE = /^(\d{4})-([a-z0-9]{4,16})$/; // MMYY-random
const SHARE_PATH_RE = /^\/(\d{4}-[a-z0-9]{4,16})\/?$/;

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET, POST, OPTIONS',
  'access-control-allow-headers': 'content-type, x-movie-name',
};

const json = (v: any, status = 200) =>
  new Response(JSON.stringify(v), { status, headers: { 'content-type': 'application/json', ...CORS } });

/** 'MMYY' for a date — the key prefix that encodes the upload month. */
const mmyy = (d = new Date()) =>
  `${String(d.getUTCMonth() + 1).padStart(2, '0')}${String(d.getUTCFullYear() % 100).padStart(2, '0')}`;

/** A link's MMYY is only plausibly alive for up to ~31 days after upload —
 *  a Jan-31 upload dies ~Mar 2, so its prefix can span three calendar
 *  months. Anything ≥3 months old or in the future is dead on arrival —
 *  reject before touching the DO or R2. */
const plausible = (mm: string) => {
  const now = new Date();
  const alive = [0, 1, 2].map((back) => mmyy(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - back, 1))));
  return alive.includes(mm);
};

/** POST /api/movies — validate + store the movie bytes under a fresh key. */
async function uploadMovie(request: Request, env: Env): Promise<Response> {
  const len = Number(request.headers.get('content-length') || 0);
  if (!len || len > MAX_BYTES) return json({ error: 'too_large' }, 413);
  const body = await request.arrayBuffer();
  if (body.byteLength < 64 || body.byteLength > MAX_BYTES) return json({ error: 'too_large' }, 413);
  const b = new Uint8Array(body, 0, Math.min(4, body.byteLength));
  const chunky = String.fromCharCode(...b) === 'CHN2' || String.fromCharCode(...b) === '2NHC';
  const zip = b[0] === 0x50 && b[1] === 0x4b; // PK — a .zip movie bundle
  if (!chunky && !zip) return json({ error: 'bad_file' }, 415);
  const id = Array.from(crypto.getRandomValues(new Uint8Array(6)))
    .map((v) => '0123456789abcdefghijklmnopqrstuvwxyz'[v % 36]).join('');
  const key = `${mmyy()}-${id}`;
  const name = (request.headers.get('x-movie-name') || '').slice(0, 200);
  await env.MOVIES.put(key, body, {
    customMetadata: { name },
    httpMetadata: { contentType: 'application/octet-stream' },
  });
  return json({ key });
}

/** GET /<key>?dl — the raw bytes for the SPA's own movie fetch. */
async function serveMovie(key: string, env: Env): Promise<Response> {
  if (!KEY_RE.test(key) || !plausible(key.slice(0, 4))) return new Response('gone', { status: 404, headers: CORS });
  const obj = await env.MOVIES.get(key);
  if (!obj) return new Response('gone', { status: 404, headers: CORS });
  return new Response(obj.body, {
    headers: { ...CORS, 'content-type': 'application/octet-stream', 'cache-control': 'public, max-age=300' },
  });
}

/** Existence check through the shared DO — caches R2 HEAD results ~60s so
 *  a hot link doesn't hammer the bucket. */
async function movieExists(key: string, env: Env): Promise<boolean> {
  const stub = env.SHARE_CACHE.get(env.SHARE_CACHE.idFromName('global'));
  const res = await stub.fetch(`https://share-cache/${key}`);
  const { exists } = await res.json<any>();
  return !!exists;
}

/** The dead-link page — shared movies only live 30 days. */
const gone = () => new Response(
  `<!doctype html><meta charset=utf-8><title>link expired — 3dmm web</title>
   <body style="background:#1a1a1e;color:#d8d8dc;font-family:sans-serif;text-align:center;padding-top:18vh">
   <h2>this link has expired</h2>
   <p>shared movies live for 30 days, then they're deleted automatically.<br>
   <a style="color:#7db4ff" href="https://3dmm.app">open 3dmm web</a></p>`,
  { status: 404, headers: { 'content-type': 'text/html', ...CORS } });

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const path = url.pathname;
    if (request.method === 'OPTIONS') return new Response(null, { headers: CORS });
    if (request.method === 'POST' && path === '/api/movies') return uploadMovie(request, env);
    const share = path.match(SHARE_PATH_RE);
    if (share && request.method === 'GET') {
      const key = share[1];
      if (!plausible(key.slice(0, 4))) return gone(); // dead month prefix — skip the DO/R2 lookup entirely
      if (url.searchParams.has('dl')) return serveMovie(key, env); // the app's own byte fetch — no DO needed
      if (!(await movieExists(key, env))) return gone();
      return env.ASSETS.fetch(request); // the SPA detects the /MMYY-id path and fetches <path>?dl
    }
    return env.ASSETS.fetch(request);
  },

  /** Daily cleanup — delete every upload past the 30-day retention window. */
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
