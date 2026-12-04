// Boot splash view — replaces the #boot DOM overlay. Draws the splash art
// cover-fit, with the progress bar + caption once segment() is armed.
import { View, UI_WIDTH, UI_HEIGHT, uiRoot } from './root.ts';
import { Element } from './element.ts';
import { textureCache } from './textureCache.ts';
import { localizer } from '../localization.ts';
import { version } from '../../../package.json';
import { CURSORS } from './cursorManager.ts';

/** Action button shown with a fatal boot notice — either reloads the page
 *  (connection retry: boot reruns from a clean module state) or opens an
 *  external help page in a new tab (WebGL instructions). */
class BootActionButton extends Element {
  constructor() {
    super(UI_WIDTH / 2 - 55, 292, 110, 30);
    this.cursor = CURSORS.pointer;
    this.visible = false;
    this.hover = false;
    this.label = '';
    this.href = null;
  }
  /** Show with `label`, centered under the notice; `href` opens in a new tab,
   *  otherwise the click reloads the page. */
  configure(label, href = null) {
    this.label = label; this.href = href;
    const font = "bold 14px 'Comic Sans MS', 'Comic Neue', cursive, sans-serif";
    let textW = label.length * 8; // rough fallback when no canvas measurer exists (tests)
    try {
      const ctx = typeof document !== 'undefined' ? document.createElement('canvas').getContext('2d') : null;
      if (ctx) { ctx.font = font; const w = ctx.measureText(label)?.width; if (w > 0) textW = Math.ceil(w); }
    } catch { /* fall back to the rough estimate */ }
    this.w = textW + 32; this.x = (UI_WIDTH - this.w) / 2;
    this.visible = true; this.dirty();
  }
  /** Paint a simple high-contrast button over the dimmed splash. */
  draw(ctx) {
    ctx.fillStyle = this.hover ? '#2f6fd8' : '#2458ad';
    ctx.fillRect(0, 0, this.w, this.h);
    ctx.strokeStyle = '#d8d8d8'; ctx.strokeRect(0.5, 0.5, this.w - 1, this.h - 1);
    ctx.fillStyle = '#fff'; ctx.font = "bold 14px 'Comic Sans MS', 'Comic Neue', cursive, sans-serif";
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(this.label, this.w / 2, this.h / 2 + 1);
  }
  /** Hover brighten. */
  onPointerEnter() { this.hover = true; this.dirty(); }
  /** Remove the hover face. */
  onPointerLeave() { this.hover = false; this.dirty(); }
  /** Open the help page or retry boot from scratch. */
  onClick() { if (this.href) window.open(this.href, '_blank', 'noopener'); else location.reload(); }
}

/** Boot splash — owns the canvas until `done()` pops it; `show(name)` swaps
 *  art, `segment(weight)` arms weighted progress tickers. */
