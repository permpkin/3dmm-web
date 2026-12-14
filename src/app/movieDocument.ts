import { textboxEdits } from './edit/textboxEdits.ts';
import { soundSources } from './soundSources.ts';
import { appState } from './appState.ts';
import { thumbnails } from './thumbnails.ts';
import { RecorderEasel } from './ui/easels.ts';
import { uiRoot } from './ui/root.ts';
import { modalSlot } from './ui/modal.ts';
import { cursorManager, CURSORS } from './ui/cursorManager.ts';
import { MoviePlayer } from '../engine/player.ts';
import { ChunkyFile } from '../format/chunky.ts';
import { serializeMovie } from '../format/movie.ts';
import { zipSync } from 'fflate';
import { unzipCapped } from '../format/zip.ts';
import { isVmm, parseVmm } from '../format/vmm.ts';
import { playbackLoop } from './playbackLoop.ts';
import { toastHost, baseUrl } from './resources.ts';
import { editHistory } from './editHistory.ts';
import { expansionPacks } from './expansionPacks.ts';
import { telemetry } from './telemetry.ts';
import { localizer } from './localization.ts';

/** Uint8Array -> base64 (chunked to dodge the arg-count limit). */
export const toBase64 = (u8) => { let s = ''; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode(...u8.subarray(i, i + 0x8000)); return btoa(s); };
/** base64 -> Uint8Array. */
export const fromBase64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

/** IndexedDB wrapper for the autosave record — falls back to the
 *  localStorage mirror (get() returns the newer of the two). */
class AutosaveDatabase {
  _db = null;
  /** Open the 'doc' store — resolves null when IndexedDB is blocked. */
  open() {
    if (this._db) return Promise.resolve(this._db);
    return new Promise((res) => {
      let rq;
      try { rq = indexedDB.open('mmsdoc', 2); } catch { return res(null); } // blocked context
      // v2: a stale v1 db may exist without the 'doc' store (put/get then no-op
      // forever) — create it if missing instead of assuming the schema
      rq.onupgradeneeded = () => { const d = rq.result; if (!d.objectStoreNames.contains('doc')) d.createObjectStore('doc'); };
      rq.onsuccess = () => { this._db = rq.result; res(this._db); };
      rq.onerror = () => res(null);
    });
  }
  /** Write the autosave record — resolves after commit or failure. */
  async put(rec) {
    const db = await this.open(); if (!db) return;
    await new Promise<void>((res) => {
      try {
        const tx = db.transaction('doc', 'readwrite');
        tx.objectStore('doc').put(rec, 'autosave');
        tx.oncomplete = tx.onerror = tx.onabort = res;
      } catch (e) { console.warn('[autosave] idb put failed:', e.message); res(); }
    });
  }
  /** Read the autosave — the newer of the IDB record and the localStorage
   *  mirror wins. */
  async get() {
    const db = await this.open();
    const idb = db ? await new Promise<any>((res) => {
      try {
        const rq = db.transaction('doc').objectStore('doc').get('autosave');
        rq.onsuccess = () => res(rq.result || null); rq.onerror = () => res(null);
      } catch (e) { console.warn('[autosave] idb get failed:', e.message); res(null); }
    }) : null;
    const ls = this._loadLocal();
    if (idb && ls) return idb.t >= ls.t ? idb : ls;
    return idb || ls;
  }
  /** Synchronous localStorage mirror write — survives page teardown that
   *  would kill the async IDB put. */
  _saveLocal(rec) { try { localStorage.setItem(DOC_AUTOSAVE_KEY, JSON.stringify({ ...rec, bytes: toBase64(rec.bytes) })); return true; } catch { return false; } }
  /** Read the localStorage mirror — null when absent/corrupt. */
  _loadLocal() { try { const r = JSON.parse(localStorage.getItem(DOC_AUTOSAVE_KEY) || 'null'); return r ? { ...r, bytes: fromBase64(r.bytes) } : null; } catch { return null; } }
}

