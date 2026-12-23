/**
 * Where the walls around a point leave a room open: each loose wall end is
 * joined to the nearest other loose end or wall, and the joints the region
 * around the point then needs are the gaps.
 */
import { metre } from '../annotation/geometry.ts';
import type { LineElement, Point } from '../model/elements.ts';
import { deriveSpaceBoundary } from './spaceBoundary.ts';
import { nearestPointOnSegment } from '../utils/snap.ts';

/** The widest opening taken for a gap, in metres; beyond it the side has no wall. */
const MAX_GAP = 8;

const dist = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);

export function roomGaps(p: Point, walls: LineElement[]): { polygon: Point[]; gaps: [Point, Point][] } | null {
  const m = metre(), tol = 0.001 * m;
  const nearestOn = (q: Point, w: LineElement) => nearestPointOnSegment(q, w.start, w.end);
  const loose = walls.flatMap(w => [w.start, w.end].filter(q => !walls.some(o => o !== w && dist(q, nearestOn(q, o)) <= tol)).map(at => ({ at, wall: w })));
  const gaps: [Point, Point][] = [];
  for (const e of loose) {
    const to = [
      ...loose.filter(o => o !== e).map(o => o.at),
      ...walls.filter(w => w !== e.wall).map(w => nearestOn(e.at, w)),
    ].map(q => ({ q, d: dist(e.at, q) })).filter(c => c.d > tol && c.d <= MAX_GAP * m).sort((a, b) => a.d - b.d)[0];
    if (to && !gaps.some(([a, b]) => dist(a, to.q) <= tol && dist(b, e.at) <= tol)) gaps.push([e.at, to.q]);
  }
  if (gaps.length === 0) return null;
  const joints = gaps.map(([start, end], i) => ({ ...walls[0], id: `gap-${i}`, start, end, arc: undefined, strokeWidth: 0 }) as LineElement);
  const polygon = deriveSpaceBoundary(p, [...walls, ...joints]);
  if (!polygon) return null;
  const onEdge = (q: Point) => polygon.some((a, i) => dist(q, nearestPointOnSegment(q, a, polygon[(i + 1) % polygon.length])) <= tol * 2);
  const open = gaps.filter(([a, b]) => onEdge({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }));
  return open.length > 0 ? { polygon, gaps: open } : null;
}
