import { appState } from '../appState.ts';
import { baseUrl } from '../resources.ts';
import { uiRoot, UI_WIDTH, UI_HEIGHT } from './root.ts';
import { Element } from './element.ts';
import { localizer } from '../localization.ts';
import { telemetry } from '../telemetry.ts';
import { drawRunText } from '../../render/textbox.ts';
import { uiSounds } from './uiSounds.ts';
// Dwell tooltips — callout balloons drawn from 9-slice skins (cobllnN.png)
// with the red arrow baked in; the skin's reg point is the arrow tip. Hovering
// a control ~1.2s shows its tip (suppressed while playing). ------------
/** Balloon skin table, keyed by arrow direction — [bitmap w,h, arrow-tip
 *  reg (x,y), borders L,T,R,B, horizontal tile row, vertical tile row].
 *  Arrows: 1/2/3 = up-left/mid/right, 4 = right, 5/6/7 = down-right/mid/left,
 *  8 = left. */
export const CALLOUT_SKINS = {
  0: [167, 122,  83,  61,  5,  4,  5,  4, [8, 151, 8, 0,  0,  0, 8], [8, 106, 8, 0,  0,  0, 8]],
  1: [190, 143,   1,   1, 29, 28,  8,  8, [36, 146, 8, 0,  0,  0, 8], [32, 103, 8, 0,  0,  0, 8]],
  2: [168, 156,  83,   1,  4, 41,  8,  8, [8,  58,  8, 35, 60, 8, 8], [42, 108, 8, 0,  0,  0, 8]],
  3: [191, 145, 189,   2,  4, 30, 32,  8, [8, 147, 8, 0,  0, 0, 36], [34, 103, 4, 0,  0,  0, 8]],
  4: [204, 122, 201,  65,  4,  3, 46,  8, [8, 148, 8, 0,  0, 0, 48], [8,  40, 4, 34, 40, 4, 8]],
  5: [192, 146, 189, 143,  4,  3, 32, 32, [8, 148, 8, 0,  0, 0, 36], [8, 102, 8, 0,  0, 0, 36]],
  6: [168, 157,  83, 155,  4,  3,  8, 38, [8,  60, 8, 33, 60, 8, 8], [8, 105, 8, 0, 0, 0, 44]],
  7: [191, 147,   0, 147, 30,  3,  8, 28, [34, 149, 8, 0, 0, 0, 8],  [8, 101, 8, 0,  0, 0, 38]],
  8: [203, 122,   0,  66, 32,  3,  8,  8, [42, 150, 8, 0,  0,  0, 8], [8,  40, 4, 34, 32, 4, 8]],
};
// Balloon skin images — loaded eagerly from public/textures.
const calloutImages: Record<number, HTMLImageElement> = {};
for (const n of [0, 1, 2, 3, 4, 5, 6, 7, 8]) {
  const image = new Image(); image.src = baseUrl + 'textures/coblln' + n + '.png'; calloutImages[n] = image;
}
// The plain name tooltip skin (roll-call thumbs) — original shared/bmp/tooltip.bmp.
const nameTipImage = new Image(); nameTipImage.src = baseUrl + 'textures/tooltip.png';
if (typeof window !== 'undefined') (window as any).__tipTile = nameTipImage; // shared with the hot-help window (help.ts)
const nameTipReady = new Promise((r) => { if (nameTipImage.complete) r(0); else { nameTipImage.onload = r; nameTipImage.onerror = () => r(0); } });
// GORT rows decoded from sharhelp.cht's TILEDEFs — horizontal [4,160,8,0,0,0,4], vertical [3,50,8,0,0,0,3]
const NAMETIP_HZ = [4, 160, 8, 0, 0, 0, 4], NAMETIP_VZ = [3, 50, 8, 0, 0, 0, 3];
const NAMETIP_FONT = "18px 'Comic Sans MS', 'Comic Neue', cursive, sans-serif";
const NAMETIP_PADL = 26, NAMETIP_PADR = 10, NAMETIP_PADT = 8, NAMETIP_PADB = 8;
const NAMETIP_MINW = 256;

/** The plain gray name tooltip — a flat tiled box with black Comic Sans text,
 *  no arrow (the original's gobBalloonToolTip). Shown for roll-call thumbs. */
