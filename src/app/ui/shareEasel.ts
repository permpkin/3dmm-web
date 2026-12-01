// Share easel — the map button's panel: opening it uploads the working
// movie to the cloud (Worker + R2) and fills the link field; option rows
// bake viewing params into the link — embed mode, a start scene/frame, and
// the current graphics flags. Cloud links are temporary: the worker deletes
// uploads after 30 days, and the orange line at the bottom says so.
import { EaselView } from './easel.ts';
import { modalSlot } from './modal.ts';
import { Element } from './element.ts';
import { localizer } from '../localization.ts';
import { appState } from '../appState.ts';
import { movieDocument } from '../movieDocument.ts';
import { renderOptions } from '../renderOptions.ts';
import { toastHost } from '../resources.ts';
import { TextElement, TextField, TextLink } from './widgets.ts';
import { telemetry } from '../telemetry.ts';
import { CURSORS } from './cursorManager.ts';
import { PanelPlate, TextButton, PAD, PW } from './optionsEasel.ts';

const FONT = `'Comic Sans MS', 'Comic Neue', cursive, sans-serif`;
const SHARE_BASE = (import.meta as any).env?.VITE_SHARE_BASE || 'https://watch.3dmm.app';
const API_BASE = (import.meta as any).env?.VITE_SHARE_API || '';

