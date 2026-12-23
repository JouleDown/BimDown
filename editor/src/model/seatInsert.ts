/**
 * Seats a door / window / opening that is pasted, copied, moved or mirrored
 * without its wall: on the wall at the point it lands on, fitted among the
 * inserts already there (tools/insertFit.ts). No wall, or no room: a reason.
 */
import type { CanonicalElement, LineElement, Point } from './elements.ts';
import { hostTablesFor, widthAttrFor } from './tableRegistry.ts';
import { nearestPointOnSegment } from '../utils/snap.ts';
import { computeHostedPosition, resolveHostedGeometry } from '../geometry/hosted.ts';
import { arcLength, nearestPointOnArc } from '../geometry/arc.ts';
import { metre } from '../annotation/geometry.ts';
import { besideWalls, CORNER_STUB, fitInsert, insertSill, markOf, occupiedSpans, type InsertSpan } from '../tools/insertFit.ts';
import { applyDir, applyXform, type Xform } from './transform.ts';

/** Reach beyond a wall's face (metres) within which a point picks it as the host. */
export const HOST_REACH = 0.3;

const INSERT_TABLES = new Set(['door', 'window', 'opening']);

/** i18n key and values of a message for the user. */
export interface Missed { key: string; values?: Record<string, unknown> }
export type Seat = { el: LineElement } | { missed: Missed };

const NO_WALL: Missed = { key: 'notice.insertNoWall' };

/** A door / window / opening that sits on a wall by its position along it. */
export function isInsert(el: CanonicalElement | null | undefined): el is LineElement {
  return !!el && INSERT_TABLES.has(el.tableName) && el.geometry === 'line';
}

export const insertCenter = (el: LineElement): Point => ({ x: (el.start.x + el.end.x) / 2, y: (el.start.y + el.end.y) / 2 });

/** The host wall nearest to `cursor`, its centre within `reach` of the wall's face; `t` = distance from the wall's start. */
export function nearestHost(
  cursor: Point, elements: ReadonlyMap<string, CanonicalElement>, hostTables: ReadonlySet<string>, reach: number,
): { wall: LineElement; t: number } | null {
  let best: { wall: LineElement; dist: number } | null = null;
  for (const el of elements.values()) {
    if ((el.geometry !== 'line' && el.geometry !== 'spatial_line') || !hostTables.has(el.tableName)) continue;
    const wall = el as LineElement;
    const len = wallLength(wall);
    if (len < 1e-5) continue;
    const near = wall.arc ? nearestPointOnArc(cursor, wall.start, wall.end, wall.arc).distance : (() => {
      const p = nearestPointOnSegment(cursor, wall.start, wall.end);
      return Math.hypot(cursor.x - p.x, cursor.y - p.y);
    })();
    // Only near the wall itself: a click out in the room doesn't put a door on the nearest wall
    if (near < wall.strokeWidth / 2 + reach && (!best || near < best.dist)) best = { wall, dist: near };
  }
  return best && { wall: best.wall, t: computeHostedPosition(best.wall, cursor) };
}

function wallLength(w: LineElement): number {
  return w.arc ? arcLength(w.start, w.end, w.arc) : Math.hypot(w.end.x - w.start.x, w.end.y - w.start.y);
}

/** `el` on `wall`, centred `t` along it (or beside what is in the way), at its own sill height. */
export function seatOnWall(
  el: LineElement, wall: LineElement, t: number, elements: ReadonlyMap<string, CanonicalElement>, pointed = false,
): Seat {
  const width = parseFloat(el.attrs[widthAttrFor(el.tableName)] ?? '') || Math.hypot(el.end.x - el.start.x, el.end.y - el.start.y) || 0.9 * metre();
  const { sill, height } = insertSill(el.tableName, el.attrs);
  const spans = occupiedSpans(wall, elements, el.id);
  const one = (all: InsertSpan[]) => fitInsert(all, t, width, wallLength(wall), sill, height, 0.005 * metre());
  // Moved along its own wall: from where it stands
  const was = el.hostId === wall.id && elements.has(el.id) ? computeHostedPosition(wall, insertCenter(el)) : undefined;
  const from = was === undefined ? undefined : { lo: was - width / 2, hi: was + width / 2 };
  const fit = (pointed ? besideWalls(wall, elements, spans, CORNER_STUB * metre(), all => { const f = one(all); return f.ok ? f : null; }, from) : null) ?? one(spans);
  if (!fit.ok) return { missed: { key: 'notice.insertOverlap', values: { id: markOf(elements.get(fit.blockedBy), fit.blockedBy) } } };
  const { start, end } = resolveHostedGeometry(wall, fit.position, width);
  return {
    el: { ...el, start, end, hostId: wall.id, locationParam: fit.position, attrs: { ...el.attrs, host_id: wall.id, position: fit.position.toFixed(3) } },
  };
}

