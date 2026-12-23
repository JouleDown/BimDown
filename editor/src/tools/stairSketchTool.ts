/**
 * Stair by sketch (stair toolbar variant "Sketch", Revit "Create Sketch"):
 *   - Boundary mode: click the outline's corners; clicking the first corner
 *     closes it and switches to risers.
 *   - Riser mode: two clicks per riser line, the first riser at the bottom.
 *   - Backspace removes the last point / riser; Esc drops the point in
 *     progress (again: leaves the tool); Enter builds the stair.
 * Enter turns the sketch into normal stair / stair_run / stair_landing rows
 * (geometry/stairSketch.ts) plus the drawing bar's railings, one undo step.
 */
import { takenIds } from '../model/takenIds.ts';
import type { ToolHandler, ToolContext, ToolStateSnapshot } from './types.ts';
import type { Point } from '../model/elements.ts';
import { defaultAttrs } from '../model/defaults.ts';
import { drawSnap } from './drawSnap.ts';
import { typedTarget, typePoint } from './typedPoint.ts';
import { resolveNextLevelId } from './levelUtil.ts';
import { sketchToLayout, type StairSketch } from '../geometry/stairSketch.ts';
import { SKETCH_MODE_KEY, stairElements, STAIR_RAILINGS_KEY } from '../model/stairElements.ts';
import { showNotice } from '../state/modifyUi.ts';
import { stairSpan } from './drawStairTool.ts';
import { metre } from '../annotation/geometry.ts';


export function sketchMode(da: Record<string, string>): 'boundary' | 'riser' {
  return da[SKETCH_MODE_KEY] === 'riser' ? 'riser' : 'boundary';
}

const emptySketch = (): StairSketch => ({ boundary: [], risers: [] });

/** Within this many screen px a riser takes the spacing of the two before it. */
const SPACING_PX = 5;

/**
 * Corners already sketched snap like the model's. Risers stand closer than a
 * snap reaches, so they snap to none of the sketch: a riser goes on at the
 * spacing of the last two when it is about there.
 */
function snapAt(ctx: ToolContext, e: React.PointerEvent) {
  const { drawingState: ds, drawingAttrs } = ctx.getState();
  const points = ds?.points ?? [];
  const sketch = ds?.stairSketch;
  const anchor = points.at(-1);
  if (sketchMode(drawingAttrs) === 'boundary') return drawSnap(ctx, e, { anchor, extra: [...points, ...sketch?.boundary ?? []] });
  // Treads are rarely a multiple of 50 mm
  const snap = drawSnap(ctx, e, { anchor, maxStep: 0.01 });
  const raw = ctx.screenToSvg(e.clientX, e.clientY);
  const [prev, last] = sketch?.risers.slice(-2) ?? [];
  if (!snap || !raw || !last || e.altKey || snap.onPoint) return snap;
  const end = anchor ? 1 : 0;
  const next = { x: 2 * last[end].x - prev[end].x, y: 2 * last[end].y - prev[end].y };
  return Math.hypot(next.x - raw.x, next.y - raw.y) <= pxToModel(ctx, e, SPACING_PX) ? { ...snap, point: next, guides: [], snapX: null, snapY: null } : snap;
}

/** Close the boundary when a click lands this near (screen px) its first corner. */
const CLOSE_PX = 10;

/** `px` screen pixels in model units at the pointer. */
function pxToModel(ctx: ToolContext, e: React.PointerEvent, px: number): number {
  const a = ctx.screenToSvg(e.clientX, e.clientY), b = ctx.screenToSvg(e.clientX + px, e.clientY);
  return a && b ? Math.hypot(b.x - a.x, b.y - a.y) : 0;
}

/** A corner or riser end (click or typed); within `near` of the first corner the boundary closes. */
function place(ctx: ToolContext, p: Point, near: number) {
  const state = ctx.getState();
  const ds = state.drawingState;
  const points = ds?.points ?? [];
  const sketch = ds?.stairSketch ?? emptySketch();
  if (sketchMode(state.drawingAttrs) === 'boundary') {
    const first = points[0];
    if (first && points.length >= 3 && Math.hypot(p.x - first.x, p.y - first.y) < near) {
      ctx.dispatch({ type: 'SET_DRAWING_STATE', state: { points: [], cursor: p, stairSketch: { ...sketch, boundary: points } } });
      ctx.dispatch({ type: 'SET_DRAWING_ATTRS', attrs: { ...state.drawingAttrs, [SKETCH_MODE_KEY]: 'riser' } });
      return;
    }
    // A new outline replaces a closed one
    const base = points.length === 0 && sketch.boundary.length > 0 ? { ...sketch, boundary: [] } : sketch;
    ctx.dispatch({ type: 'SET_DRAWING_STATE', state: { points: [...points, p], cursor: p, stairSketch: base } });
    return;
  }
  if (points.length === 0) {
    ctx.dispatch({ type: 'SET_DRAWING_STATE', state: { points: [p], cursor: p, stairSketch: sketch } });
    return;
  }
  const a = points[0];
  if (Math.hypot(p.x - a.x, p.y - a.y) < 1e-6) return;
  ctx.dispatch({ type: 'SET_DRAWING_STATE', state: { points: [], cursor: p, stairSketch: { ...sketch, risers: [...sketch.risers, [a, p]] } } });
}

