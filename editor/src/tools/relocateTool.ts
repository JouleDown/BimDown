import type { ToolHandler, ToolContext, ToolStateSnapshot } from './types.ts';
import type { CanonicalElement, Point } from '../model/elements.ts';
import { ghosts } from './modifyTools.ts';
import { translation } from '../model/transform.ts';
import { computePixelSize, snapPoint } from '../utils/snap.ts';
import { getProjectUnits } from '../utils/units.ts';
import { idOnLevel, toElementId } from '../model/ids.ts';
import { typedKey, resolveTypedPoint, sayNotPlaced } from './typedInput.ts';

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

/** Pixels around one of the selection's own points within which a first click takes hold there. */
const HOLD_PX = 8;

/** Where the pointer takes the selection: held by `points[0]`, with ghosts of the result. */
function follow(ctx: ToolContext, state: ToolStateSnapshot, origin: Point, cursor: Point) {
  const d = translation(cursor.x - origin.x, cursor.y - origin.y);
  ctx.dispatch({
    type: 'SET_DRAWING_STATE',
    state: { ...state.drawingState, points: [origin], cursor, modify: { preview: ghosts(state, [d]) } },
  });
}

/**
 * Relocate tool: move / copy. The selection follows the pointer at once, held
 * by its own point nearest to it, and one click places it. To place it by
 * another point, click that point of the selection first.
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

    const state = ctx.getState();
    const anchor = held(state);
    const snap = snapPoint(svgPt, ctx.screenToSvg, state.document?.elements, toRawIdSet(state.selectedIds), anchor, undefined, state.grids, undefined, undefined, getProjectUnits(state), state.disabledSnapTypes);
    const pt = snap.point;
    ctx.setSnap(snap);

    const hold = nearestHold(state, svgPt);
    if (!state.drawingState?.pick && hold && Math.hypot(hold.x - svgPt.x, hold.y - svgPt.y) <= HOLD_PX * computePixelSize(ctx.screenToSvg)) {
      ctx.dispatch({ type: 'SET_DRAWING_STATE', state: { points: [hold], cursor: hold, pick: { id: '', point: hold } } });
      return;
    }
    const origin = anchor ?? hold;
    if (origin) execute(ctx, origin, pt);
  },

  /** Typed distance (and Tab → angle) after the origin click, Enter to apply. */
  onKeyDown(ctx: ToolContext, e: KeyboardEvent) {
    const state = ctx.getState();
    const ds = state.drawingState;
    const origin = ds?.points[0];
    if (!ds || !origin) return false;
    const r = typedKey(e, ds.typed);
    if (!r.handled) return false;
    e.preventDefault();
    const target = r.commit && r.typed ? resolveTypedPoint(origin, ds.cursor, r.typed, getProjectUnits(state)) : null;
    if (e.key === 'Enter' && r.typed && !target) sayNotPlaced(r.typed, getProjectUnits(state), { moving: true });
    if (target) execute(ctx, origin, target);
    else ctx.dispatch({ type: 'SET_DRAWING_STATE', state: { ...ds, typed: r.typed } });
    return true;
  },

  onPointerMove(ctx: ToolContext, e: React.PointerEvent) {
    const svgPt = ctx.screenToSvg(e.clientX, e.clientY);
    if (!svgPt) return;

    const state = ctx.getState();
    const anchor = held(state);
    const snap = snapPoint(svgPt, ctx.screenToSvg, state.document?.elements, toRawIdSet(state.selectedIds), anchor, undefined, state.grids, undefined, undefined, getProjectUnits(state), state.disabledSnapTypes);
    const pt = snap.point;

    const origin = anchor ?? nearestHold(state, svgPt);
    if (origin) follow(ctx, state, origin, pt);
    ctx.setSnap(snap);
  },
};

function execute(ctx: ToolContext, origin: { x: number; y: number }, pt: { x: number; y: number }) {
  const state = ctx.getState();
  const dx = pt.x - origin.x;
  const dy = pt.y - origin.y;
  const ids = Array.from(state.selectedIds);
  const mode = state.drawingTarget?.tableName;

  if (mode === 'copy') {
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