/** Scratch ctx for measuring wrap heights before an element exists. */
const scratch = document.createElement('canvas').getContext('2d');
/** Word-wrap `text` at `w` px — returns the line list. */
const wrapLines = (text, w, size = 10) => {
  scratch.font = `${size}px ${FONT}`;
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

/** The share easel — a link field, option rows, a copy button, and the
 *  30-day expiry note. Opening it uploads the movie unless it's already a
 *  cloud link, in which case the existing key is prefilled. */
export class ShareEasel extends EaselView {
  /** Open the share panel over the studio. */
  static show = () => modalSlot.open(new ShareEasel());

  constructor() {
    super();
    // a share-path source means the movie already lives at a cloud link —
    // prefill it instead of offering a duplicate upload
    const cloudKey = movieDocument.lastMovieUrl &&
      new URL(movieDocument.lastMovieUrl, location.href).pathname.match(/^\/(\d{4}-[a-z0-9]{4,16})$/i)?.[1];
    const gw = PW - 14;
    this._key = cloudKey || null;
    this._startPos = false; this._incOpts = true; this._more = false; // graphics flags ride the link by default

    // current play position — the start-at option's default target
    const mp = appState.moviePlayer;
    this._scene = mp?.sceneIndex ?? 0;
    this._frame = mp?.scene ? (mp.frame - mp.scene.nfrmFirst + 1) : 1;

    this._field = new TextField(0, 0, gw, 22);
    this._field.font = `10px ${FONT}`;
    this._status = new TextElement('', 0, 0, gw, 13, { size: 9, color: '#e8a0a0', align: 'left', bold: false });
    // copy buttons sit side by side — the embed variant bakes ?mode=embed
    const btnRow = new Element(0, 0, gw, 22); btnRow.pickable = false;
    const bw = Math.floor((gw - 26) / 2);
    this._copyEmbedBtn = new TextButton(localizer.translate('share.copyEmbed'), 0, 0, bw, 22, () => this._copy(true));
    this._copyBtn = new TextButton(localizer.translate('share.copyLink'), bw + 26, 0, bw, 22, () => this._copy(false));
    btnRow.add(this._copyEmbedBtn);
    btnRow.add(new TextElement(localizer.translate('share.or'), bw, 0, 26, 22, { size: 10, align: 'center' }));
    btnRow.add(this._copyBtn);
    this._copyEmbedBtn.enabled = this._copyBtn.enabled = !!cloudKey;

    const row = (el, pad, when = null) => ({ el, pad, when });
    this._rows = [
      row(this._field, 6),
      row(new TextLink(localizer.translate('share.more'), 0, 0, gw, 16, () => { this._more = !this._more; this._relayout(); }), 0),
      row(new CheckRow(localizer.translate('share.startAt', { scene: this._scene, frame: this._frame }), 0, 0, gw, false, (v) => { this._startPos = v; this._rebuild(); }), 0, () => this._more),
      row(new CheckRow(localizer.translate('share.incOpts'), 0, 0, gw, true, (v) => { this._incOpts = v; this._rebuild(); }), 6, () => this._more),
      row(btnRow, 4),
      row(this._status, 0, () => !!this._status.text),
      row(new WrapText(localizer.translate('share.expiry'), 0, 0, gw, { size: 9, color: '#d8a06a' }), 0),
    ];

    this._plate = new PanelPlate(0, 0, PW, 40, localizer.translate('share.title'));
    this._closeBtn = new TextButton('×', 0, 0, 20, 20, modalSlot.close, { size: 12 });
    this._group = new Element(0, 0, gw, 0); this._group.pickable = false;
    for (const r of this._rows) this._group.add(r.el);
    this.add(this._plate); this.add(this._closeBtn); this.add(this._group);
    this._relayout();
    if (cloudKey) this._rebuild();
    else { this._field.value = localizer.translate('share.saving'); this._doShare(); }
  }

  /** Restack the visible rows and re-fit the plate around them — the
   *  "additional options" toggle and late-arriving status text resize it. */
  _relayout = () => {
    let y = 0;
    for (const r of this._rows) {
      r.el.visible = !r.when || r.when();
      if (r.el.visible) { r.el.y = y; y += r.el.h + r.pad; }
    }
    const ph = 40 + y + 14;
    const px = Math.round((640 - PW) / 2), py = Math.round((480 - ph) / 2);
    this._plate.x = px; this._plate.y = py; this._plate.h = ph; this._plate.dirty();
    this._closeBtn.x = px + PW - 29; this._closeBtn.y = py + 9; this._closeBtn.dirty();
    this._group.x = px + 8; this._group.y = py + 44; this._group.h = y; this._group.dirty();
  };

  /** Status line — red errors; empty text hides the row. */
  _setStatus = (t) => { this._status.text = t; this._status.dirty(); this._relayout(); };

  /** The option rows → the share link's query tail ('?…' or ''). */
  _params = (embed = false) => {
    const p = new URLSearchParams();
    if (embed) p.set('mode', 'embed');
    if (this._startPos) { p.set('scene', String(this._scene)); p.set('frame', String(this._frame)); }
    if (this._incOpts) {
      const flags = Object.keys(renderOptions).filter((k) => renderOptions[k] === true); // bake the current boolean graphics flags into ?opts=
      if (flags.length) p.set('opts', flags.join(','));
    }
    const s = p.toString();
    return s ? `?${s}` : '';
  };

  /** Rebuild the field's URL from the option rows. */
  _rebuild = () => {
    if (!this._key) return;
    this._field.value = `${SHARE_BASE}/${this._key}${this._params()}`;
    this._field.dirty();
  };

  /** Copy the share link — `embed` bakes ?mode=embed into the copy.
   *  Clipboard API first, selection fallback. */
  _copy = (embed) => {
    if (!this._key) return;
    const url = `${SHARE_BASE}/${this._key}${this._params(embed)}`;
    const sel = () => { this._field.anchor = 0; this._field.caret = url.length; this._field.dirty(); };
    if (!navigator.clipboard) { sel(); toastHost.show(localizer.translate('share.copyManual')); return; }
    navigator.clipboard.writeText(url).then(
      () => toastHost.show(localizer.translate('share.copied')),
      () => { sel(); toastHost.show(localizer.translate('share.copyManual')); });
  };

  /** Upload the movie — always as a zip bundle so addons ride along; the
   *  returned key fills the link field and unlocks the copy button. */
  _doShare = async () => {
    try {
      const { bytes, name, zipped } = movieDocument.bundleBytes(true, true); // only the addons the movie actually uses
      if (bytes.length > 25 * 1024 * 1024) { // the worker caps uploads at 25MB — refuse before POSTing
        this._field.value = '';
        this._setStatus(localizer.translate('share.tooLarge'));
        telemetry.track('movie_share_failed', { err: 'too_large', bytes: bytes.length });
        return;
      }
      const res = await fetch(`${API_BASE}/api/movies`, { method: 'POST',
        headers: { 'content-type': 'application/octet-stream', 'x-movie-name': name },
        body: bytes });
      if (res.status === 413) { this._field.value = ''; this._setStatus(localizer.translate('share.tooLarge')); return; }
      if (!res.ok) throw new Error(`server said ${res.status}`);
      const { key } = await res.json<any>();
      this._key = key;
      this._rebuild();
      this._copyEmbedBtn.enabled = this._copyBtn.enabled = true;
      this._copyEmbedBtn.dirty(); this._copyBtn.dirty();
      telemetry.track('movie_share', { bytes: bytes.length, zipped, startPos: this._startPos, opts: this._incOpts });
    } catch (e) {
      this._field.value = '';
      this._setStatus(localizer.translate('share.failed', { err: e.message || e }));
      telemetry.track('movie_share_failed', { err: String(e.message || e).slice(0, 60) }); // dead API on a dev host is user-facing, not a bug
    }
  };
}