class NameTip extends Element {
  constructor(gx, gy, W, H, text) {
    super(Math.round(gx), Math.round(gy), Math.round(W), Math.round(H));
    this.text = text;
  }
  /** Paint the 9-slice skin stretched to fit, then the name. */
  draw(ctx) {
    if (!nameTipImage.complete || !nameTipImage.naturalWidth) return;
    ctx.imageSmoothingEnabled = false;
    for (const [sy, sh, dy, dh] of gortFlexSegments(NAMETIP_VZ, this.h))
      for (const [sx, sw, dx, dw] of gortFlexSegments(NAMETIP_HZ, this.w))
        ctx.drawImage(nameTipImage, sx, sy, sw, sh, dx, dy, dw, dh);
    const asc = Math.round(this.h / 2) + 8; // alphabetic baseline, optically centered
    drawRunText(ctx, this.text, NAMETIP_PADL, asc, NAMETIP_FONT, '#000', 18);
  }
}

const calloutImagesReady = Promise.all(Object.entries(calloutImages).map(([n, image]: [string, HTMLImageElement]) =>
  image.complete ? 0 : new Promise((r) => { image.onload = r; image.onerror = () => { telemetry.crumb(`callout skin failed: coblln${n}`, { url: image.src }, 'asset', 'warning'); r(0); }; })));
/** Stretch a 9-slice tile row to length D — the row is [cap-len, flex-len,
 *  flex-min, mid-len, flex2-len, flex2-min, cap-len]; returns
 *  [srcOff,srcLen,dstOff,dstLen][] segments to blit. */
export function gortFlexSegments(t, D) {
  const [l, lf, li, m, rf, ri, r] = t;
  let rfD = Math.max(0, D - l - m - r);
  let lfD = lf + rf ? Math.floor(rfD * lf / (lf + rf)) : 0;
  if (lfD > 0) { const q = Math.floor(lfD / lf); lfD = q * lf + Math.min(lf, Math.ceil(Math.max(0, lfD - q * lf) / li) * li); }
  rfD = Math.max(0, rfD - lfD);
  if (rfD > 0) { const q = Math.floor(rfD / rf); rfD = q * rf + Math.min(rf, Math.ceil(Math.max(0, rfD - q * rf) / ri) * ri); }
  const segs = [];
  let d = 0, s = 0;
  const seg = (sl, dl) => { segs.push([s, sl, d, dl]); d += dl; s += sl; };
  seg(l, l);
  for (let rem = lfD; rem > 0; rem -= lf) { const w = Math.min(lf, rem); segs.push([s, w, d, w]); d += w; }
  s += lf; seg(m, m);
  for (let rem = rfD; rem > 0; rem -= rf) { const w = Math.min(rf, rem); segs.push([s, w, d, w]); d += w; }
  s += rf; seg(r, r);
  return segs;
}
/** Map a source coord through the flexed axis to its dest coord — used to
 *  place the balloon so the skin's arrow-tip reg lands on the target. */
export function gortFlexMap(t, D, v) {
  for (const [s, sl, d] of gortFlexSegments(t, D)) if (v < s + sl) return d + v - s;
  return D;
}

// The tip layer sits above the view stack (added in UiRoot._rebuild).
const tooltipLayer = () => uiRoot.tips;

/** Run-class styles — 't' is the bold title (larger), 'hot'/1 the link-blue runs. */
const RUN_STYLE = { 't': { bold: true, color: '#5544aa', size: 18 }, 'hot': { bold: false, color: '#1332be' }, 1: { bold: false, color: '#1332be' } };
/** Tip font for a run. */
const TIP_FONT = (r) => `${r.size || 18}px 'Comic Sans MS', 'Comic Neue', cursive, sans-serif`;
/** Title->body line pitch — also the text inset inside the balloon skin, so
 *  the padding around the text matches the title/body gap. */
const TIP_GAP = 9;

