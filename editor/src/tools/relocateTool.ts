import type { ToolHandler, ToolContext, ToolStateSnapshot } from './types.ts';
import type { CanonicalElement, Point } from '../model/elements.ts';
import { ghosts } from './modifyTools.ts';
import { nearestPointOnArc } from '../geometry/arc.ts';
import { translation } from '../model/transform.ts';
import { drawSnap } from './drawSnap.ts';
import { typedFrom, typePoint } from './typedPoint.ts';
import { hasTyped } from './drawingControl.ts';
import { computePixelSize, nearestPointOnSegment, type SnapResult } from '../utils/snap.ts';
import { getProjectUnits } from '../utils/units.ts';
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

/** Is `p` on something selected: a wall's body, a column, the edge of a slab? */
function onSelection(state: HoldState, p: Point, px: number): boolean {
  const near = (a: Point, b: Point, reach: number) => { const q = nearestPointOnSegment(p, a, b); return Math.hypot(q.x - p.x, q.y - p.y) <= Math.max(reach, HOLD_PX * px); };
  return [...state.selectedIds].some(id => {
    const el = state.document?.elements.get(idOnLevel(id, state.document.levelId));
    if (!el) return false;
    if (el.geometry === 'point') return Math.hypot(el.position.x - p.x, el.position.y - p.y) <= Math.max(Math.min(el.width, el.height) / 2 || 0, HOLD_PX * px);
    if (el.geometry === 'polygon') return el.vertices.some((v, i) => near(v, el.vertices[(i + 1) % el.vertices.length], 0));
    const reach = (el.strokeWidth || 0) / 2;
    if (el.geometry === 'line' && el.arc) return nearestPointOnArc(p, el.start, el.end, el.arc).distance <= Math.max(reach, HOLD_PX * px);
    return near(el.start, el.end, reach);
  });
}

/**
 * The point the selection is held by and where it is now. A pointer that was on
 * it at the start (`grab`) takes it from there, as a drag would. One that comes
 * from elsewhere (the Move button, a finger) brings it by its own point nearest
 * to it, so that a click on the target puts it there; over the selection itself
 * it stays, for a click to take hold.
 */
function aim(ctx: ToolContext, e: React.PointerEvent, state: ToolStateSnapshot, p: Point) {
  const had = held(state), hold = had ?? nearestHold(state, p);
  if (!hold) return null;
  const over = e.pointerType !== 'touch' && !state.drawingState?.pick && onSelection(state, p, computePixelSize(ctx.screenToSvg, e.clientX, e.clientY));
  const grab = had ? state.drawingState!.grab : over ? p : undefined;
  if (over && !grab && !hasTyped(state.drawingState)) return { hold, grab, over, snap: { point: hold, snapX: null, snapY: null, guides: [] } satisfies SnapResult };
  const at = grab ? { x: hold.x + p.x - grab.x, y: hold.y + p.y - grab.y } : p;
  const snap = drawSnap(ctx, e, { anchor: hold, move: true, exclude: toRawIdSet(state.selectedIds) }, at);
  return snap && { hold, grab, over, snap };
}

/** Where the pointer takes the selection: held by `points[0]`, with ghosts of the result. */
function follow(ctx: ToolContext, state: ToolStateSnapshot, origin: Point, cursor: Point, typed = state.drawingState?.typed, grab = state.drawingState?.grab) {
  const at = typedFrom(origin, cursor, typed, getProjectUnits(state));
  const d = translation(at.x - origin.x, at.y - origin.y);
  ctx.dispatch({
    type: 'SET_DRAWING_STATE',
    state: { ...state.drawingState, points: [origin], cursor, typed, grab, modify: { preview: ghosts(state, [d]) } },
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

    const svgPt = ctx.screenToSvg(e.clientX, e.clientY);
    if (!svgPt) return;

    const state = ctx.getState(), ds = state.drawingState;
    const aimed = aim(ctx, e, state, svgPt);
    if (!aimed) return;
    const { hold: origin, grab, over, snap } = aimed;
    ctx.setSnap(snap);

    if (!ds?.pick) {
      const px = computePixelSize(ctx.screenToSvg, e.clientX, e.clientY);
      const far = (q: Point) => Math.hypot(q.x - svgPt.x, q.y - svgPt.y) / px;
      const own = nearestHold(state, svgPt)!;
      const takes = far(own) <= HOLD_PX ? own
        : over && !hasTyped(ds) && (!grab || far(grab) < STILL_PX) ? svgPt : null;
      if (takes) {
        ctx.dispatch({ type: 'SET_DRAWING_STATE', state: { points: [takes], cursor: takes, grab: svgPt, pick: { id: '', point: takes } } });
        return;
      }
    }
    execute(ctx, origin, typedFrom(origin, snap.point, ds?.typed, getProjectUnits(state)));
  },

  /** Typed distance (and Tab → angle) after the origin click, Enter to apply. */
  onKeyDown(ctx: ToolContext, e: KeyboardEvent) {
    const s = ctx.getState();
    const origin = s.drawingState?.points[0];
    return typePoint(ctx, e, p => { if (origin) execute(ctx, origin, p); },
      typed => { if (origin) follow(ctx, s, origin, s.drawingState?.cursor ?? origin, typed); }, false);
  },

  onPointerMove(ctx: ToolContext, e: React.PointerEvent) {
    const svgPt = ctx.screenToSvg(e.clientX, e.clientY);
    if (!svgPt) return;

    const state = ctx.getState();
    const aimed = aim(ctx, e, state, svgPt);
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