// Synchronous localStorage keys — the mirror lands even when the
// pagehide/async-IDB write is killed, and covers contexts without indexedDB.
export const DOC_AUTOSAVE_KEY = 'mmsdoc.autosave';
/** {scene, frame} of the last viewed position — refreshed on every navigation. */
export const DOC_POSITION_KEY = 'mmsdoc.pos';

/** Parser throws reachable with a malformed or foreign file — every message
 *  the chunky/movie/kcdc readers produce plus native DataView bounds errors.
 *  These are data problems (toast only), not Sentry issues. */
const MALFORMED = /not a chunky file|bad chunky index|unknown CRP size|missing chunk|unknown codec|no MVIE chunk|compressed stream|codec flag|KCD[2C]|byte order marker|bounds of the DataView/i;
const isMalformedFile = (e) => e instanceof RangeError || MALFORMED.test(e?.message || '');

/** The working movie document: open/save portfolio commands plus the
 *  autosave loop — the serialized .3MM lives in IndexedDB with a synchronous
 *  localStorage mirror. */
class MovieDocument {
  saveFileHandle = null;   // FileSystemFileHandle for plain save (set by Save As)
  lastMovieUrl = null;     // URL the open movie came from (for cast hand-off)
  documentDirty = false;
  // share-link state — the last uploaded cloud key plus the doc revision it
  // belongs to; edits bump revision and invalidate the link
  shareKey = null; shareRev = 0; revision = 0;
  documentFlushing = false;
  documentWarned = false;
  autosaveTimer = null;
  documentDatabase = new AutosaveDatabase();

