// Rich-text (RTXT) layout + canvas drawing for movie text boxes — word wrap,
// style runs, selection/caret geometry, and chrome, all in 2D canvas space.
import { SPRM } from '../format/content.ts';

const K_BORDER = 5;   // textbox border band width (px)
const K_INDENT = 9;   // text inset from the border band (px)
// Credits scroll rate — the original's MVU scrolls 1px per kdtsScrolling=5
// clock ticks, and ticks are dtim units at kdtimSecond=60/sec (FSetAlarm takes
// dtim), so 1px every ~83ms ≈ 12px/s.
const TEXTBOX_SCROLL_PIXELS_PER_SECOND = 12;
const KDEN = 256;     // line/paragraph spacing units per whole
const KDXP_TAB = 18;  // default tab/indent step (px)

/** Signed high word of a packed long — style deltas are signed. */
const swHigh = (lw) => lw >> 16;
/** Signed low word of a packed long. */
const swLow = (lw) => (lw << 16) >> 16;
/** Top byte of a packed long. */
const b3 = (lw) => (lw >>> 24) & 0xff;
/** Second byte of a packed long. */
const b2 = (lw) => (lw >>> 16) & 0xff;

// ACR (aggregate color ref) encoding: RGB colors carry top byte 0x01,
// palette-index references carry 0xfe, clear = 0xffffffff, invert = 0xff000000.
const KACR_BLACK = 0x01000000;

/** Decode an ACR (aggregate color ref) against the scene palette —
 *  returns a css color, 'invert', or null (clear). */
export function fontAttrToColor(lw, palette) {
  lw = lw >>> 0;
  const top = lw >>> 24;
  if (top === 0xff) {
    if (lw === 0xff000000) return 'invert';
    return null; // clear
  }
  if (top === 0xfe) {
    const i = lw & 0xff;
    const p = palette ? palette[i] : null;
    return p ? `rgb(${p[0]},${p[1]},${p[2]})` : null;
  }
  return `rgb(${(lw >> 16) & 255},${(lw >> 8) & 255},${lw & 255})`;
}

const KACR_YELLOW = 'rgb(255,255,0)'; // black text is drawn yellow — the default look

/* HiliteRc inversion: the original inverts the framebuffer byte-wise on its
 * 8-bit palettized display — i.e. the palette INDEX is xor'd with 0xff and the
 * pixel becomes whatever lives at the inverted index in the currently
 * installed palette (socpal + scene-background overlay). NOT rgb inversion:
 * black in a dark scene's palette inverts to bright green, not white. */
let invPalCache = null, invPalKey = null;
function inversePalette(palette) {
  if (!palette) return null;
  if (invPalKey === palette) return invPalCache;
  const inv = [];
  for (let i = 0; i < 256; i++) inv.push(palette[255 - i]);
  // exact-color lookup: packed rgb -> palette index
  const exact = new Map();
  for (let i = 0; i < 256; i++) {
    const c = palette[i];
    if (c) exact.set((c[0] << 16) | (c[1] << 8) | c[2], i);
  }
  invPalCache = { inv, exact, near: new Map() };
  invPalKey = palette;
  return invPalCache;
}
/** Nearest palette index for an rgb — exact hits hit the map, otherwise a
 *  linear scan cached per color (scene pixels repeat heavily). */
function nearestIndex(inv, r, g, b) {
  const key = ((r & 0xf8) << 13) | ((g & 0xf8) << 6) | (b >> 3); // quantized cache key
  let idx = inv.near.get(key);
  if (idx != null) return idx;
  const exact = inv.exact.get((r << 16) | (g << 8) | b);
  if (exact != null) { inv.near.set(key, exact); return exact; }
  let best = 0, bd = Infinity;
  for (let i = 0; i < 256; i++) {
    const c = invPalKey[i];
    if (!c) continue;
    const d = (c[0] - r) ** 2 + (c[1] - g) ** 2 + (c[2] - b) ** 2;
    if (d < bd) { bd = d; best = i; }
  }
  inv.near.set(key, best);
  return best;
}
/** Invert a canvas region through the palette-index table, in place. */
function invertRegionPalette(ctx, x, y, w, h, inv) {
  x = Math.max(0, Math.round(x)); y = Math.max(0, Math.round(y));
  w = Math.min(ctx.canvas.width - x, Math.round(w)); h = Math.min(ctx.canvas.height - y, Math.round(h));
  if (w <= 0 || h <= 0) return;
  const im = ctx.getImageData(x, y, w, h), d = im.data;
  for (let i = 0; i < d.length; i += 4) {
    const idx = nearestIndex(inv, d[i], d[i + 1], d[i + 2]);
    const c = inv.inv[idx] || [255, 255, 255]; // inv[i] = palette[255-i] — the original's byte-wise index inversion
    d[i] = c[0]; d[i + 1] = c[1]; d[i + 2] = c[2];
  }
  ctx.putImageData(im, x, y);
}

