import type { ToolHandler, ToolContext } from './types.ts';
import type { Point } from '../model/elements.ts';
import { snapElements } from '../model/globalHosts.ts';
import { snapPoint, type SnapResult, type SnapType } from '../utils/snap.ts';
import { getProjectUnits } from '../utils/units.ts';
import { getActiveUnderlayStore } from '../underlay/UnderlayContext.tsx';
import { steppedTurn } from '../underlay/transform.ts';
import { drawSnap } from './drawSnap.ts';
import { typedFrom } from './typedPoint.ts';
import { isTypedZero, sayNotPlaced, typedKey, resolveTypedPoint } from './typedInput.ts';

/** Calibration and rotation pick points of the drawing as drawn: only object snaps (model, DXF). */
const AS_DRAWN: SnapType[] = ['grid', 'gridline', 'length', 'angle'];

/** The move's base point is a point of the underlay: only its own DXF
 *  geometry snaps (a raster has none, so it is picked exactly). */
const ALL_BUT_UNDERLAY: SnapType[] = ['endpoint', 'center', 'gridline', 'edge', 'midpoint', 'angle', 'length', 'grid', 'connector'];

/** Pointer position last seen, in plan coordinates (typed moves follow it). */
let lastCursor: Point | null = null;

/** What the pointer picks; for a rotation's last pick, the turn it makes. */
interface Pick { snap: SnapResult; turn?: number }

function pickAt(ctx: ToolContext, e: React.PointerEvent): Pick | null {
  const store = getActiveUnderlayStore();
  const mode = store?.getSnapshot().mode;
  const raw = ctx.screenToSvg(e.clientX, e.clientY);
  if (!store || !mode || !raw) return null;
  const s = ctx.getState();
  const bare: SnapResult = { point: raw, snapX: null, snapY: null, guides: [] };
  const objects = (off: readonly SnapType[]) =>
    snapPoint(raw, ctx.screenToSvg, snapElements(s), undefined, undefined, undefined, s.grids, undefined, undefined, getProjectUnits(s), new Set([...s.disabledSnapTypes, ...off]));
  if (mode.kind === 'rotate' && mode.center && mode.ref) {
    // Steps of 15°; with Alt the angle is free, and can point at something in the model
    const snap = e.altKey ? objects(['grid', 'gridline', 'length', 'angle']) : bare;
    return { snap, turn: steppedTurn(mode.center, mode.ref, snap.point, { free: e.altKey, shift: e.shiftKey }) };
  }
  if (e.altKey) return { snap: bare };
  if (mode.kind === 'move' && mode.base) {
    const snap = drawSnap(ctx, e, { anchor: mode.base, move: true });
    return snap && { snap };
  }
  if (store.pickingMoveBase) return { snap: store.assetKind(mode.id) === 'dxf' ? objects(ALL_BUT_UNDERLAY) : bare };
  return { snap: objects(AS_DRAWN) };
}

/**
 * Picks points for the underlay interactions (calibrate / move / rotate) run
 * by the underlay store; snaps to the model, grids and DXF underlays. After
 * the move's base point, a typed distance (Tab: angle) moves it exactly.
 */
export const underlayTool: ToolHandler = {
  cursor: 'crosshair',

  onPointerDown(ctx, e) {
    if (e.button !== 0) return;
    const pick = pickAt(ctx, e);
    if (!pick) return;
    const store = getActiveUnderlayStore();
    const { mode, typed } = store?.getSnapshot() ?? {};
    // A typed distance decides where the click lands
    const to = mode?.kind === 'move' && mode.base ? typedFrom(mode.base, pick.snap.point, typed, getProjectUnits(ctx.getState())) : pick.snap.point;
    store?.click(to, pick.turn);
    ctx.setSnap(null);
  },

  onPointerMove(ctx, e) {
    const pick = pickAt(ctx, e);
    if (!pick) return;
    lastCursor = pick.snap.point;
    getActiveUnderlayStore()?.pointerMove(pick.snap.point, pick.turn);
    ctx.setSnap(pick.snap);
  },

  onKeyDown(ctx, e) {
    const store = getActiveUnderlayStore();
    const snap = store?.getSnapshot();
    const mode = snap?.mode;
    if (!store || mode?.kind !== 'move' || !mode.base) return false;
    const r = typedKey(e, snap!.typed);
    if (!r.handled) return false;
    e.preventDefault();
    const zero = !!r.commit && isTypedZero(r.typed!, getProjectUnits(ctx.getState()));
    if (zero) sayNotPlaced(r.typed!, getProjectUnits(ctx.getState()), { moving: true });
    const target = r.commit && r.typed && !zero
      ? resolveTypedPoint(mode.base, snap!.cursor ?? lastCursor, r.typed, getProjectUnits(ctx.getState()))
      : null;
    if (target) store.click(target);
    else store.setTyped(r.typed);
    return true;
  },
};
