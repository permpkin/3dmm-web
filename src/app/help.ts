// Kauai-style hypertext help — the original's HTOP topics compiled from the
// open-source .cht files into helpTopics.json. Two surfaces share the same
// renderer: easel dwell tooltips (which end in a gem + hot "More help" line)
// and the hot-help window that clicking that line opens (kgobBalloonHotHelp —
// the same flat gray tooltip.bmp tile, dismissed by any click or key).
import topics from './helpTopics.json';
import { baseUrl } from './resources.ts';
import { Element } from './ui/element.ts';
import { uiRoot } from './ui/root.ts';
import { drawRunText } from '../render/textbox.ts';
import { gortFlexSegments } from './ui/tooltips.ts';
import { uiSounds } from './ui/uiSounds.ts';

const FONT = (size, italic) => `${italic ? 'italic ' : ''}${size}px 'Comic Sans MS', 'Comic Neue', cursive, sans-serif`;
const SIZE = 12, PITCH = 16; // measured from the original's balloons — cap height ~9 logical px
const PURPLE = '#5544aa', BLACK = '#000';
// Embedded bitmap objects — gem plus the studio bitmaps referenced in topics.
const gemImage = new Image(); gemImage.src = baseUrl + 'textures/tipgem.png';
if (typeof window !== 'undefined') (window as any).__tipGem = gemImage; // shared with the tooltip renderer (tooltips.ts)
const OBJECT_IMAGES: Record<string, HTMLImageElement> = {};
const imageFor = (ref) => {
  if (ref === '_gobTipGem' || ref === 'helppic1016_bmp' || ref === '0x16102') return gemImage.complete && gemImage.naturalWidth ? gemImage : null;
  return OBJECT_IMAGES[ref] || null;
};

const meas = document.createElement('canvas').getContext('2d');
const measure = (text, font, size, bold) => {
  meas.font = FONT(size, font & 4);
  const w = meas.measureText(text).width;
  return bold & 1 ? w + 1 : w; // GDI synthesized bold adds a pixel of overprint
};

/** Lay out a help topic: explicit \r\n breaks + word wrap at maxW, bullet
 *  glyphs, tab stops, inline bitmap objects, and hot-group link spans.
 *  Returns {lines, w, h, hot:[{x0,y0,x1,y1,topic}]}. */
export function layoutHelpTopic(key, maxW) {
  const t = (topics as any)[key];
  if (!t) return null;
  const runs = t.runs as [number, string, number, number, number][];
  const objs = new Map((t.objs as [number, number][]).map(([cp, item]) => [cp, item]));
  const agpa = t.agpa as any[];
  // flatten into cp-ordered segments with style
  type Tok = { text?: string; font?: number; clr?: number; grp?: number; img?: any; ref?: string; br?: boolean; tab?: boolean };
  const toks: Tok[] = [];
  for (const [cpStart, seg, font, clr, grp] of runs) {
    let cp = cpStart;
    for (const ch of seg) {
      if (ch === '\r' || ch === '\n') { toks.push({ br: true }); cp++; continue; }
      if (ch === '\x01') { // inline object — bitmap from the agpa item
        const item = objs.get(cp);
        const a = item != null ? agpa[item - 1] : null;
        toks.push({ img: a ? imageFor(a.ref) : null, grp, ref: a?.ref });
        cp++; continue;
      }
      if (ch === '\t') { toks.push({ tab: true, grp }); cp++; continue; }
      const c = ch === '\x95' ? '•' : ch;
      const last = toks[toks.length - 1];
      if (last && last.text != null && last.font === font && last.clr === clr && last.grp === grp) last.text += c;
      else toks.push({ text: c, font, clr, grp });
      cp++;
    }
  }
  // split text tokens into word tokens at spaces, keeping style; explicit breaks at \r\n
  const words: Tok[] = [];
  let first = true;
  for (const tk of toks) {
    if (tk.text == null) { words.push(tk); continue; }
    for (const part of tk.text.split(/(\s+)/).filter((w) => w.length)) words.push({ ...tk, text: part });
  }
  const flat: Tok[] = words;
  // layout lines
  const lines: any[] = [];
  let line: any = { runs: [], y: 0, x: 0, h: PITCH };
  const newline = () => { lines.push(line); line = { runs: [], y: 0, x: 0, h: PITCH }; };
  for (const tk of flat) {
    if (tk.br) { newline(); continue; }
    if (tk.tab) { const adv = 14 - (line.x % 14 || 0) + 0; line.x += Math.max(6, 14 - (line.x % 14)); continue; }
    if (tk.img !== undefined) {
      const w = tk.img ? tk.img.naturalWidth : 14, h = tk.img ? tk.img.naturalHeight : 14;
      line.runs.push({ img: tk.img, x: line.x, w, h, grp: tk.grp, ref: tk.ref });
      line.x += w + 4; line.h = Math.max(line.h, h + 4);
      continue;
    }
    const size = SIZE;
    const w = measure(tk.text, FONT(size, tk.font & 4), size, tk.font);
    if (line.x + w > maxW && line.x > 0 && !/^\s+$/.test(tk.text)) newline();
    if (line.x === 0 && /^\s+$/.test(tk.text)) continue;
    line.runs.push({ text: tk.text, x: line.x, w, font: tk.font, clr: tk.clr, grp: tk.grp });
    line.x += w;
  }
  lines.push(line);
  // vertical positions
  let y = 0, maxw = 0;
  for (const l of lines) { l.y = y; y += l.h; maxw = Math.max(maxw, l.x); }
  // hot spans: contiguous grp runs on a line
  const hot: any[] = [];
  for (const l of lines) {
    for (const r of l.runs) {
      if (!r.grp) continue;
      const topic = linkForGroup(t, r.grp);
      if (!topic) continue;
      hot.push({ x0: r.x, y0: l.y, x1: r.x + r.w, y1: l.y + l.h, topic });
    }
  }
  return { lines, w: maxw, h: y, hot, topic: t };
}
/** Resolve a hot group's target topic — topiclink agpa items carry the group id in b. */
function linkForGroup(t, grp) {
  for (const a of t.agpa) if (a.kind === 'topiclink' && a.b === grp) return a.ref;
  // fallback: single topiclink in the topic applies to any group
  const links = t.agpa.filter((a) => a.kind === 'topiclink');
  return links.length ? links[0].ref : null;
}

