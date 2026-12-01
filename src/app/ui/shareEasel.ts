// Share easel — the map button's panel: upload the working movie to the
// cloud (Worker + R2) for a watch.3dmm.app link, or copy the original
// ?3mm= link when the movie already lives at a URL. Option rows bake
// viewing params into the link — embed mode, a start scene/frame, and the
// current graphics flags. Cloud links are temporary: the worker deletes
// uploads after 30 days, and the dialog says so up front.
import { EaselView } from './easel.ts';
import { modalSlot } from './modal.ts';
import { Element } from './element.ts';
import { localizer } from '../localization.ts';
import { appState } from '../appState.ts';
import { movieDocument } from '../movieDocument.ts';
import { renderOptions } from '../renderOptions.ts';
import { toastHost } from '../resources.ts';
import { TextElement, TextField } from './widgets.ts';
import { telemetry } from '../telemetry.ts';
import { CURSORS } from './cursorManager.ts';
import { PanelPlate, TextButton, CatRow, PAD, PW } from './optionsEasel.ts';

const FONT = `'Comic Sans MS', 'Comic Neue', cursive, sans-serif`;
const SHARE_BASE = (import.meta as any).env?.VITE_SHARE_BASE || 'https://watch.3dmm.app';
const API_BASE = (import.meta as any).env?.VITE_SHARE_API || '';

/** Scratch ctx for measuring wrap heights before an element exists. */
const scratch = document.createElement('canvas').getContext('2d');
/** Word-wrap `text` at `w` px — returns the line list. */
const wrapLines = (text, w, size = 10, bold = false) => {
  scratch.font = `${bold ? 'bold ' : ''}${size}px ${FONT}`;
  const lines = [];
  let line = '';
  for (const wd of String(text).split(' ')) {
    const cand = line ? `${line} ${wd}` : wd;
    if (scratch.measureText(cand).width > w - 4 && line) { lines.push(line); line = wd; }
    else line = cand;
  }
  if (line) lines.push(line);
  return lines;
};

/** Wrapped paragraph — lines are precomputed so layout knows the height. */
class WrapText extends Element {
  constructor(text, x, y, w, { size = 10, color = '#8f8f96', lh = 13 } = {}) {
    super(x, y, w, 0);
    this.lines = wrapLines(text, w, size);
    this.h = this.lines.length * lh;
    this.size = size; this.color = color; this.lh = lh;
    this.pickable = false;
  }
  /** Paint the wrapped lines. */
  draw(ctx) {
    ctx.fillStyle = this.color;
    ctx.font = `${this.size}px ${FONT}`;
    ctx.textAlign = 'left'; ctx.textBaseline = 'top';
    this.lines.forEach((l, i) => ctx.fillText(l, 0, i * this.lh));
  }
}

/** Sunken-checkbox row — OptCheck's look, but a local boolean that fires
 *  onToggle instead of mutating renderOptions. */
class CheckRow extends Element {
  constructor(label, x, y, w, on, onToggle) {
    super(x, y, w, 19);
    this.label = label; this.on = on; this.onToggle = onToggle;
    this.cursor = CURSORS.pointer; this.hover = false;
  }
  /** Paint the box, check fill, and label. */
  draw(ctx) {
    if (this.hover) { ctx.fillStyle = '#4a4a50'; ctx.fillRect(0, 0, this.w, this.h); }
    ctx.fillStyle = '#161617'; ctx.fillRect(PAD, 4, 11, 11);
    ctx.strokeStyle = '#6a6a72'; ctx.lineWidth = 1; ctx.strokeRect(PAD + 0.5, 4.5, 10, 10);
    if (this.on) { ctx.fillStyle = '#7db4ff'; ctx.fillRect(PAD + 2, 6, 7, 7); }
    ctx.fillStyle = '#d8d8dc'; ctx.font = `11px ${FONT}`;
    ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
    ctx.fillText(this.label, PAD + 17, this.h / 2 + 1, this.w - PAD - 20);
  }
  onPointerEnter() { this.hover = true; this.dirty(); }
  onPointerLeave() { this.hover = false; this.dirty(); }
  onClick() { this.on = !this.on; this.onToggle(this.on); this.dirty(); }
}

