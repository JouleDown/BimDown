import type { Point } from '../model/elements.ts';
import type { SnapResult } from '../utils/snap.ts';

/** An end dragged this few pixels off its line stays on it. */
export const PULL_AWAY_PX = 16;

/**
 * The dragged end of a line whose other end is `fixed`: it keeps the line's
 * direction (`was`: the end as it was) unless it is pulled clearly away, or onto
 * a point beside it. `force` (Shift): always. `snapAt` snaps a point; `px` is
 * a screen pixel in plan units.
 */
export function keepDirection(
  fixed: Point, was: Point, raw: Point, snapAt: (p: Point) => SnapResult, px: number, force: boolean,
): SnapResult {
  const len = Math.hypot(was.x - fixed.x, was.y - fixed.y);
  if (len < 1e-9) return snapAt(raw);
  const u = { x: (was.x - fixed.x) / len, y: (was.y - fixed.y) / len };
  const on = (p: Point): Point => {
    const t = (p.x - fixed.x) * u.x + (p.y - fixed.y) * u.y;
    // Exactly level or upright stays exactly so
    return { x: u.x === 0 ? fixed.x : fixed.x + t * u.x, y: u.y === 0 ? fixed.y : fixed.y + t * u.y };
  };
  const off = (p: Point) => { const o = on(p); return Math.hypot(p.x - o.x, p.y - o.y); };
  if (!force) {
    if (off(raw) > PULL_AWAY_PX * px) return snapAt(raw);
    const free = snapAt(raw);
    const hit = free.guides.some(g => g.type === 'point' && (g.snapType === 'endpoint' || g.snapType === 'connector') && g.x === free.point.x && g.y === free.point.y);
    if (hit && off(free.point) > PULL_AWAY_PX * px / 2) return free;
  }
  const snap = snapAt(on(raw));
  const point = on(snap.point);
  const deg = Math.round((Math.atan2(point.y - fixed.y, point.x - fixed.x) * 180 / Math.PI + 360) % 360) % 360;
  // Only what set the length counts: a guide the end is not on would point nowhere
  const guides = snap.guides.filter(g => g.type === 'length_ring' || (g.type === 'vline' && Math.abs(g.x - point.x) < 1e-6) || (g.type === 'hline' && Math.abs(g.y - point.y) < 1e-6));
  return {
    ...snap, point,
    guides: [...guides, { type: 'angle_line', x: fixed.x, y: fixed.y, x2: point.x + u.x * 60 * px, y2: point.y + u.y * 60 * px, snapType: 'angle', label: `${deg}°` }],
  };
}

/** How far `p` is off the line through `fixed` and `was`. */
export function offLine(fixed: Point, was: Point, p: Point): number {
  const len = Math.hypot(was.x - fixed.x, was.y - fixed.y);
  return len < 1e-9 ? 0 : Math.abs((was.x - fixed.x) * (p.y - fixed.y) - (was.y - fixed.y) * (p.x - fixed.x)) / len;
}
