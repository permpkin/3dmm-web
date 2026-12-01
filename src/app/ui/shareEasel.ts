// Share easel — the map button's panel: upload the working movie to the
// cloud (Worker + R2) for a watch.3dmm.app link, or copy the original
// ?3mm= link when the movie already lives at a URL. Cloud links are
// temporary — the worker deletes uploads after 30 days, and the dialog
// says so up front.
import { EaselView } from './easel.ts';
import { modalSlot } from './modal.ts';
import { Element } from './element.ts';
import { localizer } from '../localization.ts';
import { appState } from '../appState.ts';
import { movieDocument } from '../movieDocument.ts';
import { toastHost } from '../resources.ts';
import { TextElement, TextField } from './widgets.ts';
import { telemetry } from '../telemetry.ts';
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
 *  original link, both with copy buttons. */
export class ShareEasel extends EaselView {
  /** Open the share panel over the studio. */
  static show = () => modalSlot.open(new ShareEasel());

  constructor() {
    super();
    const movieName = appState.moviePlayer?.movie?.name || localizer.translate('doc.untitled');
    // a /dl/ source means the movie already lives at a cloud link — prefill
    // it instead of offering a duplicate upload or a fake "no expiry" link
    const cloudKey = movieDocument.lastMovieUrl &&
      new URL(movieDocument.lastMovieUrl, location.href).pathname.match(/^\/dl\/(\d{4}-[a-z0-9]{4,16})$/i)?.[1];
    const directUrl = movieDocument.lastMovieUrl && !cloudKey
      ? `${location.origin}?3mm=${encodeURIComponent(movieDocument.lastMovieUrl)}`
      : null;
    const gw = PW - 14;

    // lay content rows out first so the panel height wraps them
    const rows = [];
    rows.push({ el: new TextElement(movieName, 0, 0, gw, 16, { size: 13, align: 'left' }), pad: 4 });
    rows.push({ el: new CatRow('shareCloud', 0, 0, gw), pad: 2 });
    rows.push({ el: new WrapText(localizer.translate('share.cloudDesc'), 0, 0, gw), pad: 4 });
    this._saveBtn = new TextButton(localizer.translate('share.save'), 0, 0, 110, 22, () => this._doShare());
    rows.push({ el: this._saveBtn, pad: 6 });
    this._status = new TextElement('', 0, 0, gw, 13, { size: 9, color: '#e8a0a0', align: 'left', bold: false });
    rows.push({ el: this._status, pad: 0 });
    this._cloudRow = new LinkRow(0, 0, gw, cloudKey ? `${SHARE_BASE}/${cloudKey}` : '');
    this._cloudRow.visible = !!cloudKey;
    if (cloudKey) { this._saveBtn.visible = false; this._saveBtn.pickable = false; }
    rows.push({ el: this._cloudRow, pad: 2 });
    rows.push({ el: new WrapText(localizer.translate('share.expiry'), 0, 0, gw, { size: 9, color: '#d8a06a' }), pad: 6 });
    if (directUrl) {
      rows.push({ el: new CatRow('shareDirect', 0, 0, gw), pad: 2 });
      rows.push({ el: new WrapText(localizer.translate('share.directDesc'), 0, 0, gw), pad: 4 });
      rows.push({ el: new LinkRow(0, 0, gw, directUrl), pad: 0 });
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
  }

  /** Status line — red errors, blue progress, grey notes. */
  _setStatus = (t, color = '#e8a0a0') => { this._status.text = t; this._status.color = color; this._status.dirty(); };

  /** Save a copy to the cloud — bundle the movie (+addons) and POST it;
   *  the returned key fills the link row. */
  _doShare = async () => {
    if (this._sharing) return;
    this._sharing = true;
    this._saveBtn.enabled = false; this._saveBtn.dirty();
    this._setStatus(localizer.translate('share.saving'), '#9fc4ff');
    try {
      const { bytes, name } = movieDocument.bundleBytes();
      const res = await fetch(`${API_BASE}/api/movies`, { method: 'POST',
        headers: { 'content-type': 'application/octet-stream', 'x-movie-name': name },
        body: bytes });
      if (!res.ok) throw new Error(`server said ${res.status}`);
      const { key } = await res.json<any>();
      this._cloudRow.field.value = `${SHARE_BASE}/${key}`;
      this._cloudRow.visible = true; this._cloudRow.dirty();
      this._setStatus(localizer.translate('share.ready'), '#8f8f96');
      telemetry.track('movie_share', { bytes: bytes.length });
    } catch (e) {
      this._setStatus(localizer.translate('share.failed', { err: e.message || e }));
      telemetry.track('movie_share_failed', { err: String(e.message || e).slice(0, 60) }); // dead API on a dev host is user-facing, not a bug
    } finally {
      this._sharing = false;
      this._saveBtn.enabled = true; this._saveBtn.dirty();
    }
  };
}
