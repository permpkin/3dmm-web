// Editor mouse movement uses the original camera-yaw-only matrix rather than
// ray/plane intersections — regression coverage for near-level cameras like
// GE-Black Background, where ground rays can miss or become unstable.
import { test, expect } from 'vitest';
import * as THREE from 'three';
import { Renderer, toMatrix4, WIDTH, HEIGHT } from '../src/render/renderer.ts';
import { contentLibrary } from './helpers.ts';

const rendererFor = (matrixWorld) => {
  const r = Object.create(Renderer.prototype);
  r.camera = { matrixWorld };
  return r;
};
const pickingRendererFor = (cam) => {
  const r = Object.create(Renderer.prototype);
  const camera = new THREE.PerspectiveCamera(cam.fov * 180 / Math.PI, WIDTH / HEIGHT, cam.hither, cam.yon);
  camera.matrixAutoUpdate = false;
  camera.matrixWorld.copy(toMatrix4(cam.matrix));
  camera.matrixWorldInverse.copy(camera.matrixWorld).invert();
  r.camera = camera;
  r._ray = new THREE.Raycaster(); r._ndc = new THREE.Vector2(); r._pv = new THREE.Vector3();
  return r;
};
const actorAtZ = (z) => ({ xyz: { z }, dxyzRte: { z: 0 } });

test('black-background camera maps vertical mouse movement to near/far without ground intersection', async () => {
  const lib = await contentLibrary();
  const bkgd = lib.bkgd({ ctg: 'BKGD', cno: 11 }); // GE-Black Background
  const cam = lib.camera(bkgd, 0);
  const r = pickingRendererFor(cam);
  const d = r.mouseDeltaToWorld(0, 10, 0, actorAtZ(0));
  expect(d.x).toBeCloseTo(0, 8);
  expect(d.y).toBe(0); // pitch is intentionally ignored
  expect(d.z).toBeCloseTo(-0.22, 8); // mouse up = farther into the scene
  const near = r.mouseDeltaToWorld(0, -10, 0, actorAtZ(0));
  expect(near.z).toBeCloseTo(0.22, 8); // mouse down = nearer to the camera
  const arrow = r.mouseDeltaToWorld(0, 0, 10, actorAtZ(0));
  expect(arrow.y).toBeCloseTo(0.22, 8); // up arrow = world Y in ground/XZ mode
  expect(arrow.z).toBeCloseTo(0, 8);
});

test('XY mode maps vertical mouse movement to world Y and arrow depth to near/far', async () => {
  const lib = await contentLibrary();
  const bkgd = lib.bkgd({ ctg: 'BKGD', cno: 11 });
  const cam = lib.camera(bkgd, 0);
  const r = rendererFor(toMatrix4(cam.matrix));
  const up = r.mouseDeltaToWorld(0, 10, 0, actorAtZ(0), { xy: true });
  expect(up.y).toBeCloseTo(0.22, 8);
  expect(up.z).toBeCloseTo(0, 8);
  const far = r.mouseDeltaToWorld(0, 0, 10, actorAtZ(0), { xy: true });
  expect(far.y).toBe(0);
  expect(far.z).toBeCloseTo(-0.22, 8);
});

test('mouse movement follows camera yaw for horizontal and near/far axes', () => {
  const m = new THREE.Matrix4().makeRotationY(Math.PI);
  m.setPosition(0, 0, 20);
  const r = rendererFor(m);
  const d = r.mouseDeltaToWorld(10, 10, 0, actorAtZ(0));
  expect(d.x).toBeCloseTo(-0.22, 8); // screen right after a 180° turn
  expect(d.z).toBeCloseTo(0.22, 8);  // mouse up is farther along the turned view
  expect(d.y).toBe(0);
});

test('recording movement uses the original 10x scale', async () => {
  const m = new THREE.Matrix4();
  m.setPosition(0, 20, 20);
  const r = rendererFor(m);
  const compose = r.mouseDeltaToWorld(0, 10, 0, actorAtZ(0));
  const record = r.mouseDeltaToWorld(0, 10, 0, actorAtZ(0), { record: true });
  expect(record.z / compose.z).toBeCloseTo(10, 8);
});
