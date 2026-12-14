// Regression coverage for actor event-list editing (addDoAev/_mergeAev) —
// the undo/redo crash class from Sentry 3DMM-WEB-18, where a stale
// processing cursor pointed past events.length.
import { test } from 'vitest';
import assert from 'node:assert/strict';
import { Actor } from '../src/engine/actor.ts';
import { AET } from '../src/format/movie.ts';

const RTEL = () => ({ irpt: 0, dwrOffset: 0, dnfrm: 0 });

/** A minimal runtime actor — event/cursor fields only; Move edits never
 *  touch the template or content library. */
const stubActor = (events: any[], over: Record<string, any> = {}) => Object.assign(Object.create(Actor.prototype), {
  data: { events, dxyzFullRte: { x: 0, y: 0, z: 0 }, nfrmFirst: 1 },
  events,
  route: [{ x: 0, y: 0, z: 0, dwr: 0 }],
  rtel: RTEL(),
  nfrmCur: 5, nfrmFirst: 1,
  iaevCur: 0, iaevFrmMin: 0, iaevActnCur: -1, iaevAddCur: -1,
  smm: [], dxyzSubRte: { x: 0, y: 0, z: 0 }, dxyzRte: { x: 0, y: 0, z: 0 },
  positionDirty: false,
  ...over,
});

test('addDoAev clamps a cursor stale past the event tail (3DMM-WEB-18)', () => {
  const a = stubActor([{ aet: AET.RotF, nfrm: 1, rtel: RTEL(), data: [1, 0, 0] }], { iaevCur: 10 });
  assert.doesNotThrow(() => a.addDoAev(AET.Move, { x: 1, y: 0, z: 0 }));
  assert.equal(a.events.length, 2);
  assert.equal(a.events[1].aet, AET.Move); // landed appended at the tail
  assert.deepEqual(a.dxyzSubRte, { x: 1, y: 0, z: 0 });
});

test('a negative stale cursor clamps to the head', () => {
  const a = stubActor([{ aet: AET.RotF, nfrm: 1, rtel: RTEL(), data: [1, 0, 0] }], { iaevCur: -3 });
  assert.doesNotThrow(() => a.addDoAev(AET.Move, { x: 0, y: 1, z: 0 }));
  assert.equal(a.events[0].aet, AET.Move);
});

test('same-frame Move events merge by accumulating deltas', () => {
  const a = stubActor([{ aet: AET.Move, nfrm: 5, rtel: RTEL(), data: { x: 1, y: 0, z: 0 } }], { iaevCur: 1, iaevFrmMin: 0 });
  a.addDoAev(AET.Move, { x: 2, y: 0, z: 1 });
  assert.equal(a.events.length, 1);
  assert.deepEqual(a.events[0].data, { x: 3, y: 0, z: 1 });
  assert.deepEqual(a.dxyzSubRte, { x: 2, y: 0, z: 1 }); // the delta applied once
});

test('_mergeAev tolerates a missing new event instead of throwing', () => {
  const a = stubActor([{ aet: AET.Move, nfrm: 5, rtel: RTEL(), data: { x: 1, y: 0, z: 0 } }]);
  assert.equal(a._mergeAev(0, 5), 5);
  assert.equal(a.events.length, 1); // untouched
});
