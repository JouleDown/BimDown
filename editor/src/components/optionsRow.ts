/** Sums for the options bar: what fits in its one row, and when it steps back. */

/** Between two things in the row, px. */
export const ROW_GAP = 4;

/**
 * How many of the row's settings (most wanted first) fit in `free`, and whether
 * the tool's name does too. What does not fit goes behind the "more" button.
 * @param fixed the rest of the bar with its gaps, without that button
 * @param hasMore something sits behind it anyway
 */
export function fitRow({ widths, fixed, more, name, free, hasMore }: { widths: number[]; fixed: number; more: number; name: number; free: number; hasMore: boolean }): { count: number; name: boolean } {
  const used = (n: number) => fixed + widths.slice(0, n).reduce((sum, w) => sum + w + ROW_GAP, 0) + (hasMore || n < widths.length ? more + ROW_GAP : 0);
  let count = widths.length;
  while (count > 0 && used(count) > free) count--;
  return { count, name: used(count) + name + ROW_GAP <= free };
}

interface Box { left: number; top: number; right: number; bottom: number }
interface At { x: number; y: number }

/** Closer than this, the bar steps back, px. */
const NEAR = 28;

/** The pointer comes close to the bar, or what is drawn from `from` to it passes under the bar. */
export function inTheWay({ left, top, right, bottom }: Box, at: At, from: At | null): boolean {
  if (at.x > left - NEAR && at.x < right + NEAR && at.y > top - NEAR && at.y < bottom + NEAR) return true;
  if (!from) return false;
  // The part of the line inside the box (Liang and Barsky)
  let t0 = 0, t1 = 1;
  const dx = at.x - from.x, dy = at.y - from.y;
  for (const [p, q] of [[-dx, from.x - left], [dx, right - from.x], [-dy, from.y - top], [dy, bottom - from.y]]) {
    if (p === 0) { if (q < 0) return false; continue; }
    if (p < 0) t0 = Math.max(t0, q / p); else t1 = Math.min(t1, q / p);
  }
  return t0 <= t1;
}
