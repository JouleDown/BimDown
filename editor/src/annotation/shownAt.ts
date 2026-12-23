import { useSyncExternalStore } from 'react';
import type { Point } from '../model/elements.ts';

/**
 * Labels the plan shows beside their own place, to keep them off walls and
 * each other (components/PlanLabels.tsx): that place, and how far beside it.
 * A tag dragged from there is pinned where it was let go (sync.ts).
 * `height`: of the label, screen px.
 */
export const shownAt = new Map<string, { of: Point; by: Point; height?: number }>();

let version = 0;
const listeners = new Set<() => void>();
export function labelsPlaced(): void { version++; for (const l of listeners) l(); }
const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };
/** Renders again when the labels have been placed anew. */
export const useLabelsPlaced = (): number => useSyncExternalStore(subscribe, () => version, () => version);

/** How far beside `place` label `id` is shown. */
export function shownBeside(id: string, place: Point): Point {
  const s = shownAt.get(id);
  return s && Math.hypot(s.of.x - place.x, s.of.y - place.y) < 1e-6 ? s.by : { x: 0, y: 0 };
}

/** The middle of label `id`, and from there up to its top edge in screen px. It goes along while its element is dragged. */
export function labelTop(id: string, place: Point): Point & { px: number } | null {
  const s = shownAt.get(id);
  return s?.height ? { x: place.x + s.by.x, y: place.y + s.by.y, px: s.height / 2 } : null;
}