/** A link row — read-only field showing the URL plus a copy button. */
class LinkRow extends Element {
  constructor(x, y, w, url) {
    super(x, y, w, 24);
    const f = new TextField(0, 0, w - 52, 22);
    f.font = `10px ${FONT}`;
    f.value = url;
    this.field = f;
    this.add(f);
    this.add(new TextButton(localizer.translate('share.copy'), w - 48, 0, 46, 22,
      () => this.copy()));
  }
  /** Show/rebuild the field's URL. */
  set url(v) { this.field.value = v; this.field.dirty(); }
  /** Copy the URL — clipboard API first, selection fallback otherwise. */
  copy() {
    const url = this.field.value;
    const sel = () => { this.field.anchor = 0; this.field.caret = url.length; this.field.dirty(); };
    if (!navigator.clipboard) { sel(); toastHost.show(localizer.translate('share.copyManual')); return; }
    navigator.clipboard.writeText(url).then(
      () => toastHost.show(localizer.translate('share.copied')),
      () => { sel(); toastHost.show(localizer.translate('share.copyManual')); });
  }
}

/** The share easel — cloud upload + (when the movie came from a URL) the
 *  original link, option rows for the view params, copy buttons. */
export class ShareEasel extends EaselView {
  /** Open the share panel over the studio. */
  static show = () => modalSlot.open(new ShareEasel());

  constructor() {
    super();
    const movieName = appState.moviePlayer?.movie?.name || localizer.translate('doc.untitled');
    // a share-path source means the movie already lives at a cloud link —
    // prefill it instead of offering a duplicate upload or a "no expiry" line
    const cloudKey = movieDocument.lastMovieUrl &&
      new URL(movieDocument.lastMovieUrl, location.href).pathname.match(/^\/(\d{4}-[a-z0-9]{4,16})$/i)?.[1];
    const directBase = movieDocument.lastMovieUrl && !cloudKey
      ? `${location.origin}?3mm=${encodeURIComponent(movieDocument.lastMovieUrl)}`
      : null;
    const gw = PW - 14;
    this._key = cloudKey || null;
    this._embed = false; this._startPos = false; this._incOpts = false;

    // current play position — the start-at option's default target
    const mp = appState.moviePlayer;
    this._scene = mp?.sceneIndex ?? 0;
    this._frame = mp?.scene ? (mp.frame - mp.scene.nfrmFirst + 1) : 1;

    // lay content rows out first so the panel height wraps them
    const rows = [];
    rows.push({ el: new TextElement(movieName, 0, 0, gw, 16, { size: 13, align: 'left' }), pad: 4 });
    rows.push({ el: new CatRow('shareCloud', 0, 0, gw), pad: 2 });
    rows.push({ el: new WrapText(localizer.translate('share.cloudDesc'), 0, 0, gw), pad: 4 });
    rows.push({ el: new CheckRow(localizer.translate('share.embed'), 0, 0, gw, false, (v) => { this._embed = v; this._rebuild(); }), pad: 0 });
    rows.push({ el: new CheckRow(localizer.translate('share.startAt', { scene: this._scene, frame: this._frame }), 0, 0, gw, false, (v) => { this._startPos = v; this._rebuild(); }), pad: 0 });
    rows.push({ el: new CheckRow(localizer.translate('share.incOpts'), 0, 0, gw, false, (v) => { this._incOpts = v; this._rebuild(); }), pad: 4 });
    this._saveBtn = new TextButton(localizer.translate('share.save'), 0, 0, 110, 22, () => this._doShare());
    if (cloudKey) { this._saveBtn.visible = false; this._saveBtn.pickable = false; }
    rows.push({ el: this._saveBtn, pad: 6 });
    this._status = new TextElement('', 0, 0, gw, 13, { size: 9, color: '#e8a0a0', align: 'left', bold: false });
    rows.push({ el: this._status, pad: 0 });
    this._cloudRow = new LinkRow(0, 0, gw, '');
    this._cloudRow.visible = !!cloudKey;
    rows.push({ el: this._cloudRow, pad: 2 });
    rows.push({ el: new WrapText(localizer.translate('share.expiry'), 0, 0, gw, { size: 9, color: '#d8a06a' }), pad: 6 });
    if (directBase) {
      this._direct = directBase;
      rows.push({ el: new CatRow('shareDirect', 0, 0, gw), pad: 2 });
      rows.push({ el: new WrapText(localizer.translate('share.directDesc'), 0, 0, gw), pad: 4 });
      rows.push({ el: this._directRow = new LinkRow(0, 0, gw, directBase), pad: 0 });
    }

    const ch = rows.reduce((n, r) => n + r.el.h + r.pad, 0);
    const ph = 40 + ch + 14;
    const px = Math.round((640 - PW) / 2), py = Math.round((480 - ph) / 2);
    this.add(new PanelPlate(px, py, PW, ph, localizer.translate('share.title')));
    this.add(new TextButton('×', px + PW - 29, py + 9, 20, 20, modalSlot.close, { size: 12 }));
    const g = new Element(px + 8, py + 44, gw, ch); g.pickable = false;
    this.add(g);
    let y = 0;
    for (const r of rows) { r.el.y = y; g.add(r.el); y += r.el.h + r.pad; }
    this._rebuild(); // bake the default params into any prefilled link
  }

