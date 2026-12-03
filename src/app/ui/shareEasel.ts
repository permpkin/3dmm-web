// Share easel — the map button's panel. Two states: nothing uploaded yet
// shows an 'upload project' button, the zip's size, and a progress bar
// while POSTing; once the worker returns a key it swaps to the link field
// + option rows + copy buttons. The key lives on movieDocument keyed to the
// doc revision — closing and reopening the easel keeps the link, and any
// edit (or a different doc) bumps the revision and reverts to upload.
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
import { turnstileToken, TURNSTILE_SITE_KEY } from '../turnstile.ts';
import { CURSORS } from './cursorManager.ts';
import { PanelPlate, TextButton, PAD, PW } from './optionsEasel.ts';

const FONT = `'Comic Sans MS', 'Comic Neue', cursive, sans-serif`;

/** Copy button — flashes green with a tick right of the label for 3s after
 *  a successful clipboard write, then paints normally again. */
class CopyButton extends TextButton {
  _flash = 0;
  /** Kick the green state; draw() reads the expiry straight off the clock. */
  flash() {
    this._flash = performance.now();
    this.dirty();
    setTimeout(() => { this._flash = 0; this.dirty(); }, 3000);
  }
  draw(ctx) {
    if (!this._flash || performance.now() - this._flash >= 3000) { super.draw(ctx); return; }
    ctx.fillStyle = '#2e4a2e'; ctx.fillRect(0, 0, this.w, this.h);
    ctx.strokeStyle = '#1c1c1e'; ctx.lineWidth = 1; ctx.strokeRect(0.5, 0.5, this.w - 1, this.h - 1);
    ctx.fillStyle = '#c8ecc8';
    ctx.font = `bold ${this.size}px ${FONT}`;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(this.text, this.w / 2, this.h / 2 + 1, this.w - 6);
    // tick just right of the measured label, clamped inside the chip
    const tw = Math.min(ctx.measureText(this.text).width, this.w - 6);
    const tx = Math.min(this.w / 2 + tw / 2 + 7, this.w - 11), ty = this.h / 2;
    ctx.strokeStyle = '#8fd88f'; ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.moveTo(tx, ty); ctx.lineTo(tx + 3, ty + 3); ctx.lineTo(tx + 8, ty - 4); ctx.stroke();
  }
}
// VITE_SHARE_* overrides only apply in dev builds (vite dev / --mode development)
// — a production build always uses the real hosts, so dev vars in .env can
// never leak into the deployed bundle.
const DEV = !!(import.meta as any).env?.DEV;
const SHARE_BASE = DEV ? ((import.meta as any).env?.VITE_SHARE_BASE || (typeof location !== 'undefined' ? location.origin : '')) : 'https://watch.3dmm.app'; // dev links stay on the dev origin — local keys only exist in local R2
const API_BASE = DEV ? ((import.meta as any).env?.VITE_SHARE_API ?? '') : 'https://api.3dmm.app'; // dev falls back to the vite proxy; prod talks to the api subdomain
const MAX_MB = 5; // the worker's upload cap — refuse before POSTing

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

/** Sunken track + fill — `value` 0..1. */
class ProgressBar extends Element {
  constructor(x, y, w, h = 12) { super(x, y, w, h); this.value = 0; this.pickable = false; }
  /** Paint the track and the fill. */
  draw(ctx) {
    ctx.fillStyle = '#161617'; ctx.fillRect(0, 0, this.w, this.h);
    ctx.strokeStyle = '#6a6a72'; ctx.lineWidth = 1; ctx.strokeRect(0.5, 0.5, this.w - 1, this.h - 1);
    if (this.value > 0) { ctx.fillStyle = '#7db4ff'; ctx.fillRect(2, 2, Math.max(0, (this.w - 4) * Math.min(1, this.value)), this.h - 4); }
  }
}

/** The share easel — upload button/progress, or the generated link with
 *  option rows and copy buttons once a key exists for this doc revision. */
export class ShareEasel extends EaselView {
  /** Open the share panel over the studio. */
  static show = () => modalSlot.open(new ShareEasel());

  /** A link exists and the doc hasn't changed since it was made. */
  get _linked() { return !!this._key; }