/** `el` on the wall at `at`. */
export function seatInsert(el: LineElement, at: Point, elements: ReadonlyMap<string, CanonicalElement>, reach = HOST_REACH * metre(), pointed = false): Seat {
  const hit = nearestHost(at, elements, hostTablesFor(el.tableName), reach);
  return hit ? seatOnWall(el, hit.wall, hit.t, elements, pointed) : { missed: NO_WALL };
}

/**
 * `el` where `T` takes it, on the wall that is there. A door's hinge and
 * swing follow the transform (mirrored: the mirror image of the door).
 */
export function seatTransformed(el: LineElement, T: Xform, elements: ReadonlyMap<string, CanonicalElement>): Seat {
  const from = el.hostId ? elements.get(el.hostId) : undefined;
  const seat = seatInsert(el, applyXform(T, insertCenter(el)), elements, 0);
  if ('missed' in seat || el.tableName !== 'door' || from?.geometry !== 'line') return seat;
  const to = elements.get(seat.el.hostId!) as LineElement;
  const u = applyDir(T, { x: from.end.x - from.start.x, y: from.end.y - from.start.y });
  const left = applyDir(T, { x: from.start.y - from.end.y, y: from.end.x - from.start.x });
  const d = { x: to.end.x - to.start.x, y: to.end.y - to.start.y };
  const attrs = { ...seat.el.attrs };
  if (u.x * d.x + u.y * d.y < -1e-9) attrs.hinge_position = attrs.hinge_position === 'end' ? 'start' : 'end';
  if (left.x * -d.y + left.y * d.x < -1e-9) attrs.swing_side = attrs.swing_side === 'right' ? 'left' : 'right';
  return { el: { ...seat.el, attrs } };
}

/**
 * Seat the inserts of `list` that came without their wall, each at its own
 * place, on the walls of `elements` (or of the list). What finds no place is
 * left out together with its tags.
 */
export function seatLoose(
  list: readonly CanonicalElement[], elements: ReadonlyMap<string, CanonicalElement>, reach?: number, pointed = false,
): { elements: CanonicalElement[]; missed: Missed[]; dropped: Set<string> } {
  const ids = new Set(list.map(e => e.id));
  const loose = (e: CanonicalElement): e is LineElement => isInsert(e) && !(e.hostId && ids.has(e.hostId));
  const missed: Missed[] = [], dropped = new Set<string>();
  if (!list.some(loose)) return { elements: [...list], missed, dropped };
  const all = new Map(elements);
  for (const e of list) if (!loose(e)) all.set(e.id, e);
  const seated = new Map<string, LineElement>();
  for (const e of list) {
    if (!loose(e)) continue;
    const s = seatInsert(e, insertCenter(e), all, reach, pointed);
    if ('el' in s) { seated.set(e.id, s.el); all.set(e.id, s.el); }
    else { missed.push(s.missed); dropped.add(e.id); }
  }
  for (const e of list) if (e.attrs.host_id && dropped.has(e.attrs.host_id)) dropped.add(e.id);
  return { elements: list.filter(e => !dropped.has(e.id)).map(e => seated.get(e.id) ?? e), missed, dropped };
}

/** What to tell the user: the reason itself when nothing was placed, else that some were left out. */
export function missedNotice(missed: readonly Missed[], placed: number): Missed | null {
  if (missed.length === 0) return null;
  return placed === 0 ? missed[0] : { key: 'notice.insertsLeftOut' };
}