  /** Status line — red errors, blue progress, grey notes. */
  _setStatus = (t, color = '#e8a0a0') => { this._status.text = t; this._status.color = color; this._status.dirty(); };

  /** The option rows → the share link's query tail ('?…' or ''). */
  _params = () => {
    const p = new URLSearchParams();
    if (this._embed) p.set('mode', 'embed');
    if (this._startPos) { p.set('scene', String(this._scene)); p.set('frame', String(this._frame)); }
    if (this._incOpts) {
      const flags = Object.keys(renderOptions).filter((k) => renderOptions[k] === true); // bake the current boolean graphics flags into ?opts=
      if (flags.length) p.set('opts', flags.join(','));
    }
    const s = p.toString();
    return s ? `?${s}` : '';
  };

  /** Rebuild the link fields from the option rows. */
  _rebuild = () => {
    const p = this._params();
    if (this._key) this._cloudRow.url = `${SHARE_BASE}/${this._key}${p}`;
    if (this._direct) this._directRow.url = `${this._direct}${p.replace(/^\?/, '&')}`;
  };

  /** Save a copy to the cloud — the movie always uploads as a zip bundle
   *  (addons included); the returned key fills the link row. */
  _doShare = async () => {
    if (this._sharing) return;
    this._sharing = true;
    this._saveBtn.enabled = false; this._saveBtn.dirty();
    this._setStatus(localizer.translate('share.saving'), '#9fc4ff');
    try {
      const { bytes, name } = movieDocument.bundleBytes(true);
      const res = await fetch(`${API_BASE}/api/movies`, { method: 'POST',
        headers: { 'content-type': 'application/octet-stream', 'x-movie-name': name },
        body: bytes });
      if (!res.ok) throw new Error(`server said ${res.status}`);
      const { key } = await res.json<any>();
      this._key = key;
      this._cloudRow.visible = true; this._cloudRow.dirty();
      this._rebuild();
      this._setStatus(localizer.translate('share.ready'), '#8f8f96');
      telemetry.track('movie_share', { bytes: bytes.length, embed: this._embed, startPos: this._startPos, opts: this._incOpts });
    } catch (e) {
      this._setStatus(localizer.translate('share.failed', { err: e.message || e }));
      telemetry.track('movie_share_failed', { err: String(e.message || e).slice(0, 60) }); // dead API on a dev host is user-facing, not a bug
    } finally {
      this._sharing = false;
      this._saveBtn.enabled = true; this._saveBtn.dirty();
    }
  };
}