/** Wrap styled runs into lines: returns {lines:[[{text,bold,color,x}]..], w, h}. */
function layoutRuns(parts, maxW, ctx, fontFn = TIP_FONT) {
  const tokens = []; // {text, cls} word tokens; '\n' breaks
  for (const [txt, cls] of parts)
    for (const seg of String(txt).split('\n')) {
      for (const wd of seg.split(/(\s+)/).filter((w) => w.length)) tokens.push({ text: wd, cls });
      tokens.push({ br: true });
    }
  if (tokens.length && tokens[tokens.length - 1].br) tokens.pop();
  const lines = []; let line = [], lx = 0;
  const meas = (w, st) => { ctx.font = fontFn(st); return ctx.measureText(w).width; };
  for (const tk of tokens) {
    if (tk.br) { lines.push(line); line = []; lx = 0; continue; }
    const st = RUN_STYLE[tk.cls] || { bold: true, color: '#000' };
    const w = meas(tk.text, st);
    if (lx + w > maxW && lx > 0 && !/^\s+$/.test(tk.text)) { lines.push(line); line = []; lx = 0; }
    if (lx === 0 && /^\s+$/.test(tk.text)) continue; // drop leading space on a new line
    line.push({ text: tk.text, ...st, x: lx, w });
    lx += w;
  }
  if (line.length) lines.push(line);
  // per-line heights: the title line packs tight over the body, body lines
  // keep the 12px pitch
  let y = 0;
  for (const l of lines) { l.y = y; y += l.some((r) => (r.size || 10) > 10) ? TIP_GAP : 12; }
  return { lines, w: Math.max(0, ...lines.map((l) => l.length ? l[l.length - 1].x + l[l.length - 1].w : 0)), h: y };
}

/** A callout balloon — 9-slice tiled skin with wrapped text runs. `sticky`
 *  balloons stay until dismissed (any pointerdown). */
class Balloon extends Element {
  constructor(dir, gx, gy, W, H, parts, sticky, ctx2) {
    super(Math.round(gx), Math.round(gy), Math.round(W), Math.round(H));
    this.dir = dir; this.parts = parts; this.sticky = sticky;
    const [, , , , bl, bt, br, bb] = CALLOUT_SKINS[dir];
    const lay = layoutRuns(parts, Math.min(W - bl - br - 2 * TIP_GAP, 200), ctx2);
    this.lay = lay; this.bl = bl; this.bt = bt; this.br = br; this.bb = bb;
  }
  /** Paint the 9-slice skin stretched to fit, then the text runs. */
  draw(ctx) {
    const img = calloutImages[this.dir];
    if (!img.complete || !img.naturalWidth) return;
    const [, , , , , , , , thz, tvz] = CALLOUT_SKINS[this.dir];
    ctx.imageSmoothingEnabled = false;
    for (const [sy, sh, dy, dh] of gortFlexSegments(tvz, this.h))
      for (const [sx, sw, dx, dw] of gortFlexSegments(thz, this.w))
        ctx.drawImage(img, sx, sy, sw, sh, dx, dy, dw, dh);
    // text runs in the content rc
    for (const line of this.lay.lines) for (const r of line) {
      ctx.font = TIP_FONT(r); ctx.fillStyle = r.color;
      ctx.textAlign = 'left'; ctx.textBaseline = 'top';
      ctx.fillText(r.text, this.bl + TIP_GAP + r.x, this.bt + TIP_GAP + line.y);
    }
  }
}

const measCtx = document.createElement('canvas').getContext('2d');
/** Show a balloon at `target` (Element or {x,y,w,h} logical rect) — tries
 *  arrow directions in preference order until one fits onscreen. `parts` are
 *  [text, hot?][] runs; `sticky` balloons stay until clicked. Returns the
 *  element or null. */
function showCalloutImpl(target, parts, sticky) {
  let tx, ty;
  if (target instanceof Element) { const [ax, ay] = target.abs(); tx = ax + target.w / 2; ty = ay + target.h / 2; }
  else { tx = target.x + (target.w || 0) / 2; ty = target.y + (target.h || 0) / 2; }
  const up = ty < 220, right = tx < 420;
  const pref = up ? (right ? [2, 1, 3, 8, 4, 7, 6, 5, 0] : [2, 3, 1, 4, 8, 5, 6, 7, 0])
                  : (right ? [6, 7, 5, 8, 4, 1, 2, 3, 0] : [6, 5, 7, 4, 8, 3, 2, 1, 0]);
  for (const dir of pref) {
    const [bw, bh, rx, ry, bl, bt, br, bb, thz, tvz] = CALLOUT_SKINS[dir];
    const lay = layoutRuns(parts, 200, measCtx); // content measure (max doc width ~200)
    const tw = lay.w + 2 * TIP_GAP, th = lay.h + 2 * TIP_GAP;
    const W = Math.max(bl + br + tw, 76), H = Math.max(bb + bt + th, 60);
    const gx = tx - gortFlexMap(thz, W, rx), gy = ty - gortFlexMap(tvz, H, ry);   // arrow tip at target
    if (gx < 2 || gy < 2 || gx + W > 638 || gy + H > 478) continue;
    const img = calloutImages[dir];
    if (!img.complete || !img.naturalWidth) continue;
    const balloon = new Balloon(dir, gx, gy, W, H, parts, sticky, measCtx);
    tooltipLayer().add(balloon);
    uiRoot.invalidate();
    return balloon;
  }
  return null;
}
/** Show the plain name tooltip for a roll-call thumb: box centered over the
 *  thumb horizontally (clamped onscreen), its bottom edge just above the
 *  thumb's top. */
