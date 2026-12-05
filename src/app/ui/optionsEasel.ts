// Settings easel — the in-canvas replacement for the old DOM options dialog,
// drawn in the device-picker panel style: a beveled plate with a title strip,
// a tab row, and tab-scoped content. 'graphics' holds the render options
// (apply live — OK/Esc just close, no revert), 'addons' manages asset packs
// and .vxp expansions (import/enable/disable/remove, dependency-gated), and
// 'about' shows the app name/version + links.
import { EaselView } from './easel.ts';
import { modalSlot } from './modal.ts';
import { Element } from './element.ts';
import { localizer } from '../localization.ts';
import { renderOptions, RENDER_OPTION_DEFS } from '../renderOptions.ts';
import { appState } from '../appState.ts';
import { playbackLoop } from '../playbackLoop.ts';
import { CURSORS } from './cursorManager.ts';
import { expansionPacks, AddonImportError } from '../expansionPacks.ts';
import { toastHost } from '../resources.ts';
import { TextLink, TextElement, TextField } from './widgets.ts';
import { telemetry } from '../telemetry.ts';
import { version } from '../../../package.json';

export const PW = 380, ROW_H = 19, CAT_H = 15;
/** Inner left/right inset for tab-view content (rows, fields, rules). */
export const PAD = 2;
const TABS = ['addons', 'graphics', 'info'];
const REPO = 'https://github.com/permpkin/3dmm-web';

/** opt.* label key — selfShadowOp's string lives under 'shadowOpacity'. */
const labelKey = (key) => 'opt.' + (key === 'selfShadowOp' ? 'shadowOpacity' : key);

/** Push an option change live — persist, renderer, repaint (the DOM
 *  panel's identical fan-out). */
const apply = (key, v) => {
  renderOptions[key] = v;
  localStorage.setItem('opts3dmm', JSON.stringify(renderOptions));
  appState.sceneRenderer.setOpts(renderOptions);
  playbackLoop.drawFrame();
};

/** Panel background — the picker plate: dark fill, outer shadow + inner
 *  highlight, and a title strip. */
export class PanelPlate extends Element {
  constructor(x, y, w, h, title) {
    super(x, y, w, h);
    this.title = title; this.pickable = true;
    this.cursor = { css: 'grab' }; // only the title strip is hit-testable — see hitTest
  }
  /** The plate itself is invisible to the pointer except on the title strip
   *  (top 34px) — everything else falls through to the controls/behind. */
  hitTest(px, py) {
    if (!this.visible) return null;
    const lx = px - this.x, ly = py - this.y;
    return lx >= 0 && ly >= 0 && lx < this.w && ly < 34 ? this : null;
  }
  /** Start a title-strip drag. */
  onPointerDown(p) { this._dragAt = [p.x, p.y]; return true; }
  /** Drag the whole window — every sibling moves together since easel
   *  layouts bake absolute positions into each child. */
  onPointerMove(p) {
    if (!this._dragAt) return;
    const dx = p.x - this._dragAt[0], dy = p.y - this._dragAt[1];
    this._dragAt = [p.x, p.y];
    const nx = Math.max(0, Math.min(640 - this.w, this.x + dx)); // the window stays fully on-canvas
    const ny = Math.max(0, Math.min(480 - this.h, this.y + dy));
    const mx = nx - this.x, my = ny - this.y;
    if (!mx && !my) return;
    for (const c of this.parent?.children || []) { c.x += mx; c.y += my; }
    this.root?.invalidate(); // everything moved — full repaint
  }
  /** End the drag. */
  onPointerUp() { this._dragAt = null; }
  /** Paint the plate: drop shadow, beveled frame, title. */
  draw(ctx) {
    const { w, h } = this;
    ctx.fillStyle = '#141414'; ctx.fillRect(2, 3, w, h);           // drop shadow
    ctx.fillStyle = '#3a3a3e'; ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = '#0d0d0d'; ctx.lineWidth = 2; ctx.strokeRect(1, 1, w - 2, h - 2);
    ctx.strokeStyle = '#5c5c62'; ctx.beginPath();
    ctx.moveTo(3, h - 4); ctx.lineTo(3, 3); ctx.lineTo(w - 4, 3); ctx.stroke();
    // title strip
    ctx.fillStyle = '#26262a'; ctx.fillRect(6, 6, w - 12, 26);
    ctx.strokeStyle = '#1a1a1c'; ctx.lineWidth = 1; ctx.strokeRect(6.5, 6.5, w - 13, 25);
    ctx.fillStyle = '#d8d8dc';
    ctx.font = `bold 13px 'Comic Sans MS', 'Comic Neue', cursive, sans-serif`;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(this.title, w / 2, 19);
  }
}

/** Tab chip — a raised/sunken strip in the title's tab row; click switches. */
class TabChip extends Element {
  constructor(tab, x, y, w, h, onClick) {
    super(x, y, w, h);
    this.tab = tab; this.action = onClick; this.active = false; this.hover = false;
    this.cursor = CURSORS.pointer;
  }
  /** Paint the chip — active reads raised+lit, hover brightens, inactive dims. */
  draw(ctx) {
    ctx.fillStyle = this.active ? '#4a4a50' : this.hover ? '#424248' : '#2e2e32';
    ctx.fillRect(0, 0, this.w, this.h);
    ctx.strokeStyle = this.active ? '#8f8f96' : '#1c1c1e';
    ctx.lineWidth = 1; ctx.strokeRect(0.5, 0.5, this.w - 1, this.h - 1);
    ctx.fillStyle = this.active ? '#e8e8ec' : '#9f9fa6';
    ctx.font = `bold 11px 'Comic Sans MS', 'Comic Neue', cursive, sans-serif`;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(localizer.translate('opt.tab' + this.tab[0].toUpperCase() + this.tab.slice(1)), this.w / 2, this.h / 2 + 1);
  }
  onPointerEnter() { this.hover = true; this.dirty(); }
  onPointerLeave() { this.hover = false; this.dirty(); }
  onClick() { this.action(); }
}

/** Text action button — the same beveled chip style as TabChip but for
 *  actions (import, on/off toggle, remove). */
