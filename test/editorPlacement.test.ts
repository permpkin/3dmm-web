// Original-style actor placement: camera-authored APOS cycling, camera-facing
// Add orientation, live placement commit/cancel as one undo op, 3D-text lift,
// zero-APOS fallback, and floor-crossing ground clamps.
import { test, expect, beforeAll } from 'vitest';
import { movieFile, contentLibrary } from './helpers.ts';
import { yaw } from '../src/engine/mat34.ts';

const ctxStub = () => new Proxy({}, { get: (t, k) => (k === 'measureText' ? () => ({ width: 0 }) : () => {}), set: () => true });
const elStub = () => new Proxy({ style: {}, dataset: {}, classList: { add() {}, remove() {}, toggle() {}, contains: () => false } }, {
  get(t, k) {
    if (k in t) return (t as any)[k];
    if (k === 'getContext') return ctxStub;
    if (k === 'appendChild' || k === 'append' || k === 'insertBefore') return (c: any) => c;
    return () => {};
  },
  set(t, k, v) { (t as any)[k] = v; return true; },
});

let state, edits, history, player, lib;

beforeAll(async () => {
  (globalThis as any).document = {
    getElementById: () => null, createElement: () => elStub(),
    addEventListener: () => {}, removeEventListener: () => {},
    body: elStub(), documentElement: elStub(), hidden: false, visibilityState: 'visible',
  };
  (globalThis as any).Image = class { set src(_v: string) {} };
  (globalThis as any).requestAnimationFrame = () => 0;
  (globalThis as any).cancelAnimationFrame = () => {};
  (globalThis as any).window = globalThis;
  (globalThis as any).addEventListener = () => {};
  (globalThis as any).removeEventListener = () => {};
  state = await import('../src/app/appState.ts');
  edits = (await import('../src/app/edit/movieEdits.ts')).movieEdits;
  history = (await import('../src/app/editHistory.ts')).editHistory;
  const { MoviePlayer } = await import('../src/engine/player.ts');
  lib = await contentLibrary();
  state.appState.setContentLibrary(lib);
  state.appState.setSoundQueue(new Proxy({}, { get: () => () => {} }));
  state.appState.setSceneRenderer(new Proxy({}, { get: () => () => {}, set: () => true }));
  player = new MoviePlayer(movieFile(), lib);
  state.appState.setMoviePlayer(player);
  player.loadScene(0);
}, 120000);

const firstTemplate = () => lib.content.map((chunkyFile) => [...chunkyFile.ofType('TMPL')]).flat()[0];
const addEventOf = (actor) => actor.events[actor.iaevAddCur];

test('camera APOS cycles primary then authored extras and moved placements reuse their slot', () => {
  const cam = { apos: [1, 0, 2], extraApos: [[3, 0, 4], [5, 0, 6]], matrix: [1,0,0,0,1,0,0,0,1,0,0,0], hither: 1, yon: 100 };
  const scene = {};
  expect(edits.nextActorPlacePoint(cam, scene)).toEqual({ x: 1, y: 0, z: 2 });
  expect(edits.nextActorPlacePoint(cam, scene)).toEqual({ x: 3, y: 0, z: 4 });
  edits.reuseActorPlacePoint(cam, scene);
  expect(edits.nextActorPlacePoint(cam, scene)).toEqual({ x: 3, y: 0, z: 4 });
  expect(edits.nextActorPlacePoint(cam, scene)).toEqual({ x: 5, y: 0, z: 6 });
  expect(edits.nextActorPlacePoint(cam, scene)).toEqual({ x: 1, y: 0, z: 2 });
  expect((cam as any)._iaposNext).toBeUndefined(); // cycle state is per scene, never on the shared camera content
  expect(edits.nextActorPlacePoint(cam, {})).toEqual({ x: 1, y: 0, z: 2 }); // a different scene restarts the cycle
});

test('zero APOS projects the original default camera-space depth onto the floor', () => {
  const cam = { apos: [0, 0, 0], extraApos: [], matrix: [1,0,0,0,1,0,0,0,1,10,20,30], hither: 1, yon: 100 };
  expect(edits.nextActorPlacePoint(cam, {})).toEqual({ x: 10, y: 0, z: 5 }); // camera z 30 + default -25
  cam.yon = 20;
  expect(edits.nextActorPlacePoint(cam, {}).z).toBeCloseTo(30 - (20 + 1) / 2, 8); // clipped inside the far plane
});

test('placement inserts at the authored point facing the camera and commits as one undoable op', () => {
  player.loadScene(0);
  const template = firstTemplate();
  const cam = player.camera;
  const count = player.scene.actors.size, undos = history.undos.length;
  const pending = edits.beginPlacement({ cno: template.cno, name: 'placement test' });
  expect(pending?.placement).toBeTruthy();
  expect(player.scene.actors.size).toBe(count + 1);
  expect(history.undos.length).toBe(undos); // live placement is not history until click+release
  const actor = pending.placement.actor, add = addEventOf(actor);
  expect(add.data.x).toBeCloseTo(cam.apos[0], 8);
  expect(add.data.y).toBeCloseTo(cam.apos[1], 8);
  expect(add.data.z).toBeCloseTo(cam.apos[2], 8);
  expect(add.data.ya).toBeCloseTo(yaw(cam.matrix), 8);
  actor.movePlacement(1, 0, 0, false);
  const placedX = add.data.x;
  edits.commitPlacement();
  expect(history.undos.length).toBe(undos + 1);
  history.undo();
  expect(player.scene.actors.size).toBe(count);
  history.redo();
  expect(player.scene.actors.size).toBe(count + 1);
  const redoActor = player.actors.get(pending.placement.prep.chid);
  expect(addEventOf(redoActor).data.x).toBeCloseTo(placedX, 8);
  edits.cancelPlacement(); // no-op safety: the committed placement is no longer pending
});

test('3D text placement starts ten world units above the authored floor point', () => {
  player.loadScene(0);
  const font = lib.content.map((chunkyFile) => [...chunkyFile.ofType('TDF ')]).flat()[0];
  expect(font).toBeTruthy();
  const cam = player.camera;
  const pending = edits.beginPlacement({ tdt: { text: 'X', tdts: 0, tagTdf: { sid: 2, ctg: 'TDF ', cno: font.cno }, tagMtrl: null } });
  expect(pending?.placement).toBeTruthy();
  const add = addEventOf(pending.placement.actor);
  expect(add.data.y).toBeCloseTo(cam.apos[1] + 10, 8);
  edits.cancelPlacement();
  expect(player.scene.actors.has(pending.placement.prep.chid)).toBe(false);
});

test('placement ground mode clamps only floor-crossing vertical movement', () => {
  player.loadScene(0);
  const template = firstTemplate();
  const pending = edits.beginPlacement({ cno: template.cno, name: 'ground test' });
  const actor = pending.placement.actor, add = addEventOf(actor);
  actor.grfactn = 0; // isolate translation from action-driven orientation damping
  actor.dxyzSubRte = { x: add.data.x, y: 2, z: add.data.z };
  add.data.y = 2;
  actor._updateXyzRte();
  actor.movePlacement(0, -5, 0, true);
  expect(actor.xyz.y + actor.dxyzRte.y).toBeCloseTo(0, 8);
  actor.movePlacement(0, 1, 0, true); // airborne movement remains allowed
  expect(actor.xyz.y + actor.dxyzRte.y).toBeCloseTo(1, 8);
  actor.movePlacement(0, -0.5, 0, true); // no crossing -> no clamp
  expect(actor.xyz.y + actor.dxyzRte.y).toBeCloseTo(0.5, 8);
  edits.cancelPlacement();
});