function showNameTipImpl(target, text) {
  if (!(target instanceof Element)) return null;
  const [ax, ay] = target.abs();
  measCtx.font = NAMETIP_FONT;
  const tw = measCtx.measureText(text).width;
  const W = Math.max(NAMETIP_MINW, Math.ceil(tw) + NAMETIP_PADL + NAMETIP_PADR);
  measCtx.font = NAMETIP_FONT;
  const mm = measCtx.measureText(text);
  const th = (mm.fontBoundingBoxAscent || 15) + (mm.fontBoundingBoxDescent || 5);
  const H = Math.ceil(th) + NAMETIP_PADT + NAMETIP_PADB + 6;
  let gx = ax + target.w / 2 - W / 2;
  gx = Math.max(2, Math.min(640 - W - 2, gx));
  let gy = ay - H - 1;
  if (gy < 2) gy = ay + target.h + 1; // no room above — flip below
  const tip = new NameTip(gx, gy, W, H, text);
  tooltipLayer().add(tip);
  uiRoot.invalidate();
  return tip;
}

/** The original's plain dwell tooltip (gobBalloonToolTip skin): flat gray
 *  tiled box, bold purple title line, black wrapped body — no arrow. */
const TIPBOX_FONT = () => `12px 'Comic Sans MS', 'Comic Neue', cursive, sans-serif`; // uniform 12px in the original — bold is synthesized GDI-style
const TIPBOX_WRAP = 179;   // the original's tooltip doc width (dxpDef from the balloon GOKD)
const TIPBOX_PADL = 14, TIPBOX_PADT = 7, TIPBOX_PADB = 8, TIPBOX_PADR = 10;
class TipBox extends Element {
  constructor(gx, gy, W, H, lay) {
    super(Math.round(gx), Math.round(gy), Math.round(W), Math.round(H));
    this.lay = lay;
    if (lay.moreHelp) { // the gem + hot line sits below the body text
      this.h += 16;
      this.hotRc = { x: TIPBOX_PADL, y: TIPBOX_PADT + lay.h, w: 0, h: 16 };
    }
  }
  /** Paint the 9-slice gray skin, then the text runs (bilevel-crisp). */
  draw(ctx) {
    if (!nameTipImage.complete || !nameTipImage.naturalWidth) return;
    ctx.imageSmoothingEnabled = false;
    for (const [sy, sh, dy, dh] of gortFlexSegments(NAMETIP_VZ, this.h))
      for (const [sx, sw, dx, dw] of gortFlexSegments(NAMETIP_HZ, this.w))
        ctx.drawImage(nameTipImage, sx, sy, sw, sh, dx, dy, dw, dh);
    for (const line of this.lay.lines) for (const r of line) {
      const size = 12;
      // top-based line origin -> alphabetic baseline for drawRunText
      const base = TIPBOX_PADT + line.y + Math.round(size * 1.06);
      drawRunText(ctx, r.text, TIPBOX_PADL + r.x, base, TIPBOX_FONT(), r.color, size, r.bold);
    }
    if (this.lay.moreHelp) { // gem bitmap + hot "More help" line (the original's \x01 object + grouped text)
      const gy = TIPBOX_PADT + this.lay.h + 2;
      const gem = (window as any).__tipGem as HTMLImageElement;
      if (gem?.naturalWidth) ctx.drawImage(gem, TIPBOX_PADL - 14, gy + 1);
      drawRunText(ctx, ' More help', TIPBOX_PADL + 4, gy + 12, TIPBOX_FONT(), '#000', 12, 1);
    }
  }
}

/** Line layout for dwell tips — title pitch then body pitch, wrapped. */
function layoutTipBox(parts, ctx) {
  const lay = layoutRuns(parts.map(([t, c]) => [t, c]).map((p) => p), TIPBOX_WRAP, ctx, TIPBOX_FONT);
  let y = 0;
  for (const l of lay.lines) {
    l.y = y;
    y += 16;
  }
  lay.h = y - 2;
  return lay;
}

