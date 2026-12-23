import { takenIds } from '../model/takenIds.ts';
import type { ToolHandler, ToolContext, ToolStateSnapshot } from './types.ts';
import type { EditorAction } from '../state/editorTypes.ts';
import type { CanonicalElement, PolygonElement } from '../model/elements.ts';
import { pointInPolygon, signedArea } from '../geometry/roofSolver.ts';
import { generateId } from '../model/ids.ts';
import { defaultAttrs } from '../model/defaults.ts';
import { drawSnap } from './drawSnap.ts';
import { needsPoint, typedTarget, typePoint } from './typedPoint.ts';
import { resolveNextLevelId } from './levelUtil.ts';
import { variantDefaults } from './variantDefaults.ts';
import { getProjectUnits } from '../utils/units.ts';
import { placementTypeForTable } from '../model/tableRegistry.ts';
import { computePixelSize } from '../utils/snap.ts';
import { parseTypedLength, typedKey } from './typedInput.ts';
import type { Point } from '../model/elements.ts';

/** Minimum 3 vertices to form a polygon */
const MIN_VERTICES = 3;
/** A click this near (screen px) the first vertex closes the outline. */
const CLOSE_PX = 10;

/** The next vertex; back within `near` of the first one closes the outline, on the last one it is a double-click. */
function addVertex(ctx: ToolContext, pt: Point, near: number) {
  const points = ctx.getState().drawingState?.points ?? [];
  const last = points[points.length - 1];
  if (last && Math.hypot(pt.x - last.x, pt.y - last.y) < 1e-6) return;
  if (points.length >= MIN_VERTICES && Math.hypot(pt.x - points[0].x, pt.y - points[0].y) <= near) {
    createPolygon(ctx.getState(), ctx.dispatch, points);
    ctx.setSnap(null);
    return;
  }
  ctx.dispatch({ type: 'SET_DRAWING_STATE', state: { points: [...points, pt], cursor: pt } });
}

export const drawPolygonTool: ToolHandler = {
  cursor: 'crosshair',

  onPointerDown(ctx: ToolContext, e: React.PointerEvent) {
    if (e.button !== 0) return;

    const state = ctx.getState();
    const points = state.drawingState?.points || [];
    const anchor = points.length > 0 ? points[points.length - 1] : undefined;
    const snap = drawSnap(ctx, e, { anchor, extra: points });
    if (!snap) return;
    ctx.setSnap(snap);
    addVertex(ctx, typedTarget(ctx, snap.point), computePixelSize(ctx.screenToSvg) * CLOSE_PX);
  },

  onPointerMove(ctx: ToolContext, e: React.PointerEvent) {
    const state = ctx.getState();
    const points = state.drawingState?.points || [];
    const anchor = points.length > 0 ? points[points.length - 1] : undefined;
    const snap = drawSnap(ctx, e, { anchor, extra: points });
    if (!snap) return;
    ctx.dispatch({
      type: 'SET_DRAWING_STATE',
      state: { ...state.drawingState, points, cursor: snap.point },
    });
    ctx.setSnap(snap);
  },

  // Precise vertices: the first one as X, Tab, Y, Enter (model coordinates);
  // the next ones as length, Tab, angle (° CCW from +X; toward the cursor
  // when blank), Enter, or @ΔX,ΔY Enter from the last vertex.
  // Enter with nothing typed still closes the outline.
  onKeyDown(ctx: ToolContext, e: KeyboardEvent): boolean {
    const s = ctx.getState();
    const ds = s.drawingState;
    if (!s.drawingTarget) return false;
    if (ds?.points.length) return typePoint(ctx, e, p => addVertex(ctx, p, 1e-6));
    if (e.key === '@') return needsPoint(e);
    const r = !ds?.typed && e.key === '-' && !e.ctrlKey && !e.metaKey && !e.altKey
      ? { handled: true, typed: { length: '-', angle: '', field: 'length' as const } }
      : typedKey(e, ds?.typed, 'offset');
    if (!r.handled) return false;
    e.preventDefault();
    if ('commit' in r && r.commit) {
      const unit = getProjectUnits(s);
      const x = parseTypedLength(ds?.typed?.length ?? '', unit), y = parseTypedLength(ds?.typed?.angle ?? '', unit);
      if (x !== null && y !== null) addVertex(ctx, { x, y }, 0);
      return true;
    }
    ctx.dispatch({ type: 'SET_DRAWING_STATE', state: { points: [], cursor: ds?.cursor ?? null, typed: r.typed } });
    return true;
  },
};