/** Base character properties of a document — font/size from the RTXT header,
 *  yellow-on-clear colors, no offset. */
function defaultChp(doc) {
  return {
    font: doc.font || 'Comic Sans MS', dyp: doc.dypFont || 14, grfont: 0,
    fore: KACR_YELLOW, back: null, off: 0,
  };
}
/** Black or unset foreground resolves to the default yellow. */
const fixFore = (c) => (c === 'rgb(0,0,0)' || !c) ? KACR_YELLOW : c;

/** Group a document's property entries by sprm id, each sorted by character
 *  position (the stored list is already sprm-major). */
function groupMpes(doc) {
  const groups = new Map();
  for (const m of doc.mpes) {
    let g = groups.get(m.sprm);
    if (!g) groups.set(m.sprm, (g = []));
    g.push(m);
  }
  return groups;
}

/**
 * Resolve per-character styles for a document — for each sprm group the value
 * comes from its latest entry at or before the character position (the entry's
 * lw is absolute; 0 restores the default). Fore/back colors are stored as
 * offsets from black/clear, which `fontAttrToColor` decodes.
 */
export function resolveTextStyles(doc, palette) {
  const def = defaultChp(doc);
  const len = doc.text.length;
  const chps = new Array(len);
  const cur = { ...def };
  const apply = {
    [SPRM.Style]: (lw) => { cur.grfont = lw & 0xff; cur.off = (lw << 16) >> 24; cur.dyp = def.dyp + swHigh(lw); },
    [SPRM.Font]: (lw) => { cur.font = lw > 0 ? doc.fonts[lw - 1] || def.font : def.font; },
    [SPRM.Fore]: (lw) => { const c = fontAttrToColor((KACR_BLACK + lw) | 0, palette); if (c !== 'invert') cur.fore = fixFore(c); },
    [SPRM.Back]: (lw) => { cur.back = fontAttrToColor((lw - 1) | 0, palette); }, // offsets sit on the 'clear' ref
  };
  const groups = groupMpes(doc);
  const pos = new Map();
  for (let i = 0; i < len; i++) {
    for (const [sprm, g] of groups) {
      const fn = apply[sprm];
      if (!fn) continue;
      let j = pos.get(sprm) || 0;
      let last = null;
      while (j < g.length && g[j].cp <= i) last = g[j++];
      pos.set(sprm, j);
      if (last) fn(last.lw);
    }
    chps[i] = { ...cur };
  }
  return chps;
}

/** Paragraph-property resolver — returns a function mapping a character
 *  position to the paragraph properties in effect there (justify, indent,
 *  tab step, line/after spacing). */
function resolvePaps(doc) {
  const def = { jc: 0, nd: 0, dxpTab: KDXP_TAB, numLine: KDEN, dypExtraLine: 0, numAfter: KDEN, dypExtraAfter: 0 };
  const apply = {
    [SPRM.Horz]: (pap, lw) => { pap.jc = b3(lw); pap.nd = b2(lw); pap.dxpTab = def.dxpTab + swLow(lw); },
    [SPRM.Vert]: (pap, lw) => { pap.numLine = KDEN + swHigh(lw); pap.dypExtraLine = swLow(lw); },
    [SPRM.After]: (pap, lw) => { pap.numAfter = KDEN + swHigh(lw); pap.dypExtraAfter = swLow(lw); },
  };
  const groups = groupMpes(doc);
  const cur = { ...def };
  const pos = new Map();
  return (cp) => {
    for (const [sprm, g] of groups) {
      const fn = apply[sprm];
      if (!fn) continue;
      let j = pos.get(sprm) || 0;
      let last = null;
      while (j < g.length && g[j].cp <= cp) last = g[j++];
      pos.set(sprm, j);
      if (last) fn(cur, last.lw);
    }
    return { ...cur };
  };
}

