import type { Point } from '../model/elements.ts';

/**
 * Labels the plan shows beside their own place, to keep them off walls and
 * each other (components/PlanLabels.tsx): that place, and how far beside it.
 * A tag dragged from there is pinned where it was let go (sync.ts).
 */
export const shownAt = new Map<string, { of: Point; by: Point }>();

/** How far beside `place` label `id` is shown. */
export function shownBeside(id: string, place: Point): Point {
  const s = shownAt.get(id);
  return s && Math.hypot(s.of.x - place.x, s.of.y - place.y) < 1e-6 ? s.by : { x: 0, y: 0 };
}
