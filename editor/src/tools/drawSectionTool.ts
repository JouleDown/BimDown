import { metre } from '../annotation/geometry.ts';
import type { ToolHandler, ToolContext } from './types.ts';
import type { Point } from '../model/elements.ts';
import { nextSectionId, nextSectionName } from '../views/sectionsIO.ts';
import type { SectionDef } from '../views/viewTypes.ts';
import { DATUM_AXIS_DEG, drawSnap } from './drawSnap.ts';
import { typedTarget, typePoint } from './typedPoint.ts';

const pick = (ctx: ToolContext, e: React.PointerEvent) =>
  drawSnap(ctx, e, { anchor: ctx.getState().drawingState?.points[0], axisWithin: DATUM_AXIS_DEG });

function place(ctx: ToolContext, pt: Point) {
  const state = ctx.getState();
  const points = state.drawingState?.points ?? [];
  if (points.length === 0) {
    ctx.dispatch({ type: 'SET_DRAWING_STATE', state: { points: [pt], cursor: pt } });
    return;
  }

  const start = points[0];
  ctx.dispatch({ type: 'SET_DRAWING_STATE', state: null });
  ctx.setSnap(null);
  if (Math.hypot(pt.x - start.x, pt.y - start.y) < 0.1 * metre()) return;

  const existing = state.project?.sections ?? [];
  const section: SectionDef = { id: nextSectionId(existing), name: nextSectionName(existing), start, end: pt };
  ctx.dispatch({ type: 'UPDATE_SECTIONS', sections: [...existing, section], persist: true });
  ctx.dispatch({ type: 'OPEN_VIEW', view: { kind: 'section', id: section.id } });
  ctx.dispatch({ type: 'SET_TOOL', tool: 'select' });
}

/** Two clicks in the plan: start and end of a section line. The view looks to
 *  the left of start→end; the new section opens in the view pane. */
export const drawSectionTool: ToolHandler = {
  cursor: 'crosshair',

  onPointerDown(ctx: ToolContext, e: React.PointerEvent) {
    if (e.button !== 0) return;
    const snap = pick(ctx, e);
    if (!snap) return;
    ctx.setSnap(snap);
    place(ctx, typedTarget(ctx, snap.point));
  },

  onPointerMove(ctx: ToolContext, e: React.PointerEvent) {
    const snap = pick(ctx, e);
    if (!snap) return;
    const state = ctx.getState();
    if (state.drawingState && state.drawingState.points.length > 0) {
      ctx.dispatch({ type: 'SET_DRAWING_STATE', state: { ...state.drawingState, cursor: snap.point } });
    }
    ctx.setSnap(snap);
  },

  onKeyDown: (ctx, e) => typePoint(ctx, e, p => place(ctx, p)),
};
