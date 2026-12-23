import type { ToolHandler, ToolContext, ToolStateSnapshot } from './types.ts';
import type { CanonicalElement, Point } from '../model/elements.ts';
import type { DrawingState } from '../state/editorTypes.ts';
import { ghosts } from './modifyTools.ts';
import { nearestPointOnArc } from '../geometry/arc.ts';
import { applyMoveJoins, findWallJoins } from '../geometry/wallJoins.ts';
import { heldBy, isPinned } from '../model/pins.ts';
import { translation } from '../model/transform.ts';
import { drawSnap } from './drawSnap.ts';
import { typedFrom, typePoint } from './typedPoint.ts';
import { hasTyped } from './drawingControl.ts';
import { computePixelSize, nearestPointOnSegment, type SnapResult } from '../utils/snap.ts';
import { getProjectUnits } from '../utils/units.ts';
import { pointInPolygon } from '../geometry/spaceBoundary.ts';
import { idOnLevel, toElementId } from '../model/ids.ts';

/** Strip the `level:` prefix from selection ids so they match the raw keys
 *  used by `snapPoint`'s exclusion set. */
function toRawIdSet(ids: Set<string>): Set<string> {
  const raw = new Set<string>();
  ids.forEach(id => raw.add(toElementId(id)));
  return raw;
}

/** The points a selection is held by: ends and middles of lines, corners, positions. */
function holdPoints(state: HoldState): Point[] {
  const out: Point[] = [];
  for (const id of state.selectedIds) {
    const el = state.document?.elements.get(idOnLevel(id, state.document.levelId));
    if (!el) continue;
    if (el.geometry === 'point') out.push(el.position);
    else if (el.geometry === 'polygon') out.push(...el.vertices);
    else out.push(el.start, el.end, { x: (el.start.x + el.end.x) / 2, y: (el.start.y + el.end.y) / 2 });
  }
  return out;
}

type HoldState = { selectedIds: Set<string>; document: { elements: ReadonlyMap<string, CanonicalElement>; levelId: string } | null };

/** What a move starts from before the pointer is over the plan (a length can be typed first). */
export const firstHold = (state: HoldState): Point | null => holdPoints(state)[0] ?? null;

function nearestHold(state: HoldState, p: Point): Point | null {
  let best: Point | null = null, dist = Infinity;
  for (const h of holdPoints(state)) {
    const d = Math.hypot(h.x - p.x, h.y - p.y);
    if (d < dist) { dist = d; best = h; }
  }
  return best && { x: best.x, y: best.y };
}

/** The point the selection is held by, once the pointer has been over the plan. */
const held = (state: ToolStateSnapshot): Point | undefined => (state.drawingState?.cursor ? state.drawingState.points[0] : undefined);

/** Pixels around one of the selection's own points within which a first click takes hold there; how little a pointer that has not moved may have moved. */
const HOLD_PX = 8, STILL_PX = 3;

/** Is `p` on something selected: a wall's body, a column, the edge of a slab (`inside`: or anywhere in it)? */
function onSelection(state: HoldState, p: Point, px: number, inside: boolean): boolean {
  const near = (a: Point, b: Point, reach: number) => { const q = nearestPointOnSegment(p, a, b); return Math.hypot(q.x - p.x, q.y - p.y) <= Math.max(reach, HOLD_PX * px); };
  return [...state.selectedIds].some(id => {
    const el = state.document?.elements.get(idOnLevel(id, state.document.levelId));
    if (!el) return false;
    if (el.geometry === 'point') return Math.hypot(el.position.x - p.x, el.position.y - p.y) <= Math.max(Math.min(el.width, el.height) / 2 || 0, HOLD_PX * px);
    if (el.geometry === 'polygon') return (inside && pointInPolygon(p.x, p.y, el.vertices)) || el.vertices.some((v, i) => near(v, el.vertices[(i + 1) % el.vertices.length], 0));
    const reach = (el.strokeWidth || 0) / 2;
    if (el.geometry === 'line' && el.arc) return nearestPointOnArc(p, el.start, el.end, el.arc).distance <= Math.max(reach, HOLD_PX * px);
    return near(el.start, el.end, reach);
  });
}

