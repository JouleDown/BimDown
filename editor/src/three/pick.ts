import { metre } from '../annotation/geometry.ts';
import { Raycaster, Vector2, type Camera, type Intersection, type Object3D, type Vector3, type WebGLRenderer } from 'three';
import { isPointVisible } from './clipHit.ts';
import { resolveBatchElementId } from './staticBatch.ts';

/** The element an intersection belongs to: a batch's vertex range, an instance, a section cap's triangle or a tagged object. */
function resolveElementId(hit: Intersection): string | null {
  const batched = resolveBatchElementId(hit);
  if (batched !== undefined) return batched;
  for (let obj: Object3D | null = hit.object; obj; obj = obj.parent) {
    if (obj.userData.indexToId && hit.instanceId !== undefined) return obj.userData.indexToId[hit.instanceId] ?? null;
    if (obj.userData.faceToId && hit.faceIndex != null) return obj.userData.faceToId[hit.faceIndex] || null;
    if (obj.userData.elementId) return obj.userData.elementId as string;
  }
  return null;
}

/** Hidden floors are not hit (three's raycaster looks at them all the same). */
function isShown(obj: Object3D | null): boolean {
  for (; obj; obj = obj.parent) if (!obj.visible) return false;
  return true;
}

export interface ScenePick { id: string; point: Vector3 }

const raycaster = new Raycaster();

/** Where a screen point is on the canvas (-1 … 1), with the ray through it. */
export function rayAt(clientX: number, clientY: number, gl: WebGLRenderer, camera: Camera): Raycaster {
  raycaster.params.Line = { threshold: 0.5 * metre() };
  const rect = gl.domElement.getBoundingClientRect();
  raycaster.setFromCamera(new Vector2(
    ((clientX - rect.left) / rect.width) * 2 - 1,
    -((clientY - rect.top) / rect.height) * 2 + 1,
  ), camera);
  return raycaster;
}

/** The element in front at a screen point. */
export function pickElement(clientX: number, clientY: number, gl: WebGLRenderer, camera: Camera, scene: Object3D): ScenePick | null {
  for (const hit of rayAt(clientX, clientY, gl, camera).intersectObjects(scene.children, true)) {
    if (!isPointVisible(hit.point, gl.clippingPlanes) || !isShown(hit.object)) continue;
    const id = resolveElementId(hit);
    if (id) return { id, point: hit.point };
  }
  return null;
}
