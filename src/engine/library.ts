// Resolves tags against the movie file and the .3CN content files —
// the single lookup point every template/background/material/sound read goes through.
import { ChunkyFile } from '../format/chunky.ts';
import { parseTemplate, parseMtrl, parseBkgd, parseCamera, parseTdf, parseMsnd } from '../format/content.ts';

/** Content files loaded at boot — actor/prop templates, backgrounds, materials,
 *  3D-text fonts, and sounds. */
export const CONTENT_FILES = ['TMPLS.3CN', 'BKGDS.3CN', 'MTRLS.3CN', 'TDFS.3CN', 'SNDS.3CN'];


/** Boot items may be retried this many times after their first failure —
 *  requeued behind the items that still have a chance to load. */
export const BOOT_MAX_RETRIES = 3;

/** Fetch a binary body with retries — network failures often surface while
 *  the body streams, so the retry wraps the whole read, not just fetch(). */
export const fetchBytesWithRetry = async (url, onProgress?, attempts = BOOT_MAX_RETRIES + 1) => {
  let err;
  for (let i = 0; i < attempts; i++) {
    try {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`${res.status}`);
      const rd = res.body?.getReader?.();
      if (!rd) return new Uint8Array(await res.arrayBuffer());
      const len = +res.headers.get('content-length') || 0;
      const parts = [];
      let got = 0;
      for (;;) {
        const { done, value } = await rd.read();
        if (done) break;
        parts.push(value); got += value.length;
        onProgress?.(got, len);
      }
      const buf = new Uint8Array(got);
      for (let o = 0, p = 0; p < parts.length; o += parts[p].length, p++) buf.set(parts[p], o);
      return buf;
    } catch (e) { err = e; }
    if (i + 1 < attempts) await new Promise((r) => setTimeout(r, 600)); // short backoff — boot is interactive
  }
  throw err;
};

/** Boot load queue — workers pull `{key}` units and run `load(key)`. A failed
 *  unit goes to the END of the queue (the mobile-Safari "TypeError: Load
 *  failed" case is often one bad connection, so the rest of the boot payload
 *  should load first); after BOOT_MAX_RETRIES retries it settles as failed.
 *  Returns a Map key -> {ok, result?, error?}; never rejects — the caller
 *  decides which failures are fatal. `onSettled(key, settledCount, total)`
 *  reports units that will not run again (success OR exhausted). */
export const runLoadQueue = async (keys, concurrency, load, onSettled?) => {
  const queue = keys.map((key) => ({ key, failures: 0 }));
  const settled = new Map();
  let settledCount = 0;
  await Promise.all(Array.from({ length: Math.max(1, Math.min(concurrency, queue.length || 1)) }, async () => {
    for (;;) {
      const item = queue.shift();
      if (!item) return;
      try {
        settled.set(item.key, { ok: true, result: await load(item.key) });
      } catch (error) {
        item.failures++;
        if (item.failures <= BOOT_MAX_RETRIES) {
          queue.push(item); // retry after everything still queued
          await new Promise((r) => setTimeout(r, 300)); // no hot-spin when the network is down
          continue;
        }
        settled.set(item.key, { ok: false, error });
      }
      onSettled?.(item.key, ++settledCount, keys.length);
    }
  }));
  return settled;
};

/** Content library — owns the parsed .3CN files and per-chunk parse caches.
 *  `template(tag)`, `bkgd(tag)`, `mtrl(tag)`, `tdf(tag)`, `msnd(tag)` resolve a
 *  {ctg, cno, sid} tag to its parsed chunk; `setMovie` swaps in the open movie
 *  file so its embedded chunks take priority for sid 0 tags. */
export class Library {
  [k: string]: any; // transient fields — real declarations can replace incrementally
  constructor(contentFiles) {
    this.content = contentFiles;
    this.movieFile = null;
    this._tmpl = new Map();
    this._bkgd = new Map();
    this._cam = new Map();
    this._tdf = new Map();
    this._msnd = new Map();
    this._rtmpl = new Map(); // runtime-built templates (e.g. 3D text) not present in any file
    this._parseWarn = new Set(); // corrupt-chunk warnings already emitted (once each)
  }

  /** Fetch and parse all CONTENT_FILES via `resolve(name) -> url`, reporting
   *  streamed byte progress as `onProgress(name, loaded, total)`. */
  static async load(resolve, onProgress?) {
    // sequential queue — one fetch (and one progress caption) at a time; a
    // file whose fetch fails requeues behind the rest instead of failing boot
    const settled = await runLoadQueue(CONTENT_FILES, 1,
      (n) => fetchBytesWithRetry(resolve(n), onProgress ? (got, tot) => onProgress(n, got, tot) : null, 1));
    const files = [];
    for (const n of CONTENT_FILES) {
      const item = settled.get(n);
      if (!item?.ok) throw item?.error ?? new Error(`${n} failed to load`);
      const buf = item.result;
      const magic = String.fromCharCode(...buf.subarray(0, 4));
      if (magic !== 'CHN2' && magic !== '2NHC') // a wrong-body response won't fix itself — no retry
        throw new Error(`${n} missing or invalid — content files stream from the upstream repo`);
      files.push(new ChunkyFile(buf, n));
    }
    return new Library(files);
  }