export class TextButton extends Element {
  constructor(text, x, y, w, h, onClick, { size = 11, color = '#d8d8dc' } = {}) {
    super(x, y, w, h);
    this.text = text; this.action = onClick; this.size = size; this.color = color;
    this.cursor = CURSORS.pointer; this.hover = false; this.enabled = true;
  }
  /** Paint the chip + centered label. */
  draw(ctx) {
    ctx.fillStyle = this.enabled ? (this.hover ? '#4a4a50' : '#3c3c40') : '#2a2a2e';
    ctx.fillRect(0, 0, this.w, this.h);
    ctx.strokeStyle = '#1c1c1e'; ctx.lineWidth = 1; ctx.strokeRect(0.5, 0.5, this.w - 1, this.h - 1);
    ctx.fillStyle = this.enabled ? this.color : '#6a6a72';
    ctx.font = `bold ${this.size}px 'Comic Sans MS', 'Comic Neue', cursive, sans-serif`;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(this.text, this.w / 2, this.h / 2 + 1, this.w - 6);
  }
  onPointerEnter() { this.hover = true; this.dirty(); }
  onPointerLeave() { this.hover = false; this.dirty(); }
  /** Consume the click — buttons never bubble into a parent's onClick
   *  (AddonRow's name expands on click). */
  onClick() { if (this.enabled) this.action(); return true; }
}

/** Category header — dimmed small-caps text, not interactive. */
export class CatRow extends Element {
  constructor(cat, x, y, w) { super(x, y, w, CAT_H); this.cat = cat; this.pickable = false; }
  /** Paint the label. */
  draw(ctx) {
    ctx.fillStyle = '#8f8f96'; ctx.font = `9px 'Comic Sans MS', 'Comic Neue', cursive, sans-serif`;
    ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
    ctx.fillText(localizer.translate('opt.' + this.cat).toUpperCase(), PAD, this.h / 2 + 1, this.w - PAD * 2);
    ctx.strokeStyle = '#2c2c30'; ctx.beginPath();
    ctx.moveTo(PAD, this.h - 0.5); ctx.lineTo(this.w - PAD, this.h - 0.5); ctx.stroke();
  }
}

/** Shared row drawing — hover strip + dimmed-disabled handling. */
class OptRow extends Element {
  constructor(x, y, w, enabled = () => true) {
    super(x, y, w, ROW_H);
    this.cursor = CURSORS.pointer; this.hover = false; this.enabled = enabled;
  }
  /** Paint the hover strip; subclasses draw content via `_content`. */
  draw(ctx) {
    if (this.hover && this.enabled()) { ctx.fillStyle = '#4a4a50'; ctx.fillRect(0, 0, this.w, this.h); }
    ctx.save();
    if (!this.enabled()) ctx.globalAlpha = 0.4;
    this._content(ctx);
    ctx.restore();
  }
  onPointerEnter() { this.hover = true; this.dirty(); }
  onPointerLeave() { this.hover = false; this.dirty(); }
}

/** Checkbox row — sunken box + fill + label; click toggles. */
class OptCheck extends OptRow {
  constructor(key, x, y, w, indent = 0, enabled?) {
    super(x, y, w, enabled);
    this.key = key; this.indent = indent;
  }
  /** Paint the box, the check fill, and the translated label. */
  _content(ctx) {
    const on = !!renderOptions[this.key], bx = PAD + this.indent;
    ctx.fillStyle = '#161617'; ctx.fillRect(bx, 4, 11, 11);
    ctx.strokeStyle = '#6a6a72'; ctx.lineWidth = 1; ctx.strokeRect(bx + 0.5, 4.5, 10, 10);
    if (on) { ctx.fillStyle = '#7db4ff'; ctx.fillRect(bx + 2, 6, 7, 7); }
    ctx.fillStyle = '#d8d8dc'; ctx.font = `12px 'Comic Sans MS', 'Comic Neue', cursive, sans-serif`;
    ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
    ctx.fillText(localizer.translate(labelKey(this.key)), bx + 17, this.h / 2 + 1, this.w - bx - 20);
  }
  onClick() { if (!this.enabled()) return; apply(this.key, !renderOptions[this.key]); this.dirty(); }
}

/** Slider row — label + sunken track + raised thumb; drag maps 0..1 →
 *  min..max percent (values store as fractions like the DOM panel). */
class OptSlider extends OptRow {
  constructor(key, min, max, x, y, w, indent = 0, enabled?) {
    super(x, y, w, enabled);
    this.key = key; this.min = min; this.max = max; this.indent = indent;
    this._drag = false;
  }
  /** The track's left edge and width. */
  get tx() { return 118 + this.indent; }
  get tw() { return this.w - this.tx - PAD; }
  /** Paint label, current %, track, and thumb at the option's fraction. */
  _content(ctx) {
    const f = Math.max(0, Math.min(1, renderOptions[this.key] * 100 / (this.max - this.min) - this.min / (this.max - this.min)));
    ctx.fillStyle = '#d8d8dc'; ctx.font = `11px 'Comic Sans MS', 'Comic Neue', cursive, sans-serif`;
    ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
    ctx.fillText(localizer.translate(labelKey(this.key)), PAD + this.indent, this.h / 2 + 1, this.tx - 12 - this.indent);
    ctx.textAlign = 'right';
    ctx.fillText(Math.round(renderOptions[this.key] * 100) + '%', this.tx - 6, this.h / 2 + 1);
    const ty = (this.h - 10) / 2;
    ctx.fillStyle = '#161617'; ctx.fillRect(this.tx, ty, this.tw, 10);
    ctx.strokeStyle = '#6a6a72'; ctx.strokeRect(this.tx + 0.5, ty + 0.5, this.tw - 1, 9);
    const cx = this.tx + f * (this.tw - 10);
    ctx.fillStyle = '#8a8a92'; ctx.fillRect(cx, ty + 1, 9, 8);
    ctx.strokeStyle = '#c8c8ce'; ctx.strokeRect(cx + 0.5, ty + 1.5, 8, 7);
  }
  onPointerDown(p) { if (this.enabled()) { this._drag = true; this._move(p); } return true; }
  onPointerMove(p) { if (this._drag) this._move(p); }
  onPointerUp() { this._drag = false; }
  /** Map a view-space x to the percent range and apply it. */
  _move(p) {
    const f = Math.max(0, Math.min(1, (p.x - (this.abs()[0] + this.tx) - 5) / (this.tw - 10)));
    apply(this.key, (this.min + f * (this.max - this.min)) / 100);
    this.dirty();
  }
}

