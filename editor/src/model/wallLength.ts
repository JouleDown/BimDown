/**
 * Typing a wall's length. One end moves, along the wall. The walls that meet
 * it at a corner move with it, whole, so the corner keeps its angle and the
 * room its shape (dragging an end is the way to skew them).
 *
 * Which end: a free one; else the right (or upper) one, so a plan grows to
 * the right and up whichever way its walls were drawn.
 */
import type { CanonicalElement, LineElement, Point } from './elements.ts';
import type { EditorAction } from '../state/editorTypes.ts';
import { endPoint, findWallJoins, isJoinable, wallFrame, wallLength, type WallEnd } from '../geometry/wallJoins.ts';
import { isPinned } from './pins.ts';

export interface LengthEnd {
  end: WallEnd;
  /** Corner neighbours that move along. */
  movers: string[];
  /** A pinned neighbour holds the corner: the wall leaves it. */
  held: boolean;
}

export function movingEnd(elements: ReadonlyMap<string, CanonicalElement>, wall: LineElement): LengthEnd {
  const joins = findWallJoins(elements, [wall.id]).filter(j => j.driverEnd);
  const f = wallFrame(wall);
  const at = (end: WallEnd): LengthEnd & { rank: number } => {
    const here = joins.filter(j => j.driverEnd === end);
    const corners = here.filter(j => j.kind === 'corner').map(j => elements.get(j.otherId)).filter(isJoinable);
    const held = corners.some(isPinned);
    // A wall going straight on just gives way
    const movers = corners.filter(o => {
      const g = wallFrame(o);
      return !!o.arc || !f || !g || Math.abs(f.u.x * g.u.y - f.u.y * g.u.x) > 0.01;
    }).map(o => o.id);
    // Free, then a corner that can follow, then an end on another wall's side, then one held by a pin
    const rank = here.length === 0 ? 0 : held ? 3 : here.some(j => j.kind === 'abut') ? 2 : 1;
    return { end, movers: held ? [] : movers, held, rank };
  };
  const s = at('start'), e = at('end');
  const dx = wall.end.x - wall.start.x, dy = wall.end.y - wall.start.y;
  const right = Math.abs(dx) >= Math.abs(dy) * 1e-3 ? dx > 0 : dy > 0;
  const { rank: _, ...pick } = s.rank !== e.rank ? (s.rank < e.rank ? s : e) : right ? e : s;
  return pick;
}

/** The edit that gives the wall `length`, or null when there is nothing to do. */
export function wallLengthEdit(elements: ReadonlyMap<string, CanonicalElement>, id: string, length: number): EditorAction | null {
  const wall = elements.get(id);
  if (!isJoinable(wall) || wall.arc || isPinned(wall)) return null;
  const f = wallFrame(wall);
  const by = length - wallLength(wall);
  if (!f || !Number.isFinite(length) || length <= 0.01 || Math.abs(by) < 1e-6) return null;
  const { end, movers, held } = movingEnd(elements, wall);
  const sign = end === 'end' ? 1 : -1;
  const d: Point = { x: f.u.x * by * sign, y: f.u.y * by * sign };
  if (movers.length) return { type: 'MOVE_ELEMENTS', ids: movers, dx: d.x, dy: d.y };
  const p = endPoint(wall, end);
  return {
    type: 'RESIZE_ELEMENT', id, changes: { [end]: { x: p.x + d.x, y: p.y + d.y } },
    ...(held ? { wallJoins: findWallJoins(elements, [id]).filter(j => j.driverEnd !== end) } : {}),
  };
}