  /** Load a .3MM buffer as the working movie — rebuilds the player, wires
   *  sound/transition callbacks, restores editor state, and marks the doc
   *  dirty. Prompts before discarding unsaved edits; returns false on cancel
   *  or parse failure (the old movie stays open). */
  openMovie = (buffer, name, cacheDoc = true, source = 'open') => {
    playbackLoop.setPlaying(false);
    appState.soundQueue.stopAll();
    // keep-changes check: unsaved ops prompt before replacing the doc
    if (appState.moviePlayer && (editHistory.undos.length || editHistory.redos.length) && !confirm(localizer.translate('doc.discard'))) return false;
    let p;
    try { p = telemetry.span('movie_parse', () => new MoviePlayer(new ChunkyFile(buffer, name), appState.contentLibrary)); }
    catch (e) { // a failed load leaves the old movie open
      toastHost.show(e.message);
      if (isMalformedFile(e)) telemetry.track('movie_open_failed', { name, reason: e.message }); // user picked a non-movie/corrupt file
      else telemetry.error(e, { op: 'openMovie', name }, new Uint8Array(buffer));
      return false;
    }
    telemetry.track('movie_open', { name, scenes: p.movie.scenes.length, source });
    appState.setMoviePlayer(p);
    this.saveFileHandle = null;
    window.moviePlayer = appState.moviePlayer; window.soundQueue = appState.soundQueue; window.sceneRenderer = appState.sceneRenderer;
    window.__mms = { importSoundFile: soundSources.importSoundFile, showRecorder: RecorderEasel.show, userSounds: soundSources.userSounds, getSoundItems: soundSources.getSoundItems, editorTools: appState.editorTools, // debug/test hooks
      insertTextbox: textboxEdits.insertTextbox, pickTextbox: textboxEdits.pickTextbox, selectedTextbox: textboxEdits.selectedTextbox, get selectedTextboxId() { return appState.selectedTextboxId; }, get focusedTextboxId() { return appState.focusedTextboxId; }, get textboxSelection() { return appState.textboxSelection; }, get textboxAttachment() { return appState.textboxAttachment; },
      get pendingPlacement() { return appState.pendingPlacement; }, get selectedChildId() { return appState.selectedChildId; }, spletterThumbs: thumbnails.spletterThumbs, player: () => appState.moviePlayer, browserTemplates: thumbnails.browserTemplates, contentLibrary: appState.contentLibrary, socialPalette: appState.socialPalette,
      documentDatabase: this.documentDatabase, flushDocument: this.flushDocument, get documentDirty() { return movieDocument.documentDirty; }, set documentDirty(v) { movieDocument.documentDirty = v; }, expansionPacks,
      get movieBytes() { return movieDocument.movieBytes; }, uiRoot, modalSlot };
    appState.moviePlayer.onSound = (ev) => appState.soundQueue.play(ev);
    appState.moviePlayer.onSoundStop = () => appState.soundQueue.stopLoops();
    appState.moviePlayer.isSoundPlaying = () => appState.soundQueue.playingOneshot(); // sound-wait events poll one-shot output — a looping source never "finishes", so it can't hold a pause
    appState.soundQueue.userSnd = async (key) => { // resolve 'usr' tags (imported/recorded sounds)
      const u = soundSources.userSounds.find((x) => x.key === key);
      if (u && !u.buf && u.bytes && !u.midi) u.buf = await soundSources.wavToBuffer(u.bytes);
      else if (u && !u.buf && u.bytes && u.midi) { // user midi -> synth-render it lazily
        u.buf = await appState.soundQueue._midiBuffer({ chunkyFile: { data: () => u.bytes }, cno: key });
      }
      return u;
    };
    appState.moviePlayer.onTransStart = () => appState.sceneRenderer.snapshot(appState.moviePlayer);
    // every scene/frame change updates DOC_POSITION_KEY — a refresh lands where the user was
    const _loadScene = p.loadScene.bind(p), _gotoFrame = p.gotoFrame.bind(p);
    p.loadScene = (i) => { _loadScene(i); telemetry.track('scene_load', { scene: i }); this.savePlaybackPosition(); appState.editorTools.syncToolState?.(); };
    p.gotoFrame = (n) => { _gotoFrame(n); this.savePlaybackPosition(); };
    appState.moviePlayer.loadScene(0);
    this.shareKey = null; // a different doc means a different share link
    editHistory.clear(); appState.setSelectedChildId(-1); appState.setPendingPlacement(null);
    appState.setSelectedTextboxId(-1); appState.setFocusedTextboxId(-1); appState.setTextboxSelection(null); appState.setTextboxAttachment(null); appState.setTextboxSnapshot(null); appState.textboxSelections.clear(); // stale tbox refs die with the movie
    if (appState.moviePlayer.warnings.length) console.warn(appState.moviePlayer.warnings);
    playbackLoop.drawFrame();
    if (cacheDoc) this.markDocumentDirty(); // a newly loaded movie becomes the working doc (debounced — the caller may still reposition the scene)
    return true;
  };

  // --- portfolio commands (new / open / save / save-as) ----------------------
  /** Serialize the working movie to .3MM bytes — 'rt' runtime templates and
   *  'usr' imported sounds resolve through the given lookups. */
  movieBytes = () => serializeMovie(appState.moviePlayer.movie, {
    rtmpl: (cno) => appState.contentLibrary._rtmpl.get(cno) || null,
    userSnd: (key) => soundSources.userSounds.find((u) => u.key === key) || null,
  });

  /** New document — a sceneless movie. */
  newMovie = () => {
    this.openMovie(serializeMovie({ name: localizer.translate('doc.untitled'), scenes: [] }), localizer.translate('doc.untitled') + '.3mm', true, 'new'); // idsEngineDefaultTitle
  };

  /** Persist {scene, frame} so a reload lands where the user was. */
  savePlaybackPosition = () => { try { localStorage.setItem(DOC_POSITION_KEY, JSON.stringify({ scene: appState.moviePlayer.sceneIndex, frame: appState.moviePlayer.frame, t: Date.now() })); } catch { /* quota */ } };
  /** The last persisted position, or null. */
  savedPlaybackPosition = () => { try { return JSON.parse(localStorage.getItem(DOC_POSITION_KEY) || 'null'); } catch { return null; } };