/** Canvas font string for a resolved style — italic/bold flags + size + family.
 *  For Comic Sans MS the bundled Comic Relief leads: it is metric-compatible
 *  with Comic Sans (layout is unaffected) but a faithful clone of the original
 *  1995 outlines, and being bundled it rasterizes identically on every platform
 *  (italic never existed, so synthesized oblique matches the original's GDI
 *  behavior). Other fonts lead with the document's family. Comic Neue webfont
 *  is the bundled fallback before generic sans. */
const fontKey = (s) =>
  `${s.grfont & 2 ? 'italic ' : ''}${s.grfont & 1 ? 'bold ' : ''}${s.dyp}px ${JSON.stringify(s.font)}, 'Comic Relief', 'Comic Neue', cursive, sans-serif`;

/** Lay a document out into lines of styled runs within its wrap width.
 *  Cached on the doc — invalidated when wrap width or palette changes. */
export function layoutTextDocument(doc, ctx, palette) {
  if (doc._layout && doc._layoutW === doc.wrapW && doc._layoutPal === palette) return doc._layout;
  const chps = doc.text.length ? resolveTextStyles(doc, palette) : [];
  const papAt = resolvePaps(doc);
  const wrapW = doc.wrapW;
  const lines = [];
  const paras = doc.text.split('\r');
  let cp = 0;
  const lineH = (runs) => runs.reduce((h, r) => Math.max(h, r.h), 0);

  for (const para of paras) {
    const pap = papAt(cp);
    // split paragraph into styled words
    const words = [];
    let i = 0;
    while (i < para.length) {
      const ch = para[i];
      if (ch === '\n') { i++; continue; } // line feeds are ignored entirely (fchIgnore — never drawn, zero width)
      if (ch === '\t') { words.push({ text: '\t', style: chps[cp + i] || defaultChp(doc), cp0: cp + i, tab: true }); i++; continue; }
      const s = chps[cp + i] || defaultChp(doc);
      let j = i;
      const isSpace = ch === ' ';
      while (j < para.length && para[j] !== '\t' && para[j] !== '\n' && (para[j] === ' ') === isSpace && sameStyle(chps[cp + j], s)) j++;
      words.push({ text: para.slice(i, j), style: s, cp0: cp + i });
      i = j;
    }
    // greedy wrap
    let line = [];
    let lw = 0;
    let firstLine = true;
    const pushWord = (w) => {
      ctx.font = fontKey(w.style);
      const ww = ctx.measureText(w.text).width;
      const m = ctx.measureText('Mg');
      const ascent = m.fontBoundingBoxAscent || w.style.dyp * 0.8;
      const h = ascent + (m.fontBoundingBoxDescent || w.style.dyp * 0.2);
      return { ...w, w: ww, h, ascent };
    };
    const flush = (endOfPara) => {
      if (!line.length) { // an empty paragraph still takes a line — a trailing \r moves the caret down
        const s = chps[cp] || defaultChp(doc);
        ctx.font = fontKey(s);
        const m = ctx.measureText('Mg');
        const ascent0 = m.fontBoundingBoxAscent || s.dyp * 0.8;
        let h = Math.round((ascent0 + (m.fontBoundingBoxDescent || s.dyp * 0.2)) * pap.numLine / KDEN) + pap.dypExtraLine;
        if (endOfPara) h = Math.round(h * pap.numAfter / KDEN) + pap.dypExtraAfter;
        lines.push({ runs: [], jc: pap.jc, indent: 0, h: Math.max(1, h), ascent: ascent0 });
        return;
      }
      const indent = lineIndent();
      const asc = line.reduce((a, r) => Math.max(a, r.ascent), 0);
      let h = Math.round(lineH(line) * pap.numLine / KDEN) + pap.dypExtraLine;
      if (endOfPara) h = Math.round(h * pap.numAfter / KDEN) + pap.dypExtraAfter;
      lines.push({ runs: line, jc: pap.jc, indent, h: Math.max(1, h), ascent: asc });
      line = []; lw = 0; firstLine = false;
    };
    // nd: first-line vs rest-line indenting (dxpTab) — needed mid-loop for tab-stop math
    const lineIndent = () => pap.nd === 1 ? (firstLine ? pap.dxpTab : 0)
      : pap.nd === 2 ? (firstLine ? 0 : pap.dxpTab)
      : pap.nd === 3 ? pap.dxpTab : 0;
    // tab advance: xp jumps to the next multiple of dxpTab in doc space (LwRoundAway(xp+1, dxpTab))
    const tabW = () => {
      const cur = lineIndent() + lw;
      return Math.ceil((cur + 1) / pap.dxpTab - 1e-9) * pap.dxpTab - cur;
    };
    for (let wi = 0; wi < words.length; wi++) {
      const w = words[wi];
      if (w.tab) {
        const base = pushWord({ ...w, text: '' }); // font height without measuring the tab glyph itself
        let run = { ...base, tab: true, text: w.text, w: tabW() };
        if (lw > 0 && lw + run.w > wrapW) { flush(false); run = { ...run, w: tabW() }; } // tab carries over the edge — break before it
        line.push(run);
        lw += run.w;
        continue;
      }
      const run = pushWord(w);
      const space = w.text === ' ' || /^\s+$/.test(w.text);
      if (!space && lw > 0 && lw + run.w > wrapW) flush(false);
      if (space && line.length === 0 && !firstLine) continue; // skip leading spaces on wrapped lines — paragraph-leading spaces are authored layout
      line.push(run);
      lw += run.w;
    }
    flush(true);
    cp += para.length + 1;
  }
  doc._layout = lines;
  doc._layoutW = doc.wrapW;
  doc._layoutPal = palette;
  return lines;
}

