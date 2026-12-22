import { Box3, Vector3, type Object3D } from 'three';
import { visibleBox } from './cameraFit.ts';

export interface Ground { x: number; y: number; z: number; size: number; cell: number }

/**
 * The ground grid for what is shown under `root`: under the building, never
 * through it. Its lines keep their places while the model grows: centre and
 * size go in whole cells of about 2 m. Loaded meshes (terrain, trees) don't
 * count: they arrive late and would move it. `floor`: nothing is drawn below.
 */
export function groundUnder(root: Object3D, unitsPerMetre: number, floor: number | null): Ground | null {
  const box = visibleBox(root, o => !!o.userData.batch) ?? visibleBox(root);
  if (!box) return null;
  const { min, max } = new Box3(new Vector3(...box.min), new Vector3(...box.max));
  const extent = Math.max(max.x - min.x, max.z - min.z) * 1.5;
  let cell = 2 * unitsPerMetre;
  while (extent / cell > 300) cell *= 2;
  const gap = 0.02 * unitsPerMetre;
  return {
    x: Math.round((min.x + max.x) / 2 / cell) * cell,
    y: Math.max(min.y - gap, floor === null ? -Infinity : floor + gap),
    z: Math.round((min.z + max.z) / 2 / cell) * cell,
    size: Math.max(10, Math.ceil(extent / cell / 2) * 2) * cell,
    cell,
  };
}