  /** Mark the doc edited and debounce a flush — the leave handlers are the
   *  backstop for the interval. */
  markDocumentDirty = () => {
    this.revision++; // any change invalidates a generated share link
    this.documentDirty = true;
    clearTimeout(this.autosaveTimer); this.autosaveTimer = setTimeout(this.flushDocument, 1200);
  };

  /** Serialize the working movie into the autosave stores — localStorage
   *  mirror first (sync), then IndexedDB. Safe to call on page teardown. */
  flushDocument = async () => {
    if (!this.documentDirty || this.documentFlushing || !appState.moviePlayer) return;
    this.documentFlushing = true;
    try {
      const rec = { bytes: this.movieBytes(), name: appState.moviePlayer.movie.name || localizer.translate('doc.untitled'),
        scene: appState.moviePlayer.sceneIndex, frame: appState.moviePlayer.frame, t: Date.now() };
      this.documentDirty = false;
      if (!this.documentDatabase._saveLocal(rec)) console.warn('[autosave] localStorage mirror failed (quota or blocked storage)'); // sync — lands before any await
      await this.documentDatabase.put(rec); // IDB for durability / movies over the LS quota
    } catch (e) {
      this.documentDirty = true; console.warn('[autosave]', e);
      if (!this.documentWarned) { this.documentWarned = true; toastHost.show(localizer.translate('doc.autosaveFailed', { err: e.message })); } // surface it once, not every 3s
    } finally {
      this.documentFlushing = false; // must reset even if the error path itself throws
    }
  };

  /** setInterval + page/leave listeners — the autosave loop's wiring. */
  installAutosaveHooks = () => {
    setInterval(this.flushDocument, 3000);
    addEventListener('pagehide', this.flushDocument);
    addEventListener('beforeunload', this.flushDocument);
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') this.flushDocument(); });
    // hard reload (Cmd/Ctrl+Shift+R, Shift+F5) -> wipe the working doc before the
    // page is torn down; the leave-flush must not write it back (documentDirty = false)
    addEventListener('keydown', (e) => {
      if (!e.shiftKey || !((e.metaKey || e.ctrlKey) && e.code === 'KeyR' || e.key === 'F5')) return;
      this.documentDirty = false;
      try {
        localStorage.removeItem(DOC_AUTOSAVE_KEY); localStorage.removeItem(DOC_POSITION_KEY);
        this.documentDatabase._db?.close(); // unblock deleteDatabase
        indexedDB.deleteDatabase('mmsdoc');
      } catch { /* blocked */ }
    }, true);
  };

  /** Open -> file picker; any file is accepted — zips route through the
   *  bundle scanner, anything else is a .3mm `openMovie` validates. */
  openMovieFile = () => {
    const inp = document.createElement('input');
    inp.type = 'file';
    inp.onchange = async () => { const f = inp.files[0]; if (f) await this._busy(() => this.openFile(f)); };
    inp.click();
  };

  /** Picked file → zip bundles unzip+scan, everything else is a .3mm. */
  openFile = async (f) => {
    const buf = await f.arrayBuffer();
    if (this._isZip(buf)) return this.openZip(buf, f.name, true, 'file');
    if (isVmm(buf)) return this.openVmm(buf, f.name, true, 'file');
    return this.openMovie(buf, f.name, true, 'file');
  };

  /** True when the buffer opens with a zip record signature
   *  (PK\x03\x04 local file / PK\x05\x06 empty / PK\x07\x08 spanned). */
  _isZip = (buf) => {
    const b = new Uint8Array(buf, 0, Math.min(4, buf.byteLength));
    return b[0] === 0x50 && b[1] === 0x4b && (b[2] === 3 || b[2] === 5 || b[2] === 7);
  };

