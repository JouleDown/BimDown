/** Typed length / angle or @ΔX,ΔY for the tools that draw from point to point. */
import type { ToolContext } from './types.ts';
import type { Point } from '../model/elements.ts';
import type { DrawingState } from '../state/editorTypes.ts';
import type { ProjectUnit } from '../types.ts';
import { getProjectUnits } from '../utils/units.ts';
import { showNotice } from '../state/modifyUi.ts';
import { isTypedZero, plainKey, resolveTypedPoint, sayNotPlaced, typedKey } from './typedInput.ts';

const round = (v: number) => Math.round(v * 1e6) / 1e6;

/** Where the next point goes: the typed values from `anchor` when there are any, else `p`. `built`: something is drawn that long (readTypedLength). */
export function typedFrom(anchor: Point | undefined, p: Point, typed: DrawingState['typed'], unit: ProjectUnit, built = false): Point {
  const at = anchor && typed && (typed.length || typed.angle) ? resolveTypedPoint(anchor, p, typed, unit, built) : null;
  return at ? { x: round(at.x), y: round(at.y) } : p;
}

const lastOf = (ds: DrawingState | null | undefined) => ds?.points[ds.points.length - 1];

/** `typedFrom` the last point placed, for a tool that draws: what a click at `p` means. */
export function typedTarget(ctx: ToolContext, p: Point): Point {
  const s = ctx.getState();
  return typedFrom(lastOf(s.drawingState), p, s.drawingState?.typed, getProjectUnits(s), true);
}

/** A key of a typed point: shows it as it is typed (`show`: the tool's own preview), Enter places it. False when the key isn't for it.
 *  `built`: something is drawn that long; not so for Move and Copy. */
export function typePoint(ctx: ToolContext, e: KeyboardEvent, place: (p: Point) => void, show?: (typed: DrawingState['typed']) => void, built = true): boolean {
  const s = ctx.getState();
  const ds = s.drawingState;
  const anchor = lastOf(ds);
  if (!ds || !anchor) return needsPoint(e);
  const r = typedKey(e, ds.typed);
  if (!r.handled) return false;
  e.preventDefault();
  const unit = getProjectUnits(s);
  if (r.commit && r.typed && isTypedZero(r.typed, unit)) sayNotPlaced(r.typed, unit, { moving: !built });
  else if (r.commit && r.typed) { ctx.setSnap(null); place(typedFrom(anchor, ds.cursor ?? anchor, r.typed, unit, built)); }
  else if (show) show(r.typed);
  else ctx.dispatch({ type: 'SET_DRAWING_STATE', state: { ...ds, typed: r.typed } });
  return true;
}

/** @ before the first point has nothing to measure from: say so. */
export function needsPoint(e: KeyboardEvent): boolean {
  if (plainKey(e.key) !== '@') return false;
  showNotice('notice.typedNeedsPoint');
  return true;
}