/** One option inside a DropMenu — hover strip + 'current' highlight. */
class DropItem extends Element {
  constructor(menu, v, label, x, y, w) {
    super(x, y, w, 18);
    this.v = v; this.label = label; this.menu = menu;
    this.cursor = CURSORS.pointer; this.hover = false;
  }
  /** Paint hover strip + label (current pick reads accent). */
  draw(ctx) {
    if (this.hover) { ctx.fillStyle = '#4a4a50'; ctx.fillRect(0, 0, this.w, this.h); }
    ctx.font = `11px 'Comic Sans MS', 'Comic Neue', cursive, sans-serif`; ctx.textBaseline = 'middle';
    ctx.fillStyle = this.v === this.menu.cur ? '#9fc4ff' : '#d8d8dc';
    ctx.textAlign = 'left';
    ctx.fillText(this.label, 8, this.h / 2 + 1, this.w - 12);
  }
  onPointerEnter() { this.hover = true; this.dirty(); }
  onPointerLeave() { this.hover = false; this.dirty(); }
  onClick() { this.menu.pick(this.v); }
}

/** Popup option list opened by a SelectRow — added directly to the easel so
 *  it overlays all tab content. */
class DropMenu extends Element {
  constructor(easel, opts, cur, onPick, x, y, w) {
    super(x, y, w, opts.length * 18 + 4);
    this.easel = easel; this.cur = cur; this.onPick = onPick;
    opts.forEach(([v, l], i) => this.add(new DropItem(this, v, localizer.translate(l), 2, 2 + i * 18, w - 4)));
  }
  /** Paint the sunken plate. */
  draw(ctx) {
    ctx.fillStyle = '#26262a'; ctx.fillRect(0, 0, this.w, this.h);
    ctx.strokeStyle = '#1c1c1e'; ctx.lineWidth = 1; ctx.strokeRect(0.5, 0.5, this.w - 1, this.h - 1);
    ctx.strokeStyle = '#5c5c62'; ctx.beginPath(); ctx.moveTo(1.5, this.h - 2); ctx.lineTo(1.5, 1.5); ctx.lineTo(this.w - 2, 1.5); ctx.stroke();
  }
  /** Pick — fires the callback then the easel closes the popup. */
  pick(v) { this.onPick(v); this.easel._closeDrop(); }
}

/** Invisible full-view catcher behind a DropMenu — a click anywhere outside
 *  the menu closes it without triggering what's underneath. */
class DropBackdrop extends Element {
  constructor(easel) { super(0, 0, 640, 480); this.easel = easel; }
  onPointerDown() { this.easel._closeDrop(); return true; }
}

/** Select row — label + a sunken value field with a ▼; click opens a real
 *  dropdown list of the options (get/set bound, like FieldCycle was). */
class SelectRow extends OptRow {
  constructor(easel, label, get, set, opts, x, y, w, indent = 0, enabled?) {
    super(x, y, w, enabled);
    this.easel = easel; this.label = label; this.get = get; this.set = set;
    this.opts = opts; this.indent = indent;
  }
  /** The value field's left edge / width — the dropdown anchors to it. */
  get fx() { return 118 + this.indent; }
  get fw() { return this.w - this.fx - PAD; }
  /** Paint the label, the sunken field, current value, and ▼. */
  _content(ctx) {
    const cur = this.opts.find(([v]) => String(v) === String(this.get())) || this.opts[0];
    ctx.font = `11px 'Comic Sans MS', 'Comic Neue', cursive, sans-serif`; ctx.textBaseline = 'middle';
    ctx.fillStyle = '#d8d8dc'; ctx.textAlign = 'left';
    ctx.fillText(this.label, PAD + this.indent, this.h / 2 + 1, this.fx - 14 - this.indent);
    const fy = (this.h - 14) / 2;
    ctx.fillStyle = '#161617'; ctx.fillRect(this.fx, fy, this.fw, 14);
    ctx.strokeStyle = '#6a6a72'; ctx.lineWidth = 1; ctx.strokeRect(this.fx + 0.5, fy + 0.5, this.fw - 1, 13);
    ctx.fillStyle = '#9fc4ff';
    ctx.fillText(localizer.translate(cur[1]), this.fx + 5, this.h / 2 + 1, this.fw - 22);
    ctx.textAlign = 'right';
    ctx.fillText('▼', this.fx + this.fw - 5, this.h / 2 + 1);
  }
  /** Open the dropdown anchored to the value field. */
  onClick() {
    if (!this.enabled()) return;
    const [ax, ay] = this.abs();
    this.easel._openDrop(this.opts, this.get(), (v) => { this.set(v); this.dirty(); }, ax + this.fx, ay, this.h, this.fw);
  }
}

/** Row/toggle color by state — green active, light grey inactive, red error. */
const addonStateColor = (a) => a.failed ? '#d88' : a.enabled ? '#7dc97d' : '#b8b8c0';

/** Byte count for the detail line — B under a KB, KB under a MB. */
const fmtBytes = (n) => n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : n >= 1024 ? `${Math.round(n / 1024)} KB` : `${n} B`;

/** Spec's filename (last path segment, query/hash stripped) for the detail
 *  line — the row's title shows the mod's extInfo name instead. */