/** True when two resolved styles draw identically — used to merge word runs. */
function sameStyle(a, b) {
  if (!a || !b) return true;
  return a.font === b.font && a.dyp === b.dyp && a.grfont === b.grfont && a.fore === b.fore && a.back === b.back && a.off === b.off;
}

/** Position a textbox's lines/runs in box pixel space — applies wrap width,
 *  justification, indent, and the scroll offset. Shared by draw and hit-test. */
export function positionLines(textbox, ctx, palette) {
  const doc = textbox.rtxt, w = textbox.r - textbox.l, h = textbox.b - textbox.t;
  doc.wrapW = w - 2 * K_BORDER; // the original wraps at the border-inset width — the 9px text indent is a draw offset, not part of the wrap
  const lines = layoutTextDocument(doc, ctx, palette);
  const tx = textbox.l + K_BORDER + K_INDENT, tw = w - 2 * K_BORDER;
  let y = textbox.t + K_BORDER - (textbox._scv || 0) - (textbox._dypEdit || 0); // _scv: playback scroll; _dypEdit: edit-time caret scroll (_dypDisp)
  const out = [];
  for (const ln of lines) {
    let x = tx + (ln.indent || 0);
    const lwTotal = ln.runs.reduce((a, r) => a + r.w, 0);
    if (ln.jc === 1) x = tx + tw - lwTotal;
    else if (ln.jc === 2) x = tx + (tw - lwTotal) / 2;
    const pl = { y, h: ln.h, ascent: ln.ascent, runs: [] };
    for (const r of ln.runs) { pl.runs.push({ ...r, x }); x += r.w; }
    out.push(pl);
    y += ln.h;
  }
  return out;
}

/** Document height and max scroll offset — used by the player to decide when
 *  a textbox needs to hold the frame and scroll (credits behavior). */
export function measureTextbox(textbox, ctx, palette?) {
  if (!textbox?.rtxt) return { docH: 0, maxScroll: 0 };
  const lines = positionLines(textbox, ctx, palette);
  const docH = lines.reduce((y, ln) => y + ln.h, 0);
  const inner = (textbox.b - textbox.t) - 2 * K_BORDER;
  return { docH, maxScroll: Math.max(0, docH - inner) };
}