/**
 * Where the pointer is on the selection; in 3D the point of it that shows there.
 * One that `starts` there may be anywhere in a slab; one that comes from
 * elsewhere only on its edge, for the slab may be going to lie under it.
 */
function touches(ctx: ToolContext, e: React.PointerEvent, state: ToolStateSnapshot, starts: boolean): NonNullable<DrawingState['grab']> | null {
  if (!ctx.screenToScenePoint) {
    const p = ctx.screenToSvg(e.clientX, e.clientY);
    return p && onSelection(state, p, computePixelSize(ctx.screenToSvg, e.clientX, e.clientY), starts) ? p : null;
  }
  const hit = ctx.screenToScenePoint(e.clientX, e.clientY);
  if (!hit) return null;
  const level = state.document?.levelId, ids = new Set(Array.from(state.selectedIds, id => idOnLevel(id, level)));
  const id = idOnLevel(hit.elementId, level), el = state.document?.elements.get(id), at = { x: hit.x, y: hit.y, z: hit.elevation };
  if (!el || !(ids.has(id) || (el.hostId && ids.has(el.hostId)))) return null;
  const px = () => computePixelSize((x, y) => ctx.screenToSvg(x, y, at.z), e.clientX, e.clientY);
  return el.geometry !== 'polygon' || starts || onSelection(state, at, px(), false) ? at : null;
}

/**
 * The point the selection is held by and where it is now. A pointer that was on
 * it at the start (`grab`) takes it from there, as a drag would. One that comes
 * from elsewhere (the Move button, a finger) brings it by its own point nearest
 * to it, so that a click on the target puts it there; over the selection itself
 * it stays, for a click to take hold.
 */
function aim(ctx: ToolContext, e: React.PointerEvent, state: ToolStateSnapshot) {
  const ds = state.drawingState, had = held(state);
  const over = !ds?.pick && !(had && ds?.grab) && e.pointerType !== 'touch' ? touches(ctx, e, state, !had && !ds?.fromButton) : null;
  const grab = had ? ds!.grab : ds?.fromButton ? undefined : over ?? undefined;
  // In 3D the pointer goes on at the height it took hold at
  const on: ToolContext = grab?.z === undefined ? ctx : { ...ctx, screenToSvg: (x, y) => ctx.screenToSvg(x, y, grab.z) };
  const p = over ?? on.screenToSvg(e.clientX, e.clientY);
  const hold = p && (had ?? nearestHold(state, p));
  if (!p || !hold) return null;
  const px = computePixelSize(on.screenToSvg, e.clientX, e.clientY);
  // A hand that only shakes has not moved it (nor does a drag start yet)
  const still = grab ? Math.hypot(p.x - grab.x, p.y - grab.y) < STILL_PX * px : !!over;
  if (still && !hasTyped(ds)) return { p, px, hold, grab, over, snap: { point: hold, snapX: null, snapY: null, guides: [] } satisfies SnapResult };
  const at = grab ? { x: hold.x + p.x - grab.x, y: hold.y + p.y - grab.y } : p;
  const snap = drawSnap(on, e, { anchor: hold, move: true, exclude: toRawIdSet(state.selectedIds) }, at);
  return snap && { p, px, hold, grab, over, snap };
}

/** What a move does to `moved`: pinned elements stay, and a wall goes only as far as the walls at its corners let it. */
function asMoved(moved: CanonicalElement[], state: ToolStateSnapshot, dx: number, dy: number): CanonicalElement[] {
  const elements = state.document!.elements;
  const free = moved.filter(el => !isPinned(elements.get(el.id)));
  const ids = new Set(free.map(el => el.id)), joins = findWallJoins(elements, ids);
  if (heldBy(elements, ids, joins)) return [];
  const next = new Map(elements);
  for (const el of free) next.set(el.id, el);
  applyMoveJoins(elements, next, ids, joins, dx, dy);
  return free.map(el => next.get(el.id)!);
}