/** The active tool is drawing a polygon outline (slab, roof, ceiling, …). */
export function isDrawingPolygon(state: { activeTool: string; drawingTarget: { tableName: string; variantId?: string } | null }): boolean {
  if (state.activeTool === 'draw_polygon') return true;
  return state.activeTool === 'draw' && !!state.drawingTarget
    && placementTypeForTable(state.drawingTarget.tableName) === 'free_polygon';
}

/**
 * Close the polygon being drawn (right-click / Enter). Returns false when
 * fewer than 3 vertices are placed, so the caller can fall back to cancel.
 */
export function finishPolygon(
  state: Pick<ToolStateSnapshot, 'drawingTarget' | 'drawingAttrs' | 'drawingState' | 'document' | 'project' | 'grids' | 'currentLevel'>,
  dispatch: (action: EditorAction) => void,
): boolean {
  const points = state.drawingState?.points ?? [];
  if (!state.drawingTarget || points.length < MIN_VERTICES) return false;
  createPolygon(state, dispatch, points);
  return true;
}

const OPENING_HOSTS = new Set(['slab', 'structure_slab', 'roof']);

/**
 * Attrs of a sketched polygon opening: hosted on the smallest floor / roof of
 * the level containing its centre, or a shaft (top_level_id) needing no host.
 * Wall-opening fields are dropped. Null when a non-shaft has no host.
 */
export function polygonOpeningAttrs(
  attrs: Record<string, string>,
  vertices: { x: number; y: number }[],
  elements: ReadonlyMap<string, CanonicalElement> | undefined,
  shaft: boolean,
): Record<string, string> | null {
  const out = { ...attrs };
  for (const k of ['position', 'width', 'height', 'shape']) out[k] = '';
  let cx = 0, cy = 0;
  for (const v of vertices) { cx += v.x; cy += v.y; }
  cx /= vertices.length; cy /= vertices.length;
  let host: PolygonElement | null = null, hostArea = Infinity;
  for (const el of elements?.values() ?? []) {
    if (!OPENING_HOSTS.has(el.tableName) || el.geometry !== 'polygon') continue;
    if (!pointInPolygon({ x: cx, y: cy }, el.vertices)) continue;
    const a = Math.abs(signedArea(el.vertices));
    if (a < hostArea) { host = el; hostArea = a; }
  }
  if (shaft) {
    out.host_id = host?.id ?? '';
    if (!out.top_level_id) return null;
    return out;
  }
  if (!host) return null;
  out.host_id = host.id;
  out.top_level_id = '';
  out.top_offset = '';
  out.base_offset = '';
  return out;
}

function createPolygon(
  state: Pick<ToolStateSnapshot, 'drawingTarget' | 'drawingAttrs' | 'document' | 'project' | 'grids' | 'currentLevel'>,
  dispatch: (action: EditorAction) => void,
  vertices: { x: number; y: number }[],
) {
  const target = state.drawingTarget;
  if (!target) return;

  const existingIds = takenIds(state);
  const id = generateId(target.tableName, existingIds);
  const baseAttrs = defaultAttrs(target.tableName, resolveNextLevelId(state));
  const vDefaults = variantDefaults(target.tableName, target.variantId);
  let mergedAttrs: Record<string, string> = { ...baseAttrs, ...vDefaults, ...state.drawingAttrs, id };
  if (target.tableName === 'opening') {
    const attrs = polygonOpeningAttrs(mergedAttrs, vertices, state.document?.elements, target.variantId === 'shaft');
    if (!attrs) return; // a sketched opening needs a floor or roof under it
    mergedAttrs = attrs;
  }

  const element: PolygonElement = {
    id,
    tableName: target.tableName,
    discipline: target.discipline,
    geometry: 'polygon',
    vertices,
    attrs: mergedAttrs,
  };

  dispatch({ type: 'CREATE_ELEMENT', element });
  dispatch({ type: 'SET_DRAWING_STATE', state: { points: [], cursor: null } });
}