  constructor() {
    super();
    // the key survives only while the doc revision it was uploaded at stands
    this._key = movieDocument.shareRev === movieDocument.revision ? movieDocument.shareKey : null;
    const gw = PW - 14;
    this._uploading = false;
    this._startPos = false; this._incOpts = true; this._more = false; // graphics flags ride the link by default

    // the upload payload — precomputed so the size line is honest; also
    // what _doShare actually POSTs (addons the movie uses, always a zip)
    try { this._bundle = movieDocument.bundleBytes(true, true); }
    catch { this._bundle = null; }
    const mb = this._bundle ? (this._bundle.bytes.length / (1024 * 1024)).toFixed(1) : '?';

    // current play position — the start-at option's default target
    const mp = appState.moviePlayer;
    this._scene = mp?.sceneIndex ?? 0;
    this._frame = mp?.scene ? (mp.frame - mp.scene.nfrmFirst + 1) : 1;

    this._field = new TextField(0, 0, gw, 22);
    this._field.font = `10px ${FONT}`;
    this._status = new TextElement('', 0, 0, gw, 13, { size: 9, color: '#e8a0a0', align: 'center', bold: false });
    this._uploadBtn = new TextButton(localizer.translate('share.upload'), 0, 0, 190, 22, () => this._doShare());
    this._uploadBtn.enabled = !!this._bundle;
    this._bar = new ProgressBar(0, 0, gw, 12);
    // copy buttons sit side by side — the embed variant bakes ?mode=embed
    const btnRow = new Element(0, 0, gw, 22); btnRow.pickable = false;
    const bw = Math.floor((gw - 26) / 2);
    this._copyEmbedBtn = new CopyButton(localizer.translate('share.copyEmbed'), 0, 0, bw, 22, () => this._copy(true));
    this._copyBtn = new CopyButton(localizer.translate('share.copyLink'), bw + 26, 0, bw, 22, () => this._copy(false));
    btnRow.add(this._copyEmbedBtn);
    btnRow.add(new TextElement(localizer.translate('share.or'), bw, 0, 26, 22, { size: 10, align: 'center' }));
    btnRow.add(this._copyBtn);

    const row = (el, pad, when = null) => ({ el, pad, when });
    this._rows = [
      row(this._uploadBtn, 4, () => !this._linked && !this._uploading),
      row(this._bar, 4, () => this._uploading),
      row(new TextElement(localizer.translate('share.size', { mb }), 0, 0, gw, 13, { size: 9, align: 'center', bold: false, color: '#8f8f96' }), 4, () => !this._linked),
      row(this._field, 6, () => this._linked),
      row(new TextLink(localizer.translate('share.more'), 0, 0, gw, 16, () => { this._more = !this._more; this._relayout(); }), 0, () => this._linked),
      row(new CheckRow(localizer.translate('share.startAt', { scene: this._scene + 1, frame: this._frame }), 0, 0, gw, false, (v) => { this._startPos = v; this._rebuild(); }), 0, () => this._linked && this._more),
      row(new CheckRow(localizer.translate('share.incOpts'), 0, 0, gw, true, (v) => { this._incOpts = v; this._rebuild(); }), 6, () => this._linked && this._more),
      row(btnRow, 4, () => this._linked),
      row(this._status, 0, () => !!this._status.text),
      row(new WrapText(localizer.translate('share.expiry'), 0, 0, gw, { size: 9, color: '#d8a06a' }), 0),
    ];

    this._plate = new PanelPlate(0, 0, PW, 40, localizer.translate('share.title'));
    this._closeBtn = new TextButton('×', 0, 0, 20, 20, modalSlot.close, { size: 12 });
    this._group = new Element(0, 0, gw, 0); this._group.pickable = false;
    for (const r of this._rows) this._group.add(r.el);
    this.add(this._plate); this.add(this._closeBtn); this.add(this._group);
    this._relayout();
    this._rebuild(); // fills the field when a key is prefilled
  }