export const stairSketchTool: ToolHandler = {
  cursor: 'crosshair',

  onPointerDown(ctx, e) {
    if (e.button !== 0) return;
    const snap = snapAt(ctx, e);
    if (snap) place(ctx, typedTarget(ctx, snap.point), pxToModel(ctx, e, CLOSE_PX));
  },

  onPointerMove(ctx, e) {
    const state = ctx.getState();
    const ds = state.drawingState;
    const points = ds?.points ?? [];
    const snap = snapAt(ctx, e);
    if (!snap) return;
    ctx.setSnap(snap);
    ctx.dispatch({ type: 'SET_DRAWING_STATE', state: { ...(ds ?? { points: [] }), points, cursor: snap.point } });
  },

  onKeyDown(ctx, e) {
    const state = ctx.getState();
    const ds = state.drawingState;
    const points = ds?.points ?? [];
    const sketch = ds?.stairSketch ?? emptySketch();
    if (points.length > 0 && typePoint(ctx, e, p => place(ctx, p, 1e-6))) return true;
    if (e.key === 'Escape') {
      if (points.length === 0) return false;
      ctx.dispatch({ type: 'SET_DRAWING_STATE', state: { ...ds!, points: [] } });
      return true;
    }
    if (e.key === 'Backspace') {
      if (points.length > 0) ctx.dispatch({ type: 'SET_DRAWING_STATE', state: { ...ds!, points: points.slice(0, -1) } });
      else if (sketch.risers.length > 0) ctx.dispatch({ type: 'SET_DRAWING_STATE', state: { ...(ds ?? { cursor: null }), points: [], stairSketch: { ...sketch, risers: sketch.risers.slice(0, -1) } } });
      else return false;
      return true;
    }
    if (e.key === 'Enter') {
      finishSketch(ctx, state, sketch, points);
      return true;
    }
    return false;
  },
};

/** Build the sketched stair (an open boundary in progress counts as closed). */
export function finishSketch(ctx: ToolContext, state: ToolStateSnapshot, sketch: StairSketch, points: Point[]): boolean {
  const sk = sketchMode(state.drawingAttrs) === 'boundary' && points.length >= 3 ? { ...sketch, boundary: points } : sketch;
  const { baseZ, topZ } = stairSpan(state);
  const layout = sketchToLayout(sk, baseZ, topZ);
  if ('error' in layout) {
    showNotice(`notice.stairSketch_${layout.error}`);
    return false;
  }
  const da = state.drawingAttrs;
  const width = layout.runs[0].width ?? 1.2 * metre();
  const stairType = layout.landings.some(l => l.steps) ? 'winder'
    : layout.runs.length === 1 ? 'straight'
    : layout.runs.length === 2 ? turnType(layout.runs[0].start, layout.runs[0].end, layout.runs[1].start, layout.runs[1].end) : 'straight';
  const elements = stairElements({
    layout,
    taken: takenIds(state),
    levelId: state.document?.levelId ?? '',
    attrs: { ...defaultAttrs('stair', resolveNextLevelId(state)), ...da, stair_type: stairType },
    width,
    railings: da[STAIR_RAILINGS_KEY],
  });
  ctx.dispatch({ type: 'CREATE_ELEMENTS', elements, description: 'Sketch stair' });
  ctx.dispatch({ type: 'SET_DRAWING_STATE', state: { points: [], cursor: null, stairSketch: emptySketch() } });
  ctx.dispatch({ type: 'SET_DRAWING_ATTRS', attrs: { ...da, [SKETCH_MODE_KEY]: 'boundary' } });
  return true;
}

/** straight / quarter_turn / half_turn from the directions of two runs. */
function turnType(a0: Point, a1: Point, b0: Point, b1: Point): string {
  const ua = { x: a1.x - a0.x, y: a1.y - a0.y }, ub = { x: b1.x - b0.x, y: b1.y - b0.y };
  const c = (ua.x * ub.x + ua.y * ub.y) / ((Math.hypot(ua.x, ua.y) * Math.hypot(ub.x, ub.y)) || 1);
  return c > 0.7 ? 'straight' : c < -0.7 ? 'half_turn' : 'quarter_turn';
}