/** Hit-test a view-space point to a character position in the document —
 *  clamps vertically to the nearest line, then binary-walks the hit run. */
export function hitTestTextbox(textbox, ctx, palette, px, py) {
  const doc = textbox.rtxt;
  const lines = positionLines(textbox, ctx, palette);
  if (!lines.length) return 0;
  // clamp to the line the point is closest to vertically (end of doc if below)
  let ln = null;
  for (const l of lines) { if (py < l.y + l.h) { ln = l; break; } ln = l; }
  let cp = doc.text.length;
  for (const r of ln.runs) {
    if (px < r.x) { cp = r.cp0; return cp; }
    if (px < r.x + r.w) { // binary walk the run for the closest cp boundary
      let lo = 0, hi = r.text.length;
      ctx.font = fontKey(r.style);
      while (hi - lo > 1) {
        const mid = (lo + hi) >> 1;
        if (r.x + ctx.measureText(r.text.slice(0, mid)).width <= px) lo = mid; else hi = mid;
      }
      const wLo = ctx.measureText(r.text.slice(0, lo)).width, wHi = ctx.measureText(r.text.slice(0, hi)).width;
      return r.cp0 + (px - r.x - wLo < wHi - (px - r.x) ? lo : hi);
    }
    cp = r.cp0 + r.text.length;
  }
  return cp;
}

/** Caret geometry for a character position — {x,y,h} in view pixels, for
 *  drawing the editing caret and anchors. */
export function caretRect(textbox, ctx, palette, cp) {
  const doc = textbox.rtxt, lines = positionLines(textbox, ctx, palette);
  const defH = (doc.dypFont || 14) * 1.2;
  if (!lines.length) return { x: textbox.l + K_BORDER + K_INDENT, y: textbox.t + K_BORDER, h: defH };
  for (const ln of lines) {
    for (const r of ln.runs) {
      if (cp <= r.cp0 + r.text.length) {
        ctx.font = fontKey(r.style);
        return { x: r.x + ctx.measureText(r.text.slice(0, Math.max(0, cp - r.cp0))).width, y: ln.y, h: ln.h };
      }
    }
  }
  const last = lines[lines.length - 1], lr = last.runs[last.runs.length - 1];
  return { x: lr ? lr.x + lr.w : textbox.l + K_BORDER + K_INDENT, y: last.y, h: last.h };
}

/** Rects covering character range [a,b) — the selection highlight bands. */
export function caretRangeRects(textbox, ctx, palette, a, b) {
  const lines = positionLines(textbox, ctx, palette), rects = [];
  for (const ln of lines) {
    for (const r of ln.runs) {
      const r0 = r.cp0, r1 = r.cp0 + r.text.length;
      const s = Math.max(a, r0), e = Math.min(b, r1);
      if (s >= e) continue;
      ctx.font = fontKey(r.style);
      const x0 = r.x + ctx.measureText(r.text.slice(0, s - r0)).width;
      const x1 = r.x + ctx.measureText(r.text.slice(0, e - r0)).width;
      rects.push({ x: x0, y: ln.y, w: x1 - x0, h: ln.h });
    }
  }
  return rects;
}

/** The original's vaptLtGray stipple — sparse 2-dots-per-row pattern used for
 *  the selected textbox's frame (drawn with FrameRcApt, back clear). */
const APT_LGRAY = [0x22, 0x88, 0x44, 0x11, 0x22, 0x88, 0x44, 0x11];
/** Draw a 1px stippled frame along the edge pixels of (l,t)-(r,b) in the
 *  current fillStyle. */
function dotFrame(ctx, l, t, r, b) {
  const px = (x, y) => { if (APT_LGRAY[y & 7] & (0x80 >> (x & 7))) ctx.fillRect(x, y, 1, 1); };
  for (let x = l; x < r; x++) { px(x, t); px(x, b - 1); }
  for (let y = t + 1; y < b - 1; y++) { px(l, y); px(r - 1, y); }
}
/** The story-box variant: each stipple dot is a white pixel ringed by black,
 *  so the frame reads on both light and dark backgrounds. */