const addonSpecFile = (spec) =>
  decodeURIComponent((spec.split(/[?#]/)[0].replace(/\/+$/, '').split('/').pop()) || spec);

/** Extra height an expanded addon row's detail block adds under the row. */
const DETAIL_H = 56;

/** Clipped scrolling group — children live on `content` (translated by
 *  -scrollY); painting and hit-testing are bounded to the list rect, wheel
 *  scrolls, and `bar` is the draggable scrollbar on the right edge. */
export class ScrollList extends Element {
  constructor(x, y, w, h) {
    super(x, y, w, h);
    this.scrollY = 0;
    this.content = new Element(0, 0, w, h); this.content.pickable = false;
    this.bar = new Scrollbar(this);
    this.add(this.content); this.add(this.bar);
  }
  /** Bottom of the content rows. */
  get contentH() { return this.content.children.reduce((m, c) => Math.max(m, c.y + c.h), 0); }
  /** Scrollable range — a small tail pad keeps the last row off the edge. */
  get maxScroll() { return Math.max(0, this.contentH - this.h + 4); }
  /** Clamp + apply a scroll offset; keeps `bar.visible` synced. */
  scrollTo(y) {
    this.scrollY = Math.max(0, Math.min(this.maxScroll, y));
    this.content.y = -this.scrollY;
    this.bar.visible = this.maxScroll > 0;
    this.dirty();
  }
  onWheel(p) { if (!this.maxScroll) return false; this.scrollTo(this.scrollY + p.dy); return true; }
  /** Paint children clipped to the list rect. */
  paintTree(ctx) {
    if (!this.visible || this.opacity <= 0) return;
    ctx.save(); ctx.translate(this.x, this.y);
    if (this.opacity < 1) ctx.globalAlpha *= this.opacity;
    ctx.beginPath(); ctx.rect(0, 0, this.w, this.h); ctx.clip();
    this.draw(ctx);
    for (const c of this.children) c.paintTree(ctx);
    ctx.restore();
  }
  /** Children outside the clip can't be hit — pointer coords already map
   *  through content.y, so only the rect bound needs checking. */
  hitTest(px, py) {
    if (!this.visible) return null;
    const lx = px - this.x, ly = py - this.y;
    if (lx < 0 || ly < 0 || lx >= this.w || ly >= this.h) return null;
    for (let i = this.children.length - 1; i >= 0; i--) {
      const hit = this.children[i].hitTest(lx, ly);
      if (hit) return hit;
    }
    return this.pickable ? this : null; // empty area catches wheel via bubbling
  }
}

/** Vertical scrollbar for a ScrollList — track + proportional thumb; drag
 *  the thumb or click the track to page. */
class Scrollbar extends Element {
  constructor(list) {
    super(list.w - 10, 0, 10, list.h);
    this.list = list; this._grab = null; this.cursor = CURSORS.pointer;
  }
  /** [top, height] of the thumb, or null when nothing to scroll. */
  _thumb() {
    const ms = this.list.maxScroll;
    if (ms <= 0) return null;
    const th = Math.max(14, this.h * this.h / (this.list.contentH + 4));
    return [this.list.scrollY / ms * (this.h - th), th];
  }
  /** Paint the track and thumb. */
  draw(ctx) {
    ctx.fillStyle = '#161617'; ctx.fillRect(0, 0, this.w, this.h);
    const t = this._thumb();
    if (t) {
      ctx.fillStyle = this._grab !== null ? '#5a5a62' : '#3c3c40';
      ctx.fillRect(1, t[0], this.w - 2, t[1]);
      ctx.strokeStyle = '#6a6a72'; ctx.lineWidth = 1; ctx.strokeRect(1.5, t[0] + 0.5, this.w - 3, t[1] - 1);
    }
  }
  onPointerDown(e) {
    const t = this._thumb();
    if (!t) return true;
    const [ax, ay] = this.abs(), ey = e.y - ay;
    if (ey >= t[0] && ey < t[0] + t[1]) this._grab = ey - t[0]; // drag the thumb
    else this.list.scrollTo(this.list.scrollY + (ey < t[0] ? -1 : 1) * this.h * 0.9); // page the track
    this.dirty();
    return true;
  }
  onPointerMove(e) {
    if (this._grab === null) return;
    const t = this._thumb(); if (!t) return;
    const ey = e.y - this.abs()[1];
    this.list.scrollTo((ey - this._grab) / (this.h - t[1]) * this.list.maxScroll);
    this.dirty();
  }
  onPointerUp() { this._grab = null; this.dirty(); }
}

/** Addon list row — a remove '×' then name + type badge on the left, an
 *  on/off toggle on the right. Bundled addons (the public/packages/ defaults)
 *  get no '×' — their specs re-register every boot, so remove can't stick.
 *  Status reflects enabled/failed/loading. */
class AddonRow extends OptRow {
  constructor(addon, easel, x, y, w) {
    super(x, y, w, () => true);
    this.addon = addon; this.easel = easel;
    this.bundled = addon.source === 'bundled';
    if (easel._expanded.has(addon)) {
      this.h = ROW_H + DETAIL_H;
      // usage text — deps walk is only worth it for the rows that show it
      const deps = expansionPacks.dependencies(addon);
      this._useText = deps.length
        ? localizer.translate('addon.usedIn', { where: deps.map((d) => (d.scene ? localizer.translate('addon.depScene', { scene: d.scene }) : localizer.translate('addon.depRollcall')) + (d.actor ? ` — ${d.actor}` : '')).join(', ') })
        : localizer.translate('addon.unused');
    }
    const stateColor = addonStateColor(addon);
    const label = addon.failed ? '!' : addon.enabled ? localizer.translate('addon.uninstall') : localizer.translate('addon.install');
    addon._row = this; // progress ticks dirty this row while installing
    if (!addon.loading) {
      if (!this.bundled) this.add(new TextButton('×', PAD, 1, 20, 17, () => easel.tryRemove(addon), { size: 12 }));
      this.add(new TextButton(label, w - 62 - PAD, 1, 62, 17, () => easel.tryToggle(addon), { size: 10, color: stateColor }));
    }
  }
  /** Click the name/row — toggles the detail block (children's buttons
   *  consume their own clicks first). */
  onClick() { this.easel.toggleExpand(this.addon); }
  /** Paint the name (offset past the '×'), type badge, and — when expanded —
   *  the detail block: filename · type · source · size, description, usage. */
  _content(ctx) {
    const a = this.addon;
    const open = this.h > ROW_H;
    // collapsed rows carry the pack's cfg version; expanded rows drop it —
    // the detail line already shows filename·type·source
    const badge = open ? '' : (a.ver || '0.0?');
    ctx.font = `9px 'Comic Sans MS', 'Comic Neue', cursive, sans-serif`;
    const bx = this.w - 68 - PAD - (badge ? ctx.measureText(badge).width : 0); // badge right-aligns 6px left of the toggle
    const nx = this.bundled ? PAD : PAD + 24;
    ctx.font = `12px 'Comic Sans MS', 'Comic Neue', cursive, sans-serif`; ctx.textBaseline = 'middle';
    ctx.fillStyle = addonStateColor(a);
    ctx.textAlign = 'left';
    ctx.fillText(a.name, nx, ROW_H / 2 + 1, bx - nx - 20); // 14px slot reserved for the chevron
    const nameW = Math.min(ctx.measureText(a.name).width, bx - nx - 20);
    ctx.fillStyle = '#6f6f78'; ctx.font = `9px 'Comic Sans MS', 'Comic Neue', cursive, sans-serif`;
    ctx.fillText(open ? '▲' : '▼', nx + nameW + 5, ROW_H / 2 + 1);
    ctx.textAlign = 'right';
    if (a.loading) {
      // installing — the buttons are gone; show the percent + a strip along
      // the row's bottom edge, ticked dirty by tryToggle's progress callback
      ctx.fillStyle = '#9fc4ff';
      ctx.fillText(`${Math.round((a.progress || 0) * 100)}%`, this.w - PAD, ROW_H / 2 + 1);
      ctx.fillRect(0, this.h - 2, this.w * (a.progress || 0), 2);
    } else if (badge) ctx.fillText(badge, this.w - 68 - PAD, ROW_H / 2 + 1);
    if (!open) return;
    const dw = this.w - PAD * 2 - 12;
    ctx.textAlign = 'left';
    const size = a.bytes != null ? ` · ${fmtBytes(a.bytes)}` : '';
    ctx.fillStyle = '#8f8f96';
    ctx.fillText(`${a.file || addonSpecFile(a.spec)} · ${a.type} · ${a.source}${size}${a.ver ? ` · v${a.ver}` : ''}`, nx, ROW_H + 9, dw);
    ctx.fillStyle = '#6f6f78'; ctx.font = `italic 9px 'Comic Sans MS', 'Comic Neue', cursive, sans-serif`;
    ctx.fillText(a.desc || localizer.translate('addon.noDesc'), nx, ROW_H + 22, dw);
    ctx.fillStyle = '#9fc4ff'; ctx.font = `9px 'Comic Sans MS', 'Comic Neue', cursive, sans-serif`;
    ctx.fillText(this._useText, nx, ROW_H + 35, dw);
    // file list — basenames only, capped (the row shows what's inside the pack)
    const files = (a.items || []).filter(Boolean).map((it) => it.base.split('/').pop());
    if (files.length) {
      ctx.fillStyle = '#6f6f78';
      ctx.fillText(localizer.translate('addon.files', { files: files.slice(0, 4).join(', ') + (files.length > 4 ? ` (+${files.length - 4})` : '') }), nx, ROW_H + 47, dw);
    }
  }
}

/** Dependency gate dialog — the movie uses this addon; block the action and
 *  list what's referencing it. */
class DepsDialog extends EaselView {
  /** Open the dependency list for `action` ('disable'|'remove'). */
  static show = (deps, action) => modalSlot.open(new DepsDialog(deps, action));
  constructor(deps, action) {
    super();
    const lines = deps.map((d) => (d.scene ? localizer.translate('addon.depScene', { scene: d.scene }) : localizer.translate('addon.depRollcall')) + (d.actor ? ` — ${d.actor}` : ''));
    const ph = 96 + lines.length * 16 + 56, px = (640 - 320) / 2, py = (480 - ph) / 2;
    this.add(new PanelPlate(px, py, 320, ph, localizer.translate('addon.inUseTitle')));
    const g = new Element(px + 16, py + 40, 288, ph - 96); g.pickable = false;
    this.add(g);
    g.add(new TextElement(localizer.translate('addon.inUseBody', { action: localizer.translate('addon.' + action) }), 0, 0, 288, 30, { size: 10, color: '#d8d8dc', align: 'left', bold: false }));
    lines.forEach((l, i) => g.add(new TextElement(l, 8, 34 + i * 16, 272, 15, { size: 10, color: '#9fc4ff', align: 'left', bold: false })));
    this.makeButton('okay', 'okayc', px + 320 - 66, py + ph - 54, 50, 48, () => OptionsEasel.show('addons'));
  }
  _onEsc = () => OptionsEasel.show('addons');
}

/** Divider rule between the inline import form and the addon list. */
export class Divider extends Element {
  constructor(y, w) { super(0, y, w, 8); this.pickable = false; }
  /** Paint the rule. */
  draw(ctx) {
    ctx.strokeStyle = '#2c2c30'; ctx.beginPath();
    ctx.moveTo(PAD, 3.5); ctx.lineTo(this.w - PAD, 3.5); ctx.stroke();
  }
}

/** Translucent drop-target shown while files are dragged over the window —
 *  a dashed accent frame + hint text covering the addons panel. */
class DropHint extends Element {
  constructor(x, y, w, h) { super(x, y, w, h); this.pickable = false; }
  /** Paint the dim + dashed frame + centered hint. */
  draw(ctx) {
    ctx.fillStyle = 'rgba(16,24,38,0.8)'; ctx.fillRect(0, 0, this.w, this.h);
    ctx.strokeStyle = '#7db4ff'; ctx.lineWidth = 2; ctx.setLineDash([6, 4]);
    ctx.strokeRect(4, 4, this.w - 8, this.h - 8); ctx.setLineDash([]);
    ctx.fillStyle = '#d8e4ff'; ctx.font = `bold 14px 'Comic Sans MS', 'Comic Neue', cursive, sans-serif`;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(localizer.translate('addon.dropHint'), this.w / 2, this.h / 2, this.w - 24);
  }
}

/** The settings easel — tabs swap which content group is visible. */
export class OptionsEasel extends EaselView {
  /** Open the settings — `tab` picks the initial page (re-openers land back
   *  on 'addons' after import/gate flows). */
  static show = (tab = 'addons') => modalSlot.open(new OptionsEasel(tab));
  /** Build the plate, tab chips, and the three content groups. */
  constructor(tab = 'addons') {
    super();
    // graphics rows counted first — the panel height follows the largest tab
    const rows = [];
    for (const [cat, defs] of RENDER_OPTION_DEFS) {
      rows.push({ cat });
      for (const [key, , kind, opts] of defs) {
        if (!key) continue;
        if (kind === 'range') rows.push({ key, slider: opts });
        else {
          rows.push({ key });
          for (const [skey, , smin, smax] of (kind || []))
            rows.push({ key: skey, sub: key, sel: smin === 'sel' ? smax : smin === undefined ? null : null, slider: smin !== undefined && smin !== 'sel' ? [smin, smax] : null, check: smin === undefined });
        }
      }
    }
    const ph = 40 + 22 + rows.length * ROW_H + 16;
    const px = Math.round((640 - PW) / 2), py = Math.round((480 - ph) / 2);
    this.add(new PanelPlate(px, py, PW, ph, localizer.translate('ui.settings')));
    // close '×' on the title strip's right end (replaces the old OK button)
    this.add(new TextButton('×', px + PW - 29, py + 9, 20, 20, modalSlot.close, { size: 12 }));
    // tab strip sits 10px in; content groups 8px left / 6px right
    this._chips = {}; this._groups = {};
    const cw = (PW - 20 - 12) / TABS.length;
    TABS.forEach((t, i) => {
      this.add(this._chips[t] = new TabChip(t, px + 10 + i * (cw + 6), py + 38, cw, 20, () => this._showTab(t)));
      const g = new Element(px + 8, py + 64, PW - 14, ph - 74); g.pickable = false;
      this.add(g); this._groups[t] = g;
    });
    this._expanded = new Set(); // addon records with the detail block open
    this._buildGraphics(this._groups.graphics, rows);
    this._buildAbout(this._groups.info);
    this._buildAddons(this._groups.addons);
    this._showTab(tab);
  }

  /** Swap the visible content group + chip states — the whole view must
   *  repaint: groups flip visibility but nothing else marks the content
   *  region dirty, so the outgoing tab's pixels would linger. */
  _showTab(t) {
    this._closeDrop();
    this._tab = t;
    for (const k of TABS) {
      this._groups[k].visible = k === t;
      this._chips[k].active = k === t; this._chips[k].dirty();
    }
    this.invalidate();
  }

  /** Open a dropdown over the field rect (fx, fy, fh) — drops below the
   *  field when it fits on-canvas, otherwise flips up so the menu's bottom
   *  edge meets the field's top. */
  _openDrop(opts, cur, onPick, fx, fy, fh, w) {
    this._closeDrop();
    const mh = opts.length * 18 + 4;
    const y = fy + fh + 2 + mh <= 470 ? fy + fh + 2 : Math.max(8, fy - 2 - mh);
    const menu = new DropMenu(this, opts, cur, onPick, fx, y, w);
    this._drop = [this.add(new DropBackdrop(this)), this.add(menu)];
    this.invalidate();
  }

  /** Close the open dropdown, if any. */
  _closeDrop() {
    if (!this._drop) return;
    for (const e of this._drop) this.remove(e);
    this._drop = null;
    this.invalidate();
  }

  // --- drag/drop --------------------------------------------------------------
  /** DOM drop listeners live only while the easel is top-level (onEnter
   *  re-fires on uncover). */
  onEnter() {
    super.onEnter();
    addEventListener('dragover', this._dragOver);
    addEventListener('dragleave', this._dragLeave);
    addEventListener('drop', this._dropFile);
  }
  onExit() {
    removeEventListener('dragover', this._dragOver);
    removeEventListener('dragleave', this._dragLeave);
    removeEventListener('drop', this._dropFile);
    this._dropGlow(false);
    super.onExit();
  }

  /** Drag over the window — accept file drops and light the target. */
  _dragOver = (e) => {
    if (!Array.from(e.dataTransfer?.types || []).includes('Files')) return;
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
    this._dropGlow(true);
  };
  /** Leaving the window (relatedTarget null) turns the highlight off. */
  _dragLeave = (e) => { if (!e.relatedTarget) this._dropGlow(false); };
  /** Drop — extract files (folders flatten via webkitGetAsEntry) and import. */
  _dropFile = (e) => {
    e.preventDefault();
    this._dropGlow(false);
    this._doDropImport(e.dataTransfer);
  };

  /** Toggle the drop-target highlight over the addons panel — dragging
   *  files jumps to the addons tab so the target reads where it lands. */
  _dropGlow(on) {
    if (on && this._tab !== 'addons') this._showTab('addons');
    if (on && !this._dropEl) {
      const g = this._groups.addons;
      this._dropEl = this.add(new DropHint(g.x, g.y, g.w, g.h));
    }
    if (this._dropEl && this._dropEl.visible !== on) { this._dropEl.visible = on; this.invalidate(); }
  }

  /** Drop payload → File[] → the shared import runner. Folder drops arrive
   *  as FileSystemEntry items; plain files fall back to dataTransfer.files. */
  _doDropImport = async (dt) => {
    if (!dt || this._importing) return;
    let files = [];
    const entries = Array.from<any>(dt.items || []).map((it) => it.webkitGetAsEntry?.()).filter(Boolean);
    if (entries.length) for (const en of entries) files.push(...await this._readEntry(en));
    else files = Array.from(dt.files || []);
    if (!files.length) return;
    this._runImport((prog) => expansionPacks.importFiles(files, prog));
  };

  /** Flatten a FileSystemEntry to File[] — directories recurse (readEntries
   *  pages ~100 entries per call, so loop until it empties). Each file gets
   *  `_rel`, its path under the dropped root, so importFiles can name the
   *  addon after the folder. */
  _readEntry = async (en, prefix = '') => {
    const rel = (prefix ? prefix + '/' : '') + en.name;
    if (en.isFile) {
      const f = await new Promise<any>((res) => en.file(res, () => res(null)));
      if (!f) return [];
      f._rel = rel;
      return [f];
    }
    if (!en.isDirectory) return [];
    const rd = en.createReader(), out = [];
    for (;;) {
      const batch = await new Promise<any[]>((res) => rd.readEntries(res, () => res([])));
      if (!batch.length) break;
      for (const e of batch) out.push(...await this._readEntry(e, rel));
    }
    return out;
  };

  // --- graphics ---------------------------------------------------------------
  /** The render-options rows (the easel's original content). */
  _buildGraphics(g, rows) {
    rows.forEach((r, i) => {
      const y = i * ROW_H;
      if (r.cat) g.add(new CatRow(r.cat, 0, y, g.w));
      else {
        const en = r.sub ? () => !!renderOptions[r.sub] : undefined;
        const ind = r.sub ? 14 : 0;
        if (r.slider) g.add(new OptSlider(r.key, r.slider[0], r.slider[1], 0, y, g.w, ind, en));
        else if (r.sel) g.add(new SelectRow(this, localizer.translate(labelKey(r.key)), () => renderOptions[r.key], (v) => apply(r.key, v),
          r.sel.map(([v, l]) => [v, 'opt.' + l]), 0, y, g.w, ind, en));
        else g.add(new OptCheck(r.key, 0, y, g.w, ind, en));
      }
    });
  }

  // --- addons -------------------------------------------------------------------
  /** Addons tab — the import form sits permanently at the top (type select,
   *  URL field, status, import) above the rebuilt list group. */
  _buildAddons(g) {
    this._addonsGroup = g;
    // import form — url + inline button; the type is inferred from the spec.
    // The controls live in their own group so _syncAddons never rebuilds
    // them mid-edit.
    const f = this._importForm = new Element(0, 0, g.w, 56);
    f.pickable = false;
    const bw = 56; // import sits on the url field's row — 2px gap
    const url = this._url = new TextField(PAD, 2, g.w - bw - PAD * 3, 22);
    url.font = `12px 'Comic Sans MS', 'Comic Neue', cursive, sans-serif`;
    url.placeholder = localizer.translate('addon.urlHint');
    url.onCommit = () => this._doImport();
    f.add(url);
    this._importBtn = new TextButton(localizer.translate('addon.doImport'), g.w - bw - PAD, 2, bw, 22, () => this._doImport());
    f.add(this._importBtn);
    this._status = new TextElement('', PAD, 30, g.w - PAD * 2, 13, { size: 9, color: '#e8a0a0', align: 'left', bold: false });
    f.add(this._status);
    f.add(this._divider = new Divider(50, g.w));
    g.add(f);
    this._listGroup = new ScrollList(0, 56, g.w, g.h - 56);
    g.add(this._listGroup);
    this._syncAddons();
  }

  /** Re-seat the divider + list under the field row: the status line's slot
   *  only exists while it has text (progress/error), so an empty status
   *  collapses the 24px gap and the list rises to fill it. */
  _layoutAddons() {
    const dy = this._status?.text ? 50 : 28;
    this._divider.y = dy;
    this._listGroup.y = dy + 6;
    this._listGroup.h = this._addonsGroup.h - this._listGroup.y;
    this._listGroup.bar.h = this._listGroup.h;
    this._addonsGroup?.invalidate(); // divider/list moved — repaint the old rects too
  }

  /** Status line under the import form — red by default, blue progress. */
  _setStatus = (t, color = '#e8a0a0') => { this._status.text = t; this._status.color = color; this._status.dirty(); this._layoutAddons(); };

  /** Shared import runner — `job(progress)` resolves the applied addon(s)
   *  (URL spec yields one, dropped files can yield several). The url field
   *  and import button disable while it runs; the status line reports
   *  progress then the outcome (including skipped files like .cfg
   *  descriptors). AddonImportErrors are expected user failures —
   *  telemetry.track, not telemetry.error. */
  _runImport = async (job) => {
    if (this._importing) return;
    this._importing = true;
    this._url.pickable = false; this._url.opacity = 0.5; this._url.blur(false); this._url.dirty();
    this._importBtn.enabled = false; this._importBtn.dirty();
    this._setStatus(localizer.translate('addon.importing'), '#9fc4ff');
    try {
      const res = await job((f) => this._setStatus(localizer.translate('addon.importingPct', { pct: Math.round(f * 100) }), '#9fc4ff'));
      const addons = Array.isArray(res) ? res : [res];
      telemetry.track('addon_import', { type: addons[0]?.type, count: addons.length });
      toastHost.show(localizer.translate(addons.length > 1 ? 'addon.importedMany' : 'addon.imported', { name: addons[0].name, n: addons.length }));
      this._url.value = ''; this._url.caret = this._url.anchor = 0;
      const loaded = addons.reduce((n, a) => n + (a.loaded ?? a.items.filter(Boolean).length), 0);
      const skipped = addons.flatMap((a) => a.skipped || []); // capped — a bulk drop's ignored list used to overflow the status line
      const skip = skipped.length ? ' — ' + localizer.translate('addon.ignored', { files: skipped.slice(0, 3).join(', ') + (skipped.length > 3 ? ` (+${skipped.length - 3})` : '') }) : '';
      this._setStatus(addons.length > 1
        ? localizer.translate('addon.importedAddons', { n: addons.length, files: loaded }) + skip
        : localizer.translate('addon.importedFiles', { name: addons[0].name, files: loaded }) + skip, '#8f8f96');
      this._syncAddons();
    } catch (e) {
      this._setStatus(String(e.message || e));
      if (e instanceof AddonImportError) telemetry.track('addon_import_failed', { reason: e.reason }); // expected user-facing failure — no Sentry issue
      else telemetry.error(e, { op: 'addon_import' });
    } finally {
      this._importing = false;
      this._url.pickable = true; this._url.opacity = 1; this._url.dirty();
      this._importBtn.enabled = true; this._importBtn.dirty();
    }
  };

  /** URL form commit — the spec's extension settles the addon type. */
  _doImport = () => {
    const spec = this._url.value.trim();
    if (!spec) { this._setStatus(localizer.translate('addon.needUrl')); return; }
    this._runImport((prog) => expansionPacks.import(spec, prog));
  };

  /** Rebuild the addon list rows — called after every enable/remove/import.
   *  All rows live in the ScrollList's content group; its scroll offset is
   *  preserved across rebuilds. */
  _syncAddons() {
    this._layoutAddons();
    const list = this._listGroup, c = list.content;
    c.clear();
    const addons = expansionPacks.addons;
    if (!addons.length) {
      c.add(new TextElement(localizer.translate('addon.empty'), 0, 30, c.w, 20, { size: 11, color: '#8f8f96' }));
    } else {
      // rows stack at variable heights (expanded rows are taller); they back
      // off exactly the 10px scrollbar, and only when the list overflows
      const needBar = 6 + addons.reduce((n, a) => n + (this._expanded.has(a) ? ROW_H + DETAIL_H : 20), 0) > list.h;
      const rw = list.w - (needBar ? 10 : 0);
      let y = 6;
      for (const a of addons) {
        const row = new AddonRow(a, this, 0, y, rw);
        c.add(row);
        y += row.h + 1;
      }
    }
    list.scrollTo(list.scrollY); // clamp + refresh bar visibility
    this._addonsGroup.invalidate(); // the form's strip sits above the list — dirty the whole tab region
  }

  /** Expand/collapse an addon row's detail block. */
  toggleExpand = (addon) => {
    if (this._expanded.has(addon)) this._expanded.delete(addon);
    else this._expanded.add(addon);
    this._syncAddons();
  };

  /** Enable/disable gate — disabling first checks the open movie for
   *  references into this addon's chunks; dependents block the action via
   *  the DepsDialog. */
  tryToggle = async (addon) => {
    if (addon.loading) return;
    if (addon.enabled) {
      const deps = expansionPacks.dependencies(addon);
      if (deps.length) { telemetry.track('addon_dep_blocked', { type: addon.type, action: 'disable', deps: deps.length }); DepsDialog.show(deps, 'disable'); return; }
    }
    addon.loading = true; addon.progress = 0; this._syncAddons();
    try {
      await expansionPacks.setEnabled(addon, !addon.enabled,
        (f) => { addon.progress = f; addon._row?.dirty(); });
      telemetry.track('addon_toggle', { type: addon.type, on: addon.enabled });
    } catch (e) {
      addon.failed = true;
      if (e instanceof AddonImportError) telemetry.track('addon_toggle_failed', { reason: e.reason, on: !addon.enabled });
      else telemetry.error(e, { op: 'addon_toggle' });
    }
    addon.loading = false; delete addon.progress;
    this._syncAddons();
    playbackLoop.drawFrame();
  };

  /** Remove gate — same dependency check, then the record is dropped. */
  tryRemove = (addon) => {
    if (addon.loading) return;
    if (addon.enabled) {
      const deps = expansionPacks.dependencies(addon);
      if (deps.length) { telemetry.track('addon_dep_blocked', { type: addon.type, action: 'remove', deps: deps.length }); DepsDialog.show(deps, 'remove'); return; }
    }
    expansionPacks.remove(addon);
    telemetry.track('addon_remove', { type: addon.type });
    this._syncAddons();
    playbackLoop.drawFrame();
  };

  // --- about ---------------------------------------------------------------------
  /** App identity — name, version, changelog + source links. */
  _buildAbout(g) {
    g.add(new TextElement('3DMM Web', 0, 34, g.w, 24, { size: 17 }));
    g.add(new TextElement(localizer.translate('ui.version', { version }), 0, 62, g.w, 16, { size: 11, color: '#9f9fa6' }));
    g.add(new TextElement(localizer.translate('about.tagline'), 0, 88, g.w, 32, { size: 10, color: '#8f8f96', bold: false }));
    g.add(new TextLink(localizer.translate('about.changelog'), 0, 136, g.w, 18, () => window.open(`${REPO}/blob/main/CHANGELOG.md`, '_blank'), { align: 'center', color: '#7db4ff', size: 11 }));
    g.add(new TextLink(localizer.translate('about.source'), 0, 158, g.w, 18, () => window.open(REPO, '_blank'), { align: 'center', color: '#7db4ff', size: 11 }));
    g.add(new TextButton(localizer.translate('about.clearCache'), (g.w - 110) / 2, 196, 110, 20, async () => {
      await expansionPacks.clearCache();
      location.reload(); // fresh fetch for every pack/vxp once the cache is gone
    }));
    const tb = new OptCheck('talentBook', 0, g.h - ROW_H, g.w);
    g.add(tb);
  }
}

// --- changelog easel ---------------------------------------------------------

import changelogRaw from '../../../CHANGELOG.md?raw';

/** Parse CHANGELOG.md into display rows — version headings get a brighter
 *  bold style, bullets/prose wrap at the list width, blank lines become
 *  half-height spacers. */
const changelogRows = (w) => {
  const rows = [];
  for (const line of changelogRaw.split('\n')) {
    if (/^# Changelog/.test(line)) continue;
    if (/^## /.test(line)) { rows.push({ text: line.replace(/^## /, ''), head: true }); continue; }
    if (!line.trim()) { rows.push({ gap: true }); continue; }
    rows.push({ text: line.trim(), head: false });
  }
  // word-wrap prose rows at the list width; headings never wrap
  const scratch = document.createElement('canvas').getContext('2d');
  const out = [];
  for (const r of rows) {
    if (r.gap || r.head) { out.push(r); continue; }
    scratch.font = `10px 'Comic Sans MS', 'Comic Neue', cursive, sans-serif`;
    let line = '';
    for (const wd of r.text.split(' ')) {
      const cand = line ? `${line} ${wd}` : wd;
      if (scratch.measureText(cand).width > w - 14 && line) { out.push({ text: line, head: false }); line = wd; }
      else line = cand;
    }
    if (line) out.push({ text: line, head: false });
  }
  return out;
};

/** One changelog row — heading or prose line. */
class ChangelogLine extends Element {
  constructor(row, x, y, w) {
    super(x, y, w, row.gap ? 6 : row.head ? 17 : 13);
    this.row = row; this.pickable = false;
  }
  /** Paint the row text. */
  draw(ctx) {
    if (this.row.gap) return;
    ctx.fillStyle = this.row.head ? '#d8d8dc' : '#b8b8c0';
    ctx.font = `${this.row.head ? 'bold 12' : '10'}px 'Comic Sans MS', 'Comic Neue', cursive, sans-serif`;
    ctx.textAlign = 'left'; ctx.textBaseline = 'top';
    ctx.fillText(this.row.text, this.row.head ? 0 : 6, this.row.head ? 2 : 1, this.w - 14);
  }
}

/** Scrollable changelog panel — opened by clicking the studio's version
 *  strip; content is the repo's CHANGELOG.md baked in at build time. */
export class ChangelogEasel extends EaselView {
  static show = () => modalSlot.open(new ChangelogEasel());
  constructor() {
    super();
    const ph = 320, px = Math.round((640 - PW) / 2), py = Math.round((480 - ph) / 2);
    this.add(new PanelPlate(px, py, PW, ph, localizer.translate('ui.changelog')));
    this.add(new TextButton('×', px + PW - 29, py + 9, 20, 20, modalSlot.close, { size: 12 }));
    const list = new ScrollList(px + 10, py + 40, PW - 20, ph - 52);
    let y = 0;
    for (const row of changelogRows(list.w)) {
      const el = new ChangelogLine(row, 0, y, list.w);
      y += el.h;
      list.content.add(el);
    }
    list.scrollTo(0);
    this.add(list);
  }
}