  /** Open a zip bundle — scan for a .3mm plus addon content: 'addons/<name>/'
   *  folders each become a pack, loose .vxp/.zip archives re-unzip into one
   *  group per archive, and any other files group under the archive's name.
   *  Addons import BEFORE the movie parses so scene 0's actors resolve; a
   *  canceled or failed openMovie rolls back only the addons we added. */
  openZip = async (buffer, name, cacheDoc = true, source = 'zip') => {
    let unz;
    try { unz = unzipCapped(new Uint8Array(buffer)); }
    catch { toastHost.show(localizer.translate('doc.zipBad')); telemetry.track('movie_open_failed', { name, reason: 'zip' }); return false; }
    const paths = Object.keys(unz).filter((p) => !p.endsWith('/'));
    const movies = paths.filter((p) => /\.3mm$/i.test(p))
      .sort((a, b) => a.split('/').length - b.split('/').length || a.localeCompare(b)); // shallowest, then alpha
    if (!movies.length) { toastHost.show(localizer.translate('doc.zipNoMovie')); telemetry.track('movie_open_failed', { name, reason: 'no_movie' }); return false; }
    const moviePath = movies[0];
    // group everything else into addon payloads
    const groups = new Map(); // addon name -> {base, bytes}[]
    const add = (g, base, bytes) => { if (!groups.has(g)) groups.set(g, []); groups.get(g).push({ base, bytes }); };
    const loose = [];
    for (const p of paths) {
      if (p === moviePath) continue;
      const m = p.match(/^addons\/([^/]+)\/(.+)$/i); // our own save layout
      if (m) { add(m[1], m[2], unz[p]); continue; }
      if (/\.(vxp|zip)$/i.test(p)) { // a nested archive unzips into its own pack
        try { for (const [ip, ib] of Object.entries(unzipCapped(unz[p]))) if (!ip.endsWith('/')) add(p.split('/').pop().replace(/\.[^.]+$/, ''), ip.split('/').pop(), ib); }
        catch { /* unreadable inner archive — skip */ }
        continue;
      }
      loose.push(p);
    }
    for (const p of loose) add(name.replace(/\.zip$/i, ''), p, unz[p]); // leftovers group under the zip's name
    const pre = new Set(expansionPacks.addons);
    for (const [g, items] of groups) await expansionPacks.importBundle(g, `${name}:${g}`, items, !cacheDoc); // share views (cacheDoc off) get session-only addons
    telemetry.track('movie_open_zip', { name, addons: groups.size, files: paths.length });
    const ok = this.openMovie(unz[moviePath], moviePath.split('/').pop(), cacheDoc, source);
    if (!ok) for (const a of expansionPacks.addons) if (!pre.has(a)) expansionPacks.remove(a); // canceled/failed — the doc stayed put, so the addons go too
    return ok;
  };

  /** Run `job` with the wait cursor up — long parse/serialize spans. */
  async _busy(job) { cursorManager.setOverride(CURSORS.wait); cursorManager.apply(null); try { return await job(); } finally { cursorManager.setOverride(null); cursorManager.reset(); } }

