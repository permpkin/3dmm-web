// AudioTimeline regression coverage — UntilSnd waits must ignore loops in
// export just like live playback (a loop placement is end=Infinity, so the
// old code held the wait to the 30-minute cap).
import { test } from 'vitest';
import assert from 'node:assert/strict';
import { AudioTimeline } from '../src/app/videoExport.ts';

const oneShot = { buf: { duration: 2 }, vlm: 1, loop: false, cno: 1 };
const loop = { buf: { duration: 2 }, vlm: 1, loop: true, cno: 2 };

test('playingAt ignores a live loop but honors a live one-shot', () => {
  const t = new AudioTimeline();
  t._enqueue('s:2', { ...loop }, false, 0);
  assert.equal(t.playingAt(0.5), false); // loop sounds forever — cannot gate a wait
  t._enqueue('s:4', { ...oneShot }, false, 0);
  assert.equal(t.playingAt(0.5), true);
  assert.equal(t.playingAt(2.5), false); // one-shot drained
});

test('playingAt honors queued one-shots, skips queued loops', () => {
  const t = new AudioTimeline();
  t._enqueue('s:2', { ...oneShot }, false, 0);
  t._enqueue('s:2', { ...loop }, true, 0); // queued behind the one-shot
  assert.equal(t.playingAt(1), true);    // one-shot still sounding
  assert.equal(t.playingAt(2.5), false); // only a loop remains — must not hold
});