/** Show a plain dwell tooltip near the cursor position (px, py logical),
 *  clamped onscreen — the original anchors it just below-right of the pointer. */
function showTipBoxImpl(parts, px, py, moreHelp = false) {
  const lay = layoutTipBox(parts, measCtx);
  (lay as any).moreHelp = moreHelp;
  const W = TIPBOX_PADL + Math.min(TIPBOX_WRAP, Math.ceil(lay.w)) + TIPBOX_PADR, H = TIPBOX_PADT + lay.h + TIPBOX_PADB;
  let gx = px + 2, gy = py + 18;
  gx = Math.max(2, Math.min(640 - W - 2, gx));
  gy = Math.max(2, Math.min(480 - H - 2, gy));
  const tip = new TipBox(gx, gy, W, H, lay);
  tooltipLayer().add(tip);
  uiRoot.invalidate();
  return tip;
}

/** Dwell-tooltip manager — tracks the hovered control, schedules its balloon
 *  after ~1.2s, and owns the guide tip. Suppressed while playing. */
class TooltipManager {
  element = null; // the live balloon, if any
  source = null;  // the element the balloon is pointing at
  timer: any = 0;
  px = 0; py = 0; // last pointer position (logical) — dwell tips anchor near it

  /** Remove the live balloon and cancel a pending dwell. */
  dismiss = () => {
    clearTimeout(this.timer); this.timer = 0;
    if (this.element) { tooltipLayer().remove(this.element); uiRoot.invalidate(); }
    this.element = null; this.source = null;
  };

  /** Show a control's tip — resolves `el.tip` as a localization key (raw
   *  text works too, for callers passing strings). */
  show = (el) => {
    this.dismiss();
    const tipText = typeof el.tipText === 'function' ? el.tipText() : el.tipText;
    if (tipText) {
      this.source = el;
      nameTipReady.then(() => { if (this.source === el && !appState.playing)
        this.element = showNameTipImpl(el, tipText); });
      return;
    }
    if (el.tipTopic) { // easel topic tooltip — original text with the gem + hot "More help" line
      this.source = el;
      nameTipReady.then(async () => {
        if (this.source !== el || appState.playing) return;
        const { layoutHelpTopic } = await import('../help.ts');
        const topics = (await import('../helpTopics.json')).default;
        const t = topics[el.tipTopic];
        if (!t) return;
        // first line = purple bold title, rest = body; the more-help line is appended by TipBox
        const lines = t.text.replace(/[\x01\x95\t]/g, '').split('\r\n').filter((l) => l.trim() && l.trim() !== 'More help');
        const parts = lines.map((l, i) => [l + '\n', i ? '' : 't']);
        this.element = showTipBoxImpl(parts, this.px, this.py, true);
        if (this.element) this.element.tipTopic = el.tipTopic;
      });
      return;
    }
    const tipId = el.tip ?? el.dataset?.tip;
    if (!tipId) return;
    this.source = el;
    const tip = el.tip ? localizer.translate(`tip.${tipId}`) : tipId; // elements hold tip ids; a raw string works too
    const parts = typeof tip === 'string' // 'Title\nBody' -> title run + body
      ? tip.split('\n').map((l, i) => [l + '\n', i ? '' : 't']) : tip;
    nameTipReady.then(() => { if (this.source === el && !appState.playing)
      this.element = showTipBoxImpl(parts, this.px, this.py); });
  };

  /** Low-level balloon API — see `showCalloutImpl`. */
  showCallout = showCalloutImpl;
  /** Low-level plain tip box API. */
  showTipBox = showTipBoxImpl;
  /** The element layer balloons attach to. */
  layer = tooltipLayer;

  /** First-boot guide — points at the scenes-cover button on an empty movie. */
  showGuideTip = () => {
    if (appState.modeSync) return; // theatre/embed — there's no scene button to point at
    const b = { x: 18, y: 1, w: 62, h: 40 }; // 1back insert button rect (logical)
    calloutImagesReady.then(() => { if (this.element || appState.moviePlayer?.movie.scenes.length) return;
      this.element = this.showCallout(b, [['Pick a Scene\n', 't'], ['To see the scenes you can choose from']], true);
      if (this.element) this.source = b;
      setTimeout(() => { if (this.element?.sticky) this.dismiss(); }, 15000); });
  };

