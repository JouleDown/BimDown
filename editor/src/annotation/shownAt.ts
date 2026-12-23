import type { Point } from '../model/elements.ts';

/**
 * How far from their own place the plan shows labels, to keep them off walls
 * and each other (components/PlanLabels.tsx). A tag dragged from there is
 * pinned where it was let go (sync.ts), not that far beside it.
 */
export const shownAt = new Map<string, Point>();
