import { test } from 'vitest';
import assert from 'node:assert/strict';
import { MoviePlayer, WIT } from '../src/engine/player.ts';
import { SoundQueue } from '../src/engine/sound.ts';
import { movieFile, contentLibrary } from './helpers.ts';

// Integration: step the whole fixture movie headlessly against the real
// .3CN content files. Guards the Kauai scene-state semantics in appState.moviePlayer.js.
test('MoviePlayer steps through every scene to movie end', async () => {
  const p = new MoviePlayer(movieFile(), await contentLibrary());
  assert.equal(p.movie.scenes.length, 3);

  const seen = new Set();
  let steps = 0;
  p.loadScene(0);
  do {
    seen.add(p.sceneIndex);
    assert.ok(++steps < 10000, 'appState.moviePlayer should terminate');
  } while (p.step());

  assert.deepEqual([...seen].sort(), [0, 1, 2]);
  assert.ok(steps > 100, `suspiciously few frames: ${steps}`);
}, 120000); // remote fetch — cold run downloads ~80MB

test('MoviePlayer resolves actor templates and stage presence', async () => {
  const p = new MoviePlayer(movieFile(), await contentLibrary());
  p.loadScene(1); // the scene with actors
  // Patrick is added at frame 30, Sasha enters via an AET.Add at frame 154
  p.gotoFrame(31);
  assert.deepEqual(p.visibleActors.map((a) => a.template.name), ['Patrick']);
  p.gotoFrame(200);
  const names = p.visibleActors.map((a) => a.template.name);
  assert.ok(names.includes('Patrick'), `expected Patrick on stage, got ${names}`);
  assert.ok(names.some((n) => /sasha|dog/i.test(n)), `expected Sasha on stage, got ${names}`);
  for (const a of p.visibleActors) assert.ok(a.rootMatrix.length === 12);
  // no unresolved content for this movie
  assert.deepEqual(p.warnings.filter((w) => /missing template/.test(w)), []);
}, 120000); // remote fetch — cold run downloads ~80MB

test('UntilSnd pause does not hold on looping sounds (VOLCANO stall)', () => {
  // VOLCANO.3mm scene 1 fires an fLoop sound at frame 77, then Pause UntilSnd
  // events at 61/104/121. A loop never ends, so waiting on it froze playback
  // at frame 104 forever; seeking past it "fixed" it by killing the loop.
  const lib = { setMovie() {}, msnd: () => null };
  const q = new SoundQueue(lib as any);
  const player = Object.create(MoviePlayer.prototype);
  Object.assign(player, {
    contentLibrary: lib, actors: new Map(), visibleActors: [], textboxes: [],
    wit: { wit: WIT.UntilSnd }, transition: null, _sndDirty: false,
    isSoundPlaying: () => q.playingOneshot(),
    movie: { scenes: [{ nfrmFirst: 1, nfrmLast: 123, frameEvents: [], startEvents: [], actors: new Map(), textboxes: new Map(), trans: 0 }] },
    sceneIndex: 0,
  });
  player.frame = 104;

  q.channels.set('s:2', { current: { loop: true, stop() {} }, queue: [] });
  assert.equal(q.playing(), true);        // loop still sounds
  assert.equal(q.playingOneshot(), false);
  try { player.step(); } catch { /* stub library can't apply frame 105 */ }
  assert.equal(player.wit, null);         // hold cleared instead of freezing

  // a live one-shot still holds the pause — UntilSnd waits for real sound
  player.wit = { wit: WIT.UntilSnd };
  q.channels.set('s:2', { current: { loop: false, stop() {} }, queue: [] });
  assert.equal(player.step(), true);
  assert.equal(player.wit.wit, WIT.UntilSnd);
});