  /** Serialize the movie + enabled non-bundled addons into shareable bytes —
   *  the .3mm alone, or a zip bundle (movie at root, addons under
   *  'addons/<name>/') when addon content is in use — `zipAlways` forces
   *  the zip container even with no addons (the cloud share always
   *  uploads a bundle), `usedOnly` trims the bundle to addons the movie
   *  actually references (the share upload — installed-but-unused addons
   *  don't ride along). Same payload as saveMovie. */
  bundleBytes = (zipAlways = false, usedOnly = false) => {
    const movieName = `${appState.moviePlayer.movie.name || localizer.translate('doc.untitled')}.3mm`;
    const movieBytes = telemetry.span('movie_serialize', () => this.movieBytes());
    const saves = expansionPacks.addons.filter((a) => a.enabled && a.source !== 'bundled' && a.items?.length
      && (!usedOnly || expansionPacks.usedBy(a).length));
    if (!saves.length && !zipAlways) return { bytes: movieBytes, name: movieName, zipped: 0 };
    const files: any = { [movieName]: movieBytes }, used = new Set();
    for (const a of saves) {
      let dir = (a.name || 'addon').replace(/[\\/:*?"<>|]/g, '_') || 'addon';
      while (used.has(dir)) dir += '_';
      used.add(dir);
      const dirFiles = new Set(); // same-name items keep both — suffix before the extension
      for (const it of a.items) {
        if (!it?.bytes?.length) continue;
        let k = it.base;
        while (dirFiles.has(k)) k = k.replace(/(\.[^.]+)?$/, `_${dirFiles.size}$1`);
        dirFiles.add(k);
        files[`addons/${dir}/${k}`] = it.bytes;
      }
    }
    return { bytes: zipSync(files), name: movieName.replace(/\.3mm$/i, '.zip'), zipped: saves.length };
  };

  /** Save — to the remembered file handle when we have one (saveAs=false),
   *  else the save-file picker, else a download fallback. With enabled
   *  non-bundled addons the save becomes a zip bundle: the .3mm plus each
   *  addon's files under 'addons/<name>/' — openZip reads it back. */
  saveMovie = async (saveAs = false) => this._busy(async () => {
    const { bytes, name, zipped } = this.bundleBytes();
    let via = 'handle';
    const ext = name.endsWith('.zip') ? '.zip' : '.3mm';
    const download = () => { // no file-system access — download is the browser's save dialog
      via = 'download';
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([bytes]));
      a.download = name; a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
      this.saveFileHandle = null;
    };
    try {
      if (!saveAs && this.saveFileHandle?.name.endsWith(ext)) { // an ext mismatch falls to the picker — filenames stay honest
        const ws = await this.saveFileHandle.createWritable();
        await ws.write(bytes); await ws.close();
      } else if (window.showSaveFilePicker) {
        via = 'picker';
        this.saveFileHandle = await showSaveFilePicker({ suggestedName: name,
          types: [{ description: '3D Movie Maker movie', accept: { 'application/octet-stream': ['.3mm', '.zip'] } }] });
        const ws = await this.saveFileHandle.createWritable();
        await ws.write(bytes); await ws.close();
      } else download();
      toastHost.show(localizer.translate('doc.saved', { name: this.saveFileHandle?.name || name }));
      telemetry.track('movie_save', { name, saveAs, bytes: bytes.length, via, zipped });
    } catch (e) {
      if (e.name === 'AbortError') return; // user cancelled the picker — silent
      if (e.name === 'NotAllowedError') { // picker exists but the platform/gesture rejected it — download instead, don't fail the save
        try { download(); toastHost.show(localizer.translate('doc.saved', { name })); telemetry.track('movie_save', { name, saveAs, bytes: bytes.length, via, zipped }); }
        catch (e2) { toastHost.show(localizer.translate('doc.saveFailed', { err: e2.message })); telemetry.error(e2, { op: 'saveMovie', name }, bytes); }
        return;
      }
      toastHost.show(localizer.translate('doc.saveFailed', { err: e.message })); telemetry.error(e, { op: 'saveMovie', name }, bytes);
    }
  });

  /** Open a v3dmm-enhanced movie (.vmm) — the embedded expansion zips import
   *  as addon bundles before the appended CHN2 movie parses, mirroring how
   *  v3dmm resolves the movie's content references. Rollback matches openZip. */
  openVmm = async (buffer, name, cacheDoc = true, source = 'vmm') => {
    let vmm;
    try { vmm = parseVmm(buffer); }
    catch (e) { toastHost.show(e.message); telemetry.track('movie_open_failed', { name, reason: 'vmm' }); return false; }
    const pre = new Set(expansionPacks.addons);
    let imported = 0;
    for (const exp of vmm.expansions) {
      if (!exp.zip) continue;
      try {
        const items = Object.entries(unzipCapped(exp.zip))
          .filter(([p]) => !p.endsWith('/'))
          .map(([p, bytes]) => ({ base: p.split('/').pop(), bytes }));
        if (items.length) { await expansionPacks.importBundle(exp.name, `${name}:${exp.name}`, items, !cacheDoc); imported++; }
      } catch { /* unreadable embedded archive — the movie still tries without it */ }
    }
    telemetry.track('movie_open_vmm', { name, expansions: imported });
    const ok = this.openMovie(vmm.movie, name.replace(/\.vmm$/i, '.3mm'), cacheDoc, source);
    if (!ok) for (const a of expansionPacks.addons) if (!pre.has(a)) expansionPacks.remove(a);
    return ok;
  };

  /** Open a movie by URL — bare names resolve under movies/ (the ?3mm=
   *  param), full URLs fetch as-is. Returns null on success, else a friendly
   *  error string for the open-failed dialog. */
  openMovieUrl = async (urlOrName, cacheDoc = true) => this._busy(async () => {
    // every early return lands here — one event per attempt, reason-coded
    const fail = (reason, msg) => { telemetry.track('movie_open_url', { ok: false, reason }); return msg; };
    let url;
    try { url = /^[\w.-]+$/.test(urlOrName) ? `${baseUrl}movies/${urlOrName}` : new URL(urlOrName, location.href).href; }
    catch { return fail('bad_url', `that doesn't look like a movie link`); }
    // a cloud share URL (<host>/<MMYY-id>) serves the SPA to navigations
    // but the bytes to fetches — this fetch() arrives as the latter
    let buf;
    try {
      const res = await fetch(url);
      if (res.status === 404) return fail('not_found', `couldn't find that movie — the link may have moved or been deleted`);
      if (!res.ok) return fail('http', `the movie link didn't work (server said ${res.status})`);
      const ct = res.headers.get('content-type') || '';
      buf = await res.arrayBuffer();
      // SPA fallback serves index.html for missing files — same thing as a 404
      if (ct.includes('text/html')) return fail('not_found', `couldn't find that movie — the link may have moved or been deleted`);
    } catch { return fail('unreachable', `couldn't reach that movie — check the link and your connection`); }
    const name = decodeURIComponent(new URL(url, location.href).pathname.split('/').pop()) || 'movie.3mm';
    let ok;
    if (this._isZip(buf)) ok = await this.openZip(buf, name, cacheDoc, 'url'); // zip bundle — its addons resolve, then the movie inside
    else if (isVmm(buf)) ok = await this.openVmm(buf, name, cacheDoc, 'url');
    else {
      const magic = buf.byteLength >= 4 ? String.fromCharCode(...new Uint8Array(buf, 0, 4)) : '';
      if (magic !== 'CHN2' && magic !== '2NHC') return fail('not_chunky', `that file isn't a 3D Movie Maker movie`);
      ok = this.openMovie(buf, name, cacheDoc, 'url');
    }
    if (ok) {
      this.lastMovieUrl = url;
      const share = new URL(url, location.href).pathname.match(/^\/(\d{4}-[a-z0-9]{4,16})\/?$/i); // cloud shares keep their key — the easel shows it until the doc changes
      if (share) { this.shareKey = share[1]; this.shareRev = this.revision; }
    }
    telemetry.track('movie_open_url', { ok, host: new URL(url, location.href).hostname });
    return ok ? null : `couldn't load that movie`;
  });
}

export const movieDocument = new MovieDocument();
movieDocument.installAutosaveHooks();
// error events carry the working doc as a .3mm attachment + position extra
telemetry.movieContext = () => appState.moviePlayer
  ? { bytes: movieDocument.movieBytes(), name: appState.moviePlayer.movie.name, scene: appState.moviePlayer.sceneIndex, frame: appState.moviePlayer.frame }
  : null;
