import { describe, expect, it } from 'vitest';
import { PerspectiveCamera, Vector3 } from 'three';
import { unitsPerPixel, zoomAbout } from './cameraMove.ts';

describe('zoomAbout', () => {
  const start = () => ({ position: new Vector3(30, 20, 30), target: new Vector3(0, 3, 0) });
  const corner = new Vector3(8, 6, 4);

  it('keeps the point under the pointer where it is on screen', () => {
    const { position, target } = start();
    const camera = new PerspectiveCamera(50, 1.6, 0.1, 1000);
    const onScreen = () => { camera.position.copy(position); camera.lookAt(target); camera.updateMatrixWorld(); return corner.clone().project(camera); };
    const before = onScreen();
    zoomAbout(position, target, corner, 1.5, 0.5, 400);
    const after = onScreen();
    expect(after.x).toBeCloseTo(before.x, 6);
    expect(after.y).toBeCloseTo(before.y, 6);
  });

  it('stops in front of the face, however hard the wheel is turned', () => {
    const { position, target } = start();
    const side = position.clone().sub(corner).normalize();
    for (let i = 0; i < 100; i++) zoomAbout(position, target, corner, 2, 0.5, 400);
    expect(position.distanceTo(corner)).toBeCloseTo(0.5);
    expect(position.clone().sub(corner).normalize().dot(side)).toBeCloseTo(1);
    zoomAbout(position, target, corner, 0.5, 0.5, 400);
    expect(position.distanceTo(corner)).toBeCloseTo(1);
  });

  it('does not go further out than the far limit', () => {
    const { position, target } = start();
    for (let i = 0; i < 100; i++) zoomAbout(position, target, corner, 0.5, 0.5, 400);
    expect(position.distanceTo(corner)).toBeCloseTo(400);
  });

  it('unitsPerPixel is the height of the view over its pixels', () => {
    expect(unitsPerPixel(90, 10, 1000)).toBeCloseTo(0.02);
  });
});