/** Where the pointer takes the selection: held by `points[0]`, with ghosts of the result. */
function follow(ctx: ToolContext, state: ToolStateSnapshot, origin: Point, cursor: Point, typed = state.drawingState?.typed, grab = state.drawingState?.grab) {
  const at = typedFrom(origin, cursor, typed, getProjectUnits(state));
  const d = translation(at.x - origin.x, at.y - origin.y);
  ctx.dispatch({
    type: 'SET_DRAWING_STATE',
    state: { ...state.drawingState, points: [origin], cursor, typed, grab, modify: { preview: state.drawingTarget?.tableName === 'copy' ? ghosts(state, [d]) : asMoved(ghosts(state, [d]), state, at.x - origin.x, at.y - origin.y) } },
  });
}

/**
 * Relocate tool: move / copy. The selection follows the pointer (see `aim`) and
 * one click places it. To place it by a point of your own, click that point
 * first: a click on one of its corners, ends or middles takes hold there, and so
 * does one anywhere on it while it has not left its place.
 *
 * Uses `drawingTarget.tableName` to distinguish mode:
 *   - 'move'  → dispatches MOVE_ELEMENTS
 *   - 'copy'  → dispatches DUPLICATE_ELEMENTS
 *
 * Drawing state tracks the held point (points[0]) and cursor for preview;
 * `pick` marks a hold the user chose.
 */
export const relocateTool: ToolHandler = {
  cursor: 'crosshair',

  onPointerDown(ctx: ToolContext, e: React.PointerEvent) {
    if (e.button !== 0) return;

    const state = ctx.getState(), ds = state.drawingState;
    const aimed = aim(ctx, e, state);
    if (!aimed) return;
    const { p, px, hold: origin, grab, over, snap } = aimed;
    ctx.setSnap(snap);
    const to = typedFrom(origin, snap.point, ds?.typed, getProjectUnits(state));

    // Shown where it was: the click takes hold. Shown elsewhere: it places it there. (A finger sees only the point it is on)
    if (!ds?.pick && !hasTyped(ds)) {
      const own = nearestHold(state, p)!;
      const near = Math.hypot(own.x - p.x, own.y - p.y) <= HOLD_PX * px;
      if (e.pointerType === 'touch' ? near : (grab || over) && to.x === origin.x && to.y === origin.y) {
        const takes = near ? own : { x: p.x, y: p.y };
        ctx.dispatch({ type: 'SET_DRAWING_STATE', state: { points: [takes], cursor: takes, grab: { ...p, z: (over ?? grab)?.z }, pick: { id: '', point: takes } } });
        return;
      }
    }
    execute(ctx, origin, to);
  },

  /** Typed distance (and Tab → angle) after the origin click, Enter to apply. */
  onKeyDown(ctx: ToolContext, e: KeyboardEvent) {
    const s = ctx.getState();
    const origin = s.drawingState?.points[0];
    return typePoint(ctx, e, p => { if (origin) execute(ctx, origin, p); },
      typed => { if (origin) follow(ctx, s, origin, s.drawingState?.cursor ?? origin, typed); }, false);
  },

  onPointerMove(ctx: ToolContext, e: React.PointerEvent) {
    const state = ctx.getState();
    const aimed = aim(ctx, e, state);
    if (!aimed) return;
    follow(ctx, state, aimed.hold, aimed.snap.point, undefined, aimed.grab);
    ctx.setSnap(aimed.snap);
  },
};

function execute(ctx: ToolContext, origin: { x: number; y: number }, pt: { x: number; y: number }) {
  const state = ctx.getState();
  const [dx, dy] = [pt.x - origin.x, pt.y - origin.y].map(v => Math.round(v * 1e9) / 1e9);
  const ids = Array.from(state.selectedIds);
  const mode = state.drawingTarget?.tableName;

  // Put back where it was: nothing to do, and no copy on top of it
  if (!dx && !dy) { /* just leave */ } else if (mode === 'copy') {
    ctx.dispatch({ type: 'DUPLICATE_ELEMENTS', ids, offset: { dx, dy } });
  } else {
    ctx.dispatch({ type: 'MOVE_ELEMENTS', ids, dx, dy });
  }

  // Return to select tool
  ctx.dispatch({ type: 'SET_TOOL', tool: 'select' });
  ctx.dispatch({ type: 'SET_DRAWING_STATE', state: null });
  ctx.dispatch({ type: 'SET_DRAWING_TARGET', target: null });
  ctx.setSnap(null);
}