function dotFrameBW(ctx, l, t, r, b) {
  const dots = [];
  const px = (x, y) => { if (APT_LGRAY[y & 7] & (0x80 >> (x & 7))) dots.push([x, y]); };
  for (let x = l; x < r; x++) { px(x, t); px(x, b - 1); }
  for (let y = t + 1; y < b - 1; y++) { px(l, y); px(r - 1, y); }
  ctx.fillStyle = '#000';
  for (const [x, y] of dots) ctx.fillRect(x - 1, y - 1, 3, 3);
  ctx.fillStyle = '#fff';
  for (const [x, y] of dots) ctx.fillRect(x, y, 1, 1);
}

// Text-run rasterization cache. Windows 95 GDI rendered text bilevel — no
// font smoothing — and canvas fillText always antialiases with coverage-linear
// alpha, which reads far heavier than GDI's thin one-pixel stems. Each run is
// therefore rasterized once into an offscreen canvas and its alpha thresholded
// hard: at >=200 the heavy macOS coverage thins to GDI-like solid stems instead
// of fattening into blobs (a lower threshold thickens, gamma softens — both
// visibly wrong against the original). Bitmaps are blitted at integer coords
// (no resampling) and cached per (font, color, text).
const K_RUN_CACHE_MAX = 512;
const runCache = new Map();

/** Invalidate all baked text — glyph bitmaps + doc layouts. Called when a
 *  webfont lands after first paint: canvas text bakes whatever face resolved
 *  at draw time, so a late font would stay a fallback for the session. */
export function clearTextCaches(player) {
  runCache.clear();
  for (const tb of player?.textboxes ?? []) if (tb.rtxt) tb.rtxt._layout = null;
}
let _scratch = null;
const scratchCtx = () => (_scratch ||= document.createElement('canvas').getContext('2d'));
// alpha-erosion: the original rasterized a weight or two lighter than
// CoreText/Skia do at these sizes — drop coverage below K_ALPHA_CUT and
// rescale the rest to 0..255, thinning strokes ~1px while keeping AA edges.
const K_ALPHA_CUT = 90;
const ALPHA_MAP = new Uint8ClampedArray(256);
for (let i = 0; i < 256; i++) ALPHA_MAP[i] = i <= K_ALPHA_CUT ? 0 : Math.round(((i - K_ALPHA_CUT) * 255) / (255 - K_ALPHA_CUT));

// supersample: rasterize runs at K_TEXT_SCALE x size and downscale on blit —
// the rasterizer gets more pixels to work with, so small text keeps smoother,
// better-hinted strokes (closer to the original's light look).
const K_TEXT_SCALE = 3;
const scaleFont = (font, k) => font.replace(/(\d+(?:\.\d+)?)px/, (m, n) => `${+n * k}px`);

// spatial erosion: K_ERODE_PX min-filter passes over the supersampled bitmap —
// each pass physically removes one supersampled pixel (~1/3 output px) from
// every stroke edge, thinning stems the coverage curve alone can't reach.
const K_ERODE_PX = 1;
function erodeAlpha(d, w, h) {
  const tmp = new Uint8ClampedArray(w * h);
  for (let pass = 0; pass < K_ERODE_PX; pass++) {
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        let m = d[(y * w + x) * 4 + 3];
        if (x > 0) m = Math.min(m, d[(y * w + x - 1) * 4 + 3]);
        if (x < w - 1) m = Math.min(m, d[(y * w + x + 1) * 4 + 3]);
        if (y > 0) m = Math.min(m, d[((y - 1) * w + x) * 4 + 3]);
        if (y < h - 1) m = Math.min(m, d[((y + 1) * w + x) * 4 + 3]);
        tmp[y * w + x] = m;
      }
    }
    for (let i = 0; i < w * h; i++) d[i * 4 + 3] = tmp[i];
  }
}

/** Rasterize a text run into a cached bilevel bitmap — returns
 *  {bmp, ax, ay}; blit at (x - ax, y - ay) to land the middle-baseline
 *  point at (x, y). */