/** Paint a laid-out topic into a content rect. */
export function drawHelpTopic(ctx, lay, ox, oy) {
  for (const l of lay.lines) for (const r of l.runs) {
    const base = oy + l.y + Math.round(SIZE * 1.06);
    if (r.img) { if (r.img.naturalWidth) ctx.drawImage(r.img, ox + r.x, oy + l.y + Math.round((l.h - r.h) / 2)); continue; }
    drawRunText(ctx, r.text, ox + r.x, base, FONT(SIZE, r.font & 4), r.clr === 10 ? PURPLE : BLACK, SIZE, r.font & 1, 1);
  }
}

// The hot-help window — same flat gray tile as tooltips, dismissed by ANY
// click or keypress (the original filters cidMouseDown/cidKey → DestroyThis),
// except clicks on hot text inside, which open the linked topic in its place.
const TILE_HZ = [4, 160, 8, 0, 0, 0, 4], TILE_VZ = [3, 50, 8, 0, 0, 0, 3];
const PADL = 14, PADT = 8, PADR = 10, PADB = 8, WRAP = 260;
class HotHelpWindow extends Element {
  constructor(topicKey) {
    const lay = layoutHelpTopic(topicKey, WRAP);
    const W = PADL + Math.min(WRAP, Math.max(120, lay?.w || 120)) + PADR;
    const H = PADT + (lay?.h || 20) + PADB;
    super(Math.round(Math.max(4, Math.min(640 - W - 4, 100))), Math.round(Math.max(4, Math.min(480 - H - 4, 100))), Math.round(W), Math.round(H));
    this.lay = lay; this.topicKey = topicKey;
    this.pickable = true;
  }
  draw(ctx) {
    if (!gemImage.complete) { /* images share the tooltip.png tile via tooltips.ts — draw fallback gray */ }
    const img = (window as any).__tipTile as HTMLImageElement;
    ctx.imageSmoothingEnabled = false;
    if (img?.naturalWidth)
      for (const [sy, sh, dy, dh] of gortFlexSegments(TILE_VZ, this.h))
        for (const [sx, sw, dx, dw] of gortFlexSegments(TILE_HZ, this.w))
          ctx.drawImage(img, sx, sy, sw, sh, dx, dy, dw, dh);
    else { ctx.fillStyle = '#c4c4c4'; ctx.fillRect(0, 0, this.w, this.h); ctx.strokeStyle = '#000'; ctx.strokeRect(0.5, 0.5, this.w - 1, this.h - 1); }
    if (this.lay) drawHelpTopic(ctx, this.lay, PADL, PADT);
  }
  /** Hit a hot span? open its topic instead. */
  hitHot(px, py) {
    if (!this.lay) return null;
    for (const h of this.lay.hot)
      if (px >= PADL + h.x0 && px < PADL + h.x1 && py >= PADT + h.y0 && py < PADT + h.y1) return h.topic;
    return null;
  }
}

/** Hot-help window manager — a single live window above everything; any
 *  click or key dismisses it (hot-text clicks navigate first). */
class HotHelp {
  window: HotHelpWindow | null = null;
  open = (topicKey) => {
    if (!(topics as any)[topicKey]) return;
    this.close();
    this.window = new HotHelpWindow(topicKey);
    uiRoot.tips.add(this.window);
    uiRoot.invalidate();
  };
  close = () => {
    if (this.window) { uiRoot.tips.remove(this.window); uiRoot.invalidate(); }
    this.window = null;
  };
  install = () => {
    document.addEventListener('pointerdown', (e) => {
      if (!this.window) return;
      // click inside on hot text navigates; anything else dismisses
      const r = uiRoot.canvas.getBoundingClientRect();
      const vx = (e.clientX - r.left) / r.width * 640, vy = (e.clientY - r.top) / r.height * 480;
      const [ax, ay] = this.window.abs();
      const lx = vx - ax, ly = vy - ay;
      if (lx >= 0 && ly >= 0 && lx < this.window.w && ly < this.window.h) {
        const nav = this.window.hitHot(lx, ly);
        if (nav) { uiSounds.play('gemtip'); this.open(nav); return; }
      }
      this.close();
    }, true);
    document.addEventListener('keydown', () => this.close(), true);
  };
}
export const hotHelp = new HotHelp();
hotHelp.install();
