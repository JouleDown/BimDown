/**
 * What a drag in progress can change on the plan: the elements it moves, and
 * those near where they were or are now (joined walls, rooms, clearances).
 * The rest keeps its drawing until the drag ends, when everything is drawn
 * afresh; on a large plan that is most of the work of each frame.
 */
import type { EditorState } from './editorTypes.ts';
import { computeBounds, type CanonicalElement } from '../model/elements.ts';
import { isAnnotationTable } from '../annotation/model.ts';
import { metre } from '../annotation/geometry.ts';

interface Box { x: number; y: number; w: number; h: number }

const boxes = new WeakMap<CanonicalElement, Box | null>();
function boxOf(el: CanonicalElement): Box | null {
  let b = boxes.get(el);
  if (b === undefined) boxes.set(el, b = computeBounds([el]));
  return b;
}

const reaches = new WeakMap<object, (el: CanonicalElement) => boolean>();

/** Null: no drag in progress. */
export function dragReach(state: Pick<EditorState, 'preview' | 'document'>): ((el: CanonicalElement) => boolean) | null {
  const { preview, document } = state;
  if (!preview || !document) return null;
  let reach = reaches.get(preview);
  if (reach) return reach;
  // (walls join where they touch)
  const near = 0.4 * metre();
  const isMep = (el: CanonicalElement) => el.discipline === 'mep';
  const sides = new Set<boolean>();
  const moved: Box[] = [];
  for (const [id, was] of preview) {
    for (const el of [was, document.elements.get(id)]) {
      if (el) sides.add(isMep(el));
      const b = el && boxOf(el);
      if (b) moved.push({ x: b.x - near, y: b.y - near, w: b.w + 2 * near, h: b.h + 2 * near });
    }
  }
  reach = el => {
    // Dimensions and tags follow elements that may be anywhere; a room reaches to walls far from its own point
    if (preview.has(el.id) || el.tableName === 'space' || isAnnotationTable(el.tableName)) return true;
    // Ducts and pipes are drawn the same whatever the building does, and the other way round
    if (!sides.has(isMep(el))) return false;
    const b = boxOf(el);
    return !b || moved.some(m => b.x < m.x + m.w && m.x < b.x + b.w && b.y < m.y + m.h && m.y < b.y + b.h);
  };
  reaches.set(preview, reach);
  return reach;
}