function runBitmap(text, font, color, dyp, synbold, plain?) {
  const key = font + '|' + color + '|' + text + (synbold ? '|b' : '') + (plain ? '|p' : '');
  let e = runCache.get(key);
  if (e) return e;
  if (runCache.size >= K_RUN_CACHE_MAX) runCache.clear();
  const mc = scratchCtx();
  const k = plain ? 1 : K_TEXT_SCALE; // plain: UI chrome skips supersample + erosion — only movie text thins
  const sfont = k > 1 ? scaleFont(font, k) : font;
  const sdyp = dyp * k;
  mc.font = sfont;
  const mm = mc.measureText(text);
  const asc = mm.fontBoundingBoxAscent || sdyp * 0.8;
  const desc = mm.fontBoundingBoxDescent || sdyp * 0.2;
  const padX = Math.ceil(sdyp * 0.3) + 2, padY = 2;
  const bw = Math.max(1, Math.ceil(mm.width) + padX * 2);
  const bh = Math.max(1, Math.ceil(asc + desc) + padY * 2);
  const bmp = document.createElement('canvas');
  bmp.width = bw; bmp.height = bh;
  const bctx = bmp.getContext('2d', { willReadFrequently: true });
  bctx.font = sfont; bctx.textBaseline = 'alphabetic'; bctx.textAlign = 'left';
  bctx.fillStyle = color;
  bctx.fillText(text, padX, padY + asc);
  if (synbold) bctx.fillText(text, padX + k, padY + asc); // GDI-synthesized bold — regular advances, stems thickened 1px
  if (!plain) {
    const img = bctx.getImageData(0, 0, bw, bh);
    const d = img.data;
    for (let i = 3; i < d.length; i += 4) d[i] = ALPHA_MAP[d[i]];
    erodeAlpha(d, bw, bh);
    bctx.putImageData(img, 0, 0);
  }
  e = { bmp, ax: padX / k, ay: (padY + asc) / k, inv: k };
  runCache.set(key, e);
  return e;
}

/** Draw one text run as a bitmap blit; y is the alphabetic baseline. `plain`
 *  skips the movie-text supersample/erosion (for UI chrome like tooltips). */
export function drawRunText(ctx, text, x, y, font, color, dyp, synbold?, plain?) {
  const cr = runBitmap(text, font, color, dyp, synbold, plain);
  const k = cr.inv || 1;
  ctx.drawImage(cr.bmp, x - cr.ax, y - cr.ay, cr.bmp.width / k, cr.bmp.height / k);
}

/**
 * Draw all visible text boxes for a frame into a 2d context.
 * textbox._scv is the player-managed scroll offset — credits boxes hold the
 * frame and scroll at TEXTBOX_SCROLL_PIXELS_PER_SECOND.
 * sel: {chrome, textbox, a, b, caret} — `chrome` gets the border frame + resize
 * anchors (border click selection); `textbox` gets the text selection/caret
 * (interior click focus). The two are distinct: border selects, interior edits.
 * `sceneCanvas` is the rendered frame the overlay sits on — used to invert the
 * text selection against real pixels (HiliteRc), may be null.
 */