class BootView extends View {
  /** Build the art + progress-bar elements. */
  constructor() {
    super();
    this.interactive = true; // swallow clicks while booting
    this.art = 'splash';
    this.progress = -1;  // <0 hidden
    this.caption = '';
    this.artEl = new class extends Element {
      constructor() { super(0, 0, UI_WIDTH, UI_HEIGHT); this.pickable = false; }
      /** Paint the splash art cover-fit (placeholder text while it decodes). */
      draw(ctx) {
        ctx.fillStyle = '#000'; ctx.fillRect(0, 0, this.w, this.h);
        const image = textureCache.image(this._root.art, () => this._root.invalidate());
        if (!textureCache.isReady(image)) { // text placeholder until the art lands
          ctx.fillStyle = '#ccc'; ctx.font = '20px sans-serif'; ctx.textAlign = 'center';
          ctx.fillText('loading...', this.w / 2, this.h / 2);
          return;
        }
        ctx.imageSmoothingEnabled = false;
        const s = Math.max(this.w / image.naturalWidth, this.h / image.naturalHeight);
        const w = image.naturalWidth * s, h = image.naturalHeight * s;
        ctx.drawImage(image, (this.w - w) / 2, (this.h - h) / 2, w, h);
      }
    };
    this.artEl._root = this;
    this.add(this.artEl);
    this.add(new class extends Element { // progress bar + caption, bottom-center
      constructor() { super(0, 0, UI_WIDTH, UI_HEIGHT); this.pickable = false; }
      /** Paint the fatal notice, or the progress bar + caption (nothing
       *  while progress < 0). The bar sits at 27%/72% like the shipped
       *  boot — the gap between the film-strip art and the credits block. */
      draw(ctx) {
        const r = this._root;
        if (r.fatal) return this._drawFatal(ctx, r.fatal);
        if (r.progress < 0) return;
        const bw = 294, bh = 16, bx = 173, by = 346; // left 27%, top 72% of 640x480
        ctx.fillStyle = '#0c0c0c'; ctx.fillRect(bx, by, bw, bh);
        ctx.fillStyle = '#0a56c8'; ctx.fillRect(bx, by, bw * Math.min(1, r.progress), bh);
        ctx.strokeStyle = '#555'; ctx.strokeRect(bx + 0.5, by + 0.5, bw - 1, bh - 1); // sunken bevel: dark top/left...
        ctx.strokeStyle = '#d8d8d8'; ctx.beginPath(); ctx.moveTo(bx + bw - 0.5, by + 0.5); ctx.lineTo(bx + bw - 0.5, by + bh - 0.5); ctx.lineTo(bx + 0.5, by + bh - 0.5); ctx.stroke(); // ...light bottom/right
        if (r.caption) {
          ctx.fillStyle = '#666'; ctx.font = "bold 13px 'Comic Sans MS', 'Comic Neue', cursive, sans-serif";
          ctx.textAlign = 'center'; ctx.fillText(r.caption, UI_WIDTH / 2, by + bh + 22);
        }
      }
      /** Fatal boot notice — dim the splash and center the word-wrapped message. */
      _drawFatal(ctx, msg) {
        ctx.fillStyle = 'rgba(0,0,0,.7)'; ctx.fillRect(0, 0, this.w, this.h);
        ctx.font = "bold 14px 'Comic Sans MS', 'Comic Neue', cursive, sans-serif";
        ctx.fillStyle = '#eee'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        const lines: string[] = [], maxW = this.w - 160;
        let line = '';
        for (const w of String(msg).split(/\s+/)) { // word-wrap
          const t = line ? `${line} ${w}` : w;
          if (line && ctx.measureText(t).width > maxW) { lines.push(line); line = w; } else line = t;
        }
        if (line) lines.push(line);
        const lh = 20, y0 = this.h / 2 - (lines.length - 1) * lh / 2;
        lines.forEach((l, i) => ctx.fillText(l, this.w / 2, y0 + i * lh));
      }
    })._root = this;
    this.actionButton = this.add(new BootActionButton());
    this.add(new class extends Element { // version plate, bottom-right — inert here (no changelog easel until the app is up)
      constructor() { super(586, 465, 51, 14); this.pickable = false; }
      /** Paint the black-backed version strip, same geometry as the studio one. */
      draw(ctx) {
        ctx.fillStyle = '#000'; ctx.fillRect(0, 0, this.w, this.h);
        ctx.fillStyle = '#bbb'; ctx.font = "bold 9px 'Comic Sans MS', 'Comic Neue', cursive, sans-serif";
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText(localizer.translate('ui.version', { version }), this.w / 2, this.h / 2, this.w - 2);
      }
    }());
  }

  segments: { w: number; f: number }[] = [];

  /** Dismiss the splash — fades the canvas BootView off the stack. */
  done = () => uiRoot.pop('fade');

  /** Fatal boot failure — drop the progress UI and paint `msg` instead.
   *  `button` is `{label, href?}`: with href the button opens that page in a
   *  new tab, without it the button reloads (the connection retry). */
  fail = (msg, button = null) => {
    this.progress = -1; this.fatal = msg;
    this.actionButton.visible = false;
    if (button) this.actionButton.configure(button.label, button.href ?? null);
    this.invalidate();
  };

  /** Arm a weighted progress segment; returns a ticker (fraction, caption?). */
  segment = (w) => {
    const s = { w, f: 0 };
    this.segments.push(s);
    return (f, cap?) => {
      if (f > s.f) s.f = Math.min(1, f);
      const tot = this.segments.reduce((a, x) => a + x.w * x.f, 0) / this.segments.reduce((a, x) => a + x.w, 0);
      this.progress = tot;
      if (cap != null) this.caption = cap;
      this.invalidate();
    };
  };

  /** Setter shim for callers that assigned the old DOM caption's textContent. */
  captionEl = { set textContent(v) { bootView.caption = v; bootView.invalidate(); } };
}

export const bootView = new BootView();