  /** True when a DOM pointer event lands inside the live balloon — keeps a
   *  click/move inside it from dismissing it. */
  _hitInTip = (e) => {
    if (!this.element) return false;
    const r = uiRoot.canvas.getBoundingClientRect();
    const [ax, ay] = this.element.abs();
    const vx = (e.clientX - r.left) / r.width * 640, vy = (e.clientY - r.top) / r.height * 480;
    return vx >= ax && vy >= ay && vx < ax + this.element.w && vy < ay + this.element.h;
  };

  /** Install the global listeners — mouse dwell (~1.2s) and touch
   *  press-and-hold (~700ms) on a tipped control schedule its balloon. */
  installListeners = () => {
    // Dwell tracking: the UI canvas computes the hit element; a tip id on it
    // (or an ancestor) schedules the balloon.
    document.addEventListener('pointermove', (e) => {
      if (this.element?.sticky) return; // guide stays until a click dismisses it
      let el = null;
      if (e.target === uiRoot.canvas) {
        const r = uiRoot.canvas.getBoundingClientRect();
        this.px = (e.clientX - r.left) / r.width * 640; this.py = (e.clientY - r.top) / r.height * 480;
        const hit = uiRoot.topView?.hitTest(this.px, this.py);
        for (let n = hit; n; n = n.parent) if (n.tip || n.tipText) { el = n; break; }
      }
      if (el === this.source || (this.element && this._hitInTip(e))) return;
      clearTimeout(this.timer); this.timer = 0;
      const wasUp = !!this.element; // once tooltip mode is entered, moving across tipped controls swaps immediately
      if (this.element) { tooltipLayer().remove(this.element); uiRoot.invalidate(); this.element = null; }
      this.source = el;
      if (el && wasUp && !appState.playing && !e.buttons) { this.show(el); return; }
      if (el && !appState.playing && !e.buttons) {
        const dwell = el.tipText ? 1500 : 1200;
        this.timer = setTimeout(() => { if (this.source === el && !appState.playing) this.show(el); }, dwell);
      }
    }, true);
    document.addEventListener('pointerdown', (e) => {
      if (this.element?.tipTopic && this.element.hotRc) { // a click on the gem/"More help" line opens the hot-help window
        const r = uiRoot.canvas.getBoundingClientRect();
        const vx = (e.clientX - r.left) / r.width * 640, vy = (e.clientY - r.top) / r.height * 480;
        const [ax, ay] = this.element.abs();
        const rc = this.element.hotRc;
        if (vx >= ax + rc.x - 14 && vx < ax + rc.x + 96 && vy >= ay + rc.y && vy < ay + rc.y + rc.h) {
          Promise.all([import('../help.ts'), import('../helpTopics.json')]).then(([{ hotHelp }, topics]) => {
            const t = topics.default[this.element.tipTopic];
            const link = t?.agpa?.find((a) => a.kind === 'topiclink')?.ref;
            uiSounds.play('gemtip'); // the gem's click sound (helpctrl.cht REP_WAVE)
            hotHelp.open(link || this.element.tipTopic);
          });
          this.dismiss();
          return;
        }
      }
      this.dismiss();
    }, true);
    // Touch has no hover — a ~700ms press-and-hold on a tipped control is its dwell.
    let lpTimer: any = 0, lpX = 0, lpY = 0, lpEl: any = null;
    document.addEventListener('pointerdown', (e) => {
      if (e.pointerType !== 'touch' || e.target !== uiRoot.canvas) return;
      const r = uiRoot.canvas.getBoundingClientRect();
      const hit = uiRoot.topView?.hitTest((e.clientX - r.left) / r.width * UI_WIDTH, (e.clientY - r.top) / r.height * UI_HEIGHT);
      lpEl = null;
      for (let n = hit; n; n = n.parent) if (n.tip || n.tipText) { lpEl = n; break; }
      lpX = e.clientX; lpY = e.clientY;
      clearTimeout(lpTimer);
      if (lpEl) lpTimer = setTimeout(() => { if (lpEl && !appState.playing) this.show(lpEl); }, 700);
    }, true);
    const lpCancel = (e) => {
      if (e.type === 'pointermove' && Math.hypot(e.clientX - lpX, e.clientY - lpY) < 12) return; // still held
      clearTimeout(lpTimer); lpEl = null;
    };
    document.addEventListener('pointerup', lpCancel, true);
    document.addEventListener('pointercancel', lpCancel, true);
    document.addEventListener('pointermove', lpCancel, true);
  };
}

export const tooltips = new TooltipManager();
tooltips.installListeners();
