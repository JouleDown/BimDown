import type { Vector3 } from 'three';

/**
 * Scale the camera's place about `point`: what is under the pointer stays
 * there. `zoom` > 1 comes closer, but not nearer to the point than `near`
 * (nor further than `far`), so the camera stops in front of the face it zooms at.
 * The orbit centre comes along, so the view then turns about what was zoomed at.
 */
export function zoomAbout(position: Vector3, target: Vector3, point: Vector3, zoom: number, near: number, far: number): void {
  const d = position.distanceTo(point);
  if (d < 1e-9 || !(zoom > 0)) return;
  const to = zoom > 1 ? Math.max(d / zoom, Math.min(d, near)) : Math.min(d / zoom, Math.max(d, far));
  const k = to / d;
  for (const v of [position, target]) v.sub(point).multiplyScalar(k).add(point);
}

/** Model units per screen pixel, `depth` in front of the camera. */
export const unitsPerPixel = (fovDeg: number, depth: number, heightPx: number): number =>
  (2 * Math.tan((fovDeg * Math.PI) / 360) * depth) / heightPx;