export function drawTextboxes(ctx, textboxes, palette, W, H, sel, sceneCanvas) {
  ctx.clearRect(0, 0, W, H);
  for (const textbox of textboxes) {
    const doc = textbox.rtxt;
    if (!doc) continue;
    const l = textbox.l, t = textbox.t, w = textbox.r - textbox.l, h = textbox.b - textbox.t;
    const bg = fontAttrToColor(doc.acrBack, palette);
    if (bg && bg !== 'invert') { ctx.fillStyle = bg; ctx.fillRect(l, t, w, h); }
    const plines = positionLines(textbox, ctx, palette);
    ctx.save();
    ctx.beginPath();
    ctx.rect(l + K_BORDER, t + K_BORDER, w - 2 * K_BORDER, h - 2 * K_BORDER);
    ctx.clip();
    ctx.textBaseline = 'middle';
    for (const ln of plines) {
      for (const r of ln.runs) {
        const s = r.style;
        ctx.font = fontKey(s);
        const by = ln.y + ln.ascent - s.off; // alphabetic baseline (tavBaseline)
        if (s.back && s.back !== 'invert') { ctx.fillStyle = s.back; ctx.fillRect(r.x, by - r.ascent, r.w, r.h); }
        if (s.fore !== 'invert') {
          ctx.fillStyle = s.fore;
          if (!r.tab) drawRunText(ctx, r.text, r.x, by, ctx.font, s.fore, s.dyp);
          if (s.grfont & 4) ctx.fillRect(r.x, by + Math.max(1, s.dyp / 10), r.w, Math.max(1, s.dyp / 14));
        }
      }
    }
    ctx.restore();
    if (sel && sel.textbox === textbox) {
      // selection: invert the covered spans — the original's HiliteRc inverts
      // the framebuffer byte-wise (palette-index inversion), so the scene
      // behind the box is composited in first, the text drawn normally, and
      // the whole band inverted through the palette table afterwards — glyphs
      // and background alike, exactly the original's framebuffer operation.
      const [a, b] = sel.a < sel.b ? [sel.a, sel.b] : [sel.b, sel.a];
      const inv = inversePalette(palette);
      if (a !== b && inv) {
        const rects = caretRangeRects(textbox, ctx, palette, a, b);
        // composite: scene copy + bg + normal text inside a spare pass —
        // the overlay pixels inside the rects are what gets inverted
        ctx.save();
        ctx.beginPath();
        for (const r of rects) ctx.rect(r.x, r.y, r.w, r.h);
        ctx.clip();
        if (sceneCanvas) {
          const sx = sceneCanvas.width / W, sy = sceneCanvas.height / H;
          ctx.drawImage(sceneCanvas, l * sx, t * sy, w * sx, h * sy, l, t, w, h);
          if (bg && bg !== 'invert') { ctx.fillStyle = bg; ctx.fillRect(l, t, w, h); }
          ctx.textBaseline = 'middle';
          for (const ln of plines) for (const r of ln.runs) {
            const s = r.style;
            const by = ln.y + ln.ascent - s.off;
            if (s.back && s.back !== 'invert') { ctx.fillStyle = s.back; ctx.fillRect(r.x, by - r.ascent, r.w, r.h); }
            if (s.fore !== 'invert') {
              ctx.font = fontKey(s);
              ctx.fillStyle = s.fore;
              if (!r.tab) drawRunText(ctx, r.text, r.x, by, ctx.font, s.fore, s.dyp);
              if (s.grfont & 4) ctx.fillRect(r.x, by + Math.max(1, s.dyp / 10), r.w, Math.max(1, s.dyp / 14));
            }
          }
        }
        ctx.restore();
        for (const r of rects) invertRegionPalette(ctx, r.x, r.y, r.w, r.h, inv);
      }
      if (sel.caret != null) {
        const c = caretRect(textbox, ctx, palette, sel.caret);
        ctx.save();
        ctx.globalCompositeOperation = 'difference'; // inverted caret — visible over any text/background
        ctx.fillStyle = '#fff';
        ctx.fillRect(c.x, c.y, 1, c.h);
        ctx.restore();
      }
    }
    if (sel && sel.chrome === textbox) { // chrome selection: frame + 8 resize anchors on the border band
      if (textbox.fStory) dotFrameBW(ctx, l + 2, t + 2, l + w - 2, t + h - 2); // white core / black rim dots — readable on any fill
      else { ctx.fillStyle = '#ff0'; dotFrame(ctx, l + 2, t + 2, l + w - 2, t + h - 2); }
      const hs = K_BORDER;
      ctx.fillStyle = '#fff'; ctx.strokeStyle = '#000';
      const cx = l + w / 2 - hs / 2, cy = t + h / 2 - hs / 2;
      for (const [hx, hy] of [[l, t], [cx, t], [l + w - hs, t], [l, cy], [l + w - hs, cy], [l, t + h - hs], [cx, t + h - hs], [l + w - hs, t + h - hs]]) {
        ctx.fillRect(hx, hy, hs, hs); ctx.strokeRect(hx + 0.5, hy + 0.5, hs - 1, hs - 1);
      }
    }
  }
}
export { TEXTBOX_SCROLL_PIXELS_PER_SECOND };