  /** Restack the visible rows and re-fit the plate around them — state
   *  swaps, the options toggle, and late-arriving status text resize it. */
  _relayout = () => {
    let y = 0;
    for (const r of this._rows) {
      r.el.visible = !r.when || r.when();
      if (r.el.visible) { r.el.y = y; y += r.el.h + r.pad; }
    }
    this._uploadBtn.x = (this._group.w - this._uploadBtn.w) / 2; // centered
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

  /** Copy the share link — `embed` copies an iframe snippet with the
   *  ?mode=embed link as its src. Clipboard API first, selection fallback. */
  _copy = (embed) => {
    if (!this._key) return;
    const url = `${SHARE_BASE}/${this._key}${this._params(embed)}`;
    const text = embed ? `<iframe src="${url}" width="640" height="360" frameborder="0"></iframe>` : url;
    const sel = () => { this._field.anchor = 0; this._field.caret = url.length; this._field.dirty(); };
    const btn = embed ? this._copyEmbedBtn : this._copyBtn;
    if (!navigator.clipboard) { sel(); toastHost.show(localizer.translate('share.copyManual')); return; }
    navigator.clipboard.writeText(text).then(
      () => { btn.flash(); toastHost.show(localizer.translate('share.copied')); },
      () => { sel(); toastHost.show(localizer.translate('share.copyManual')); });
  };

  /** Upload the precomputed zip — XHR so upload progress can drive the bar.
   *  The returned key fills the field, swaps states, and pins itself to the
   *  current doc revision so edits invalidate it. */
  _doShare = () => {
    if (this._uploading || !this._bundle) return;
    const { bytes, name, zipped } = this._bundle;
    if (bytes.length > MAX_MB * 1024 * 1024) { this._setStatus(localizer.translate('share.tooLarge')); return; }
    this._uploading = true; this._bar.value = 0; this._relayout();
    const begin = (token) => {
    const done = (err) => {
      this._uploading = false;
      if (err) { this._setStatus(err); this._relayout(); return; }
      this._relayout();
    };
    const xhr = new XMLHttpRequest();
    xhr.open('POST', `${API_BASE}/upload`);
    xhr.setRequestHeader('content-type', 'application/octet-stream');
    xhr.setRequestHeader('x-movie-name', name);
    if (token) xhr.setRequestHeader('cf-turnstile-response', token);
    xhr.upload.onprogress = (e) => { if (e.lengthComputable) { this._bar.value = e.loaded / e.total; this._bar.dirty(); } };
    xhr.onload = () => {
      try {
        if (xhr.status === 413) { done(localizer.translate('share.tooLarge')); telemetry.track('movie_share_failed', { err: 'too_large', bytes: bytes.length }); return; }
        if (xhr.status === 429) { // per-IP limits — 'limit' = 5/day, 'busy' = upload already in flight
          const why = JSON.parse(xhr.responseText || '{}').error;
          done(localizer.translate(why === 'busy' ? 'share.busy' : 'share.dailyLimit'));
          telemetry.track('movie_share_failed', { err: why || 'limit' });
          return;
        }
        if (xhr.status === 403) { done(localizer.translate('share.botCheck')); telemetry.track('movie_share_failed', { err: 'turnstile' }); return; }
        if (xhr.status !== 200) throw new Error(`server said ${xhr.status}`);
        const { key } = JSON.parse(xhr.responseText);
        this._key = key;
        movieDocument.shareKey = key; movieDocument.shareRev = movieDocument.revision;
        this._rebuild();
        telemetry.track('movie_share', { bytes: bytes.length, zipped, startPos: this._startPos, opts: this._incOpts });
        done(null);
      } catch (e) {
        done(localizer.translate('share.failed', { err: e.message || e }));
        telemetry.track('movie_share_failed', { err: String(e.message || e).slice(0, 60) }); // dead API on a dev host is user-facing, not a bug
      }
    };
    xhr.onerror = () => { done(localizer.translate('share.failed', { err: 'network' })); telemetry.track('movie_share_failed', { err: 'network' }); };
    xhr.send(bytes);
    };
    if (TURNSTILE_SITE_KEY) { // invisible bot check before the bytes go up — failure keeps the upload button live
      turnstileToken('share').then(begin, (e) => { this._uploading = false; this._setStatus(localizer.translate('share.botCheckFailed', { err: e.message || e })); this._relayout(); });
    } else begin(null);
  };
}