  /** Drop every parse-cache entry owned by `file` — called when an addon's
   *  content files leave the library so a different same-named file can't
   *  inherit stale parses. */
  evict(file) {
    const pfx = `${file.name}:`;
    for (const m of [this._tmpl, this._bkgd, this._cam, this._tdf, this._msnd])
      for (const k of [...m.keys()]) if (k.startsWith(pfx)) m.delete(k);
  }

  /** Point the library at a movie file — its chunks then resolve sid-0 tags,
   *  and movie-scoped cache entries + runtime templates are dropped. */
  setMovie(chunkyFile) {
    if (this.movieFile === chunkyFile) return; // same file — keep caches and runtime templates
    this.movieFile = chunkyFile;
    for (const m of [this._tmpl, this._bkgd, this._msnd]) for (const k of [...m.keys()]) if (k.startsWith('movie:')) m.delete(k);
    this._rtmpl.clear(); // runtime TDTs live in the movie's autosave CRF — a new movie gets a fresh one
  }

  /** Locate the chunky file holding a tag's chunk — the movie file wins for sid 0. */
  resolve(tag) {
    if (!tag) return null;
    if (tag.sid === 0 && this.movieFile?.has(tag.ctg, tag.cno)) return this.movieFile;
    for (const chunkyFile of this.content) if (chunkyFile.has(tag.ctg, tag.cno)) return chunkyFile;
    if (this.movieFile?.has(tag.ctg, tag.cno)) return this.movieFile;
    return null;
  }

  /** Parse-and-memoize helper: resolves `tag`, caches by file+cno in `map`,
   *  and runs `fn(file, cno)` on a miss. A parse throw caches null — a corrupt
   *  chunk inside a valid file degrades to a missing asset, not a crash. */
  _cached(map, tag, fn) {
    const chunkyFile = this.resolve(tag);
    if (!chunkyFile) return null;
    const key = `${chunkyFile === this.movieFile ? 'movie' : chunkyFile.name}:${tag.cno}`;
    if (!map.has(key)) {
      try { map.set(key, fn(chunkyFile, tag.cno)); }
      catch (e) { map.set(key, null); console.warn(`[library] ${key}:`, e.message); }
    }
    return map.get(key);
  }

  /** Register a runtime-built template (e.g. generated 3D text); returns the tag that resolves to it. */
  addTemplate(template) {
    const cno = 0x40000000 + this._rtmpl.size;
    template.cno = cno;
    this._rtmpl.set(cno, template);
    return { sid: 'rt', ctg: 'TMPL', cno };
  }

  /** Drop an unreferenced runtime template (a cancelled 3D-text placement). */
  removeTemplate(tag) { if (tag?.sid === 'rt') this._rtmpl.delete(tag.cno); }

  /** Resolve a TMPL tag to its parsed actor/prop template (runtime templates win). */
  template(tag) {
    const rt = this._rtmpl.get(tag.cno);
    if (rt) return rt;
    return this._cached(this._tmpl, tag, (chunkyFile, cno) => parseTemplate(chunkyFile, cno, this));
  }
  /** Resolve a BKGD tag to a parsed background scene. */
  bkgd(tag) { return this._cached(this._bkgd, tag, parseBkgd); }
  /** Resolve an MTRL tag to a material — uncached; materials are small. A
   *  corrupt MTRL (bad BOM etc.) warns once and resolves to no material. */
  mtrl(tag) {
    const chunkyFile = this.resolve(tag);
    if (!chunkyFile) return null;
    try { return parseMtrl(chunkyFile, tag.cno); }
    catch (e) {
      const k = `${chunkyFile.name}:${tag.cno}`;
      if (!this._parseWarn.has(k)) { this._parseWarn.add(k); console.warn(`[library] mtrl ${k}:`, e.message); }
      return null;
    }
  }
  /** Resolve a TDF tag to a parsed 3D-text font. */
  tdf(tag) { return this._cached(this._tdf, tag, parseTdf); }
  /** Resolve an MSND tag to a parsed sound. */
  msnd(tag) { return this._cached(this._msnd, tag, parseMsnd); }

  /** Camera `icam` of a parsed background (falls back to camera 0), cached by
   *  owning file + chunk number. */
  camera(bkgd, icam) {
    const cno = bkgd.cameras[icam] ?? bkgd.cameras[0];
    const key = `${bkgd.chunkyFile.name}:${cno}`;
    if (!this._cam.has(key)) this._cam.set(key, parseCamera(bkgd.chunkyFile, cno));
    return this._cam.get(key);
  }
}
