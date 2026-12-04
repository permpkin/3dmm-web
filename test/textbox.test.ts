// Textbox layout semantics — verified against the original's RTXT2.CPP:
// line feeds are ignored entirely, tabs advance to dxpTab stops, authored
// leading spaces are layout, and wrapping happens at the border-inset width.
import { test } from 'vitest';
import assert from 'node:assert/strict';
import { layoutTextDocument, positionLines } from '../src/render/textbox.ts';

// deterministic measureText stub — 10px per char, fixed ascent/descent
const ctx = {
  font: '',
  measureText: (t) => ({ width: t.length * 10, fontBoundingBoxAscent: 8, fontBoundingBoxDescent: 2 }),
};
const doc = (text): any => ({ text, mpes: [], font: 'Comic Sans MS', dypFont: 14 });
const tbox = (text, l = 0, t = 0, r = 200, b = 100) => ({ rtxt: doc(text), l, t, r, b });

test('line feeds are ignored — zero width, no runs', () => {
  const lines = positionLines(tbox('a\r\nb'), ctx, null);
  assert.equal(lines.length, 2);
  assert.deepEqual(lines[1].runs.map((r) => r.text), ['b']); // the \n produces no run
});

test('tabs advance to the next dxpTab stop (18px)', () => {
  const lines = positionLines(tbox('\t\ta'), ctx, null);
  const [t1, t2, a] = lines[0].runs;
  assert.equal(t1.w, 18);  // 0 -> first stop
  assert.equal(t2.w, 18);  // 18 -> second stop
  assert.equal(a.x - t1.x, 36);
});

test('tab stops are absolute — partial offsets round up to the next stop', () => {
  const lines = positionLines(tbox('a\tb'), ctx, null); // 'a' is 10px wide in the stub
  const [, tab] = lines[0].runs;
  assert.equal(tab.w, 8); // 10 -> 18
});

test('authored leading spaces are preserved on paragraph-first lines', () => {
  const lines = positionLines(tbox('    ab'), ctx, null);
  assert.equal(lines[0].runs[0].text, '    '); // spaces are layout, not dropped
});

test('leading spaces are still dropped on wrapped continuation lines', () => {
  const lines = positionLines(tbox('aa aa aa aa aa aa aa aa aa aa aa'), ctx, null); // 310px of text in a 190px wrap
  assert.ok(lines.length > 1);
  assert.notEqual(lines[1].runs[0]?.text.trim(), '');
});

test('wrap width is box width minus borders only (w - 10)', () => {
  const tb = tbox('x'.repeat(18), 0, 0, 200, 100); // 180px of text fits exactly in 190
  assert.equal(positionLines(tb, ctx, null).length, 1);
  const tb2 = tbox('x'.repeat(19) + ' x', 0, 0, 200, 100); // final word doesn't fit -> wraps
  assert.equal(positionLines(tb2, ctx, null).length, 2);
});

test('layout cache invalidates when wrap width changes', () => {
  const d = doc('xx xx xx xx xx xx xx xx xx xx'); // 290px — wraps at 190
  d.wrapW = 500;
  assert.equal(layoutTextDocument(d, ctx, null).length, 1);
  const tb = { rtxt: d, l: 0, t: 0, r: 200, b: 100 };
  assert.ok(positionLines(tb, ctx, null).length > 1); // re-laid-out at the narrower width
});
