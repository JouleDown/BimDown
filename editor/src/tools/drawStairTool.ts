/**
 * Stair placement tool (stair by component). Clicks along the walking line,
 * depending on `drawingAttrs.stair_type`:
 *   - straight                  → 2 clicks: bottom, top
 *   - quarter_turn (L)          → 3 clicks: start, corner, end
 *   - half_turn (U)             → 4 clicks: start, landing entry, landing exit, end
 *     (Turn = Winders: the landing turns as winder treads, stair_type winder)
 *   - winder                    → 3 clicks, an L whose corner is 3 winders
 *   - curved / spiral           → 3 clicks: centre, a point on the walking
 *     line (radius, start), a point giving the direction; the sweep is
 *     risers × going on the walking line (layoutCurvedStair)
 *   - double_return isn't offered: it has no layout yet (elements/stair.tsx).
 * The "Sketch" variant (tools/stairSketchTool.ts) draws boundary + risers.
 *
 * One placement creates, as one undo step (geometry/stair.ts layoutStair):
 * the stair (= its first run), the stair_landing / stair_run rows after it
 * (hosted on the stair) and, per the drawing bar's Railings option (default
 * both sides), CSV-only stair railings whose path follows the stair.
 *
 * Rise: base_offset → top level + top_offset (the vertical span, as for a
 * straight stair); `step_count` is the stair's total riser count. Runs are
 * locked to risers × going. With a going typed in the bar the clicks give way
 * to it; without one the first click counts and the going follows (straight:
 * the run is as long as clicked), and the last run ends after the risers left.
 */
import { takenIds } from '../model/takenIds.ts';
import type { ToolHandler, ToolContext, ToolStateSnapshot } from './types.ts';
import type { Point } from '../model/elements.ts';
import { defaultAttrs } from '../model/defaults.ts';
import { drawSnap } from './drawSnap.ts';
import { typedFrom, typedTarget, typePoint } from './typedPoint.ts';
import { computePixelSize, type SnapResult } from '../utils/snap.ts';
import type { DrawingState } from '../state/editorTypes.ts';
import type { CanonicalElement } from '../model/elements.ts';
import { resolveNextLevelId } from './levelUtil.ts';
import { formatLength, getProjectUnits } from '../utils/units.ts';
import { defaultGoing, fitStairPoints, layoutCurvedStair, layoutStair, STAIR_LIMITS, type StairLayout } from '../geometry/stair.ts';
import { stairSketchTool } from './stairSketchTool.ts';
import { unitsPerMetreOf } from '../utils/units.ts';
import { stairElements, STAIR_RAILINGS_KEY, STAIR_TURN_KEY } from '../model/stairElements.ts';
import { lengthOr, metre } from '../annotation/geometry.ts';

/** Clicks a stair type needs (the walking line's points). */
export function clicksRequired(stairType: string | undefined): number {
  switch (stairType) {
    case 'quarter_turn': return 3;
    case 'winder':       return 3;
    case 'curved':
    case 'spiral':       return 3;
    case 'half_turn':    return 4;
    default:             return 2;
  }
}

/** True when the active stair_type calls for the multi-click path. */
export function isMultiClickStair(stairType: string | undefined): boolean {
  return clicksRequired(stairType) > 2;
}

const snapAt = (ctx: ToolContext, e: React.PointerEvent) =>
  drawSnap(ctx, e, { anchor: ctx.getState().drawingState?.points.at(-1) });

/** Curved / spiral: clicks are centre, walking-line point, direction. */
export function isCurvedStair(stairType: string | undefined): boolean {
  return stairType === 'curved' || stairType === 'spiral';
}


/** Winder risers per turn of the stair being drawn (0 = flat landing): 3 for an L, 6 for a U. */
export function windersPerTurn(da: Record<string, string>): number {
  const t = da.stair_type;
  if (t === 'winder') return 3;
  if (da[STAIR_TURN_KEY] !== 'winders') return 0;
  return t === 'quarter_turn' ? 3 : t === 'half_turn' ? 6 : 0;
}

const isSketch = (state: Pick<ToolStateSnapshot, 'drawingTarget'>) => state.drawingTarget?.variantId === 'sketch';

export const drawStairTool: ToolHandler = {
  cursor: 'crosshair',

  onKeyDown(ctx: ToolContext, e: KeyboardEvent) {
    if (isSketch(ctx.getState())) return stairSketchTool.onKeyDown?.(ctx, e) ?? false;
    const { drawingState: ds } = ctx.getState();
    return typePoint(ctx, e, p => placeStairPoint(ctx, p), typed => { if (ds?.cursor) show(ctx, ds.cursor, typed); });
  },

  onPointerDown(ctx: ToolContext, e: React.PointerEvent) {
    if (isSketch(ctx.getState())) { stairSketchTool.onPointerDown?.(ctx, e); return; }
    if (e.button !== 0) return;
    const snap = snapAt(ctx, e);
    if (!snap) return;
    ctx.setSnap(snap);
    placeStairPoint(ctx, typedTarget(ctx, aim(ctx, snap)));
  },

  onPointerMove(ctx: ToolContext, e: React.PointerEvent) {
    if (isSketch(ctx.getState())) { stairSketchTool.onPointerMove?.(ctx, e); return; }
    const snap = snapAt(ctx, e);
    if (!snap) return;
    show(ctx, aim(ctx, snap), ctx.getState().drawingState?.typed);
    ctx.setSnap(snap);
  },
};

/** Within this many screen px a straight run takes the comfortable length. */
const MAGNET_PX = 8;

/** The snapped point; a straight run in open space ends on its comfortable length when that is close. */
function aim(ctx: ToolContext, snap: SnapResult): Point {
  const state = ctx.getState();
  const a = state.drawingState?.points[0];
  const p = snap.point;
  if (!a || snap.snapX || snap.snapY || clicksRequired(state.drawingAttrs.stair_type) > 2) return p;
  const l = Math.hypot(p.x - a.x, p.y - a.y);
  const want = Math.max(2, Math.round(num(state.drawingAttrs.step_count, 18))) * drawGoing(state);
  if (l < 1e-9 || Math.abs(l - want) > MAGNET_PX * computePixelSize(ctx.screenToSvg)) return p;
  return { x: a.x + (p.x - a.x) * want / l, y: a.y + (p.y - a.y) * want / l };
}

/** The stair a click at `cursor` (or the typed length toward it) leads to, and what it comes to. */
function show(ctx: ToolContext, cursor: Point, typed: DrawingState['typed']) {
  const state = ctx.getState();
  const unit = getProjectUnits(state);
  const points = state.drawingState?.points ?? [];
  const p = stairPreview(state, typedFrom(points[points.length - 1], cursor, typed, unit, true));
  const going = p && formatLength(p.going, unit);
  ctx.dispatch({
    type: 'SET_DRAWING_STATE',
    state: {
      points, cursor, typed, preview: p?.elements,
      note: !p || !going ? undefined
        : p.needs ? { key: 'drawing.stairShort', values: { length: formatLength(p.length!, unit), going, needs: formatLength(p.needs, unit) }, warn: true }
        : p.length !== undefined ? { key: 'drawing.stairLength', values: { steps: p.steps, going, length: formatLength(p.length, unit) }, warn: p.deep }
        : p.built < p.steps ? { key: 'drawing.stairLeft', values: { built: p.built, left: p.steps - p.built, going } }
        : { key: 'drawing.stairDone', values: { steps: p.steps, going } },
    },
  });
}

/** Handle a placed point (click or typed). */
function placeStairPoint(ctx: ToolContext, p: Point) {
  const state = ctx.getState();
  const placed = state.drawingState?.points ?? [];
  const last = placed[placed.length - 1];
  if (last && Math.hypot(p.x - last.x, p.y - last.y) < 1e-6) return;
  // Every click lands where the treads put it
  const points = fitClicks(state, [...placed, p]);
  if (points.length < clicksRequired(state.drawingAttrs.stair_type)) {
    ctx.dispatch({ type: 'SET_DRAWING_STATE', state: { points, cursor: points[points.length - 1] } });
    return;
  }
  const elements = stairFrom(state, points);
  if (!elements) return;
  ctx.dispatch({ type: 'CREATE_ELEMENTS', elements, description: 'Place stair' });
  ctx.dispatch({ type: 'SET_DRAWING_STATE', state: { points: [], cursor: null } });
  ctx.setSnap(null);
}

/** UI-only drawing attr: the going (tread depth) typed in the drawing bar, project units; empty = the default for the riser (2R + G = 630 mm). */
export const STAIR_GOING_KEY = '__going';

/** Going the stair being drawn uses (project units): typed, else the default for its riser height. */
export function drawGoing(state: Pick<ToolStateSnapshot, 'document' | 'project' | 'drawingAttrs'>): number {
  const da = state.drawingAttrs;
  const typed = num(da[STAIR_GOING_KEY], 0);
  if (typed > 0) return typed;
  const upm = unitsPerMetreOf(getProjectUnits(state));
  const { baseZ, topZ } = stairSpan(state);
  const steps = Math.max(2, Math.round(num(da.step_count, 18)));
  return defaultGoing((topZ - baseZ) / steps / upm) * upm;
}

type StairState = Pick<ToolStateSnapshot, 'document' | 'project' | 'drawingAttrs' | 'grids'>;

/**
 * Walking-line clicks (plus cursor) fitted so every run is its risers × going.
 * With no going typed in the bar the clicked length sets it.
 */
export function fitClicks(state: StairState, points: Point[]): Point[] {
  const da = state.drawingAttrs;
  if (isCurvedStair(da.stair_type)) return fitCurvedClicks(points, lengthOr(da.width, 1.2));
  const steps = Math.max(2, Math.round(num(da.step_count, 18)));
  const need = clicksRequired(da.stair_type), going = drawGoing(state);
  let free: { min: number; max: number } | undefined;
  if (!(num(da[STAIR_GOING_KEY], 0) > 0) && points.length >= 2) {
    const upm = unitsPerMetreOf(getProjectUnits(state));
    const { baseZ, topZ } = stairSpan(state);
    const min = STAIR_LIMITS.goingMin * upm;
    free = { min, max: Math.max(min, STAIR_LIMITS.blondelMax * upm - 2 * (topZ - baseZ) / steps, going) };
  }
  return fitStairPoints(points, need, lengthOr(da.width, 1.2), steps, going, windersPerTurn(da), free);
}

/** Curved stair clicks: the walking line keeps clear of the centre (inner edge at least 50 mm from it). */
function fitCurvedClicks(points: Point[], width: number): Point[] {
  if (points.length < 2) return points;
  const [c, p] = points;
  const d = Math.hypot(p.x - c.x, p.y - c.y);
  const min = width / 2 + 0.05 * metre();
  if (d >= min) return points;
  const ux = d > 1e-9 ? (p.x - c.x) / d : 1, uy = d > 1e-9 ? (p.y - c.y) / d : 0;
  return [c, { x: c.x + ux * min, y: c.y + uy * min }, ...points.slice(2)];
}

/** Layout of the stair the clicks (plus cursor) describe, all clicks given; null while incomplete. */
export function stairLayoutFor(state: Pick<ToolStateSnapshot, 'document' | 'project' | 'drawingAttrs'>, points: Point[]): StairLayout | null {
  const da = state.drawingAttrs;
  const width = lengthOr(da.width, 1.2);
  const steps = Math.max(2, Math.round(num(da.step_count, 18)));
  const { baseZ, topZ } = stairSpan(state);
  if (isCurvedStair(da.stair_type)) {
    if (points.length < 3) return null;
    const [c, p, q] = points;
    const radius = Math.hypot(p.x - c.x, p.y - c.y);
    const a0 = Math.atan2(p.y - c.y, p.x - c.x);
    const ccw = (p.x - c.x) * (q.y - c.y) - (p.y - c.y) * (q.x - c.x) >= 0;
    return layoutCurvedStair(c, radius, a0, ccw, steps, drawGoing(state), baseZ, topZ);
  }
  return layoutStair(points, width, steps, baseZ, topZ, windersPerTurn(da));
}

export interface StairPreview {
  elements: CanonicalElement[];
  /** Risers on the runs clicked so far, and all of them. */
  built: number;
  steps: number;
  going: number;
  /** Plan length of a straight run; the length its treads need when they are too shallow. */
  length?: number;
  needs?: number;
  /** The treads are deeper than a comfortable stair allows. */
  deep?: boolean;
}

/**
 * The stair the next click at `cursor` leads to, as it will be built. The
 * runs not clicked yet are guessed: an L turns left, a U comes straight back.
 */
export function stairPreview(state: ToolStateSnapshot, cursor: Point): StairPreview | null {
  const da = state.drawingAttrs;
  const placed = state.drawingState?.points ?? [];
  if (placed.length === 0) return null;
  const pts = fitClicks(state, [...placed, cursor]);
  const need = clicksRequired(da.stair_type);
  const [a, b, c] = pts;
  if (Math.hypot(b.x - a.x, b.y - a.y) < 1e-6) return null;
  const width = lengthOr(da.width, 1.2);
  const left = { x: a.y - b.y, y: b.x - a.x }, l = Math.hypot(left.x, left.y);
  if (need > 2 && pts.length === 2) pts.push(isCurvedStair(da.stair_type) || need === 3
    ? { x: b.x + left.x / l, y: b.y + left.y / l } : { x: b.x + left.x / l * width * 1.1, y: b.y + left.y / l * width * 1.1 });
  if (need === 4 && pts.length === 3) pts.push({ x: pts[2].x + a.x - b.x, y: pts[2].y + a.y - b.y });
  const fitted = fitClicks(state, pts);
  const layout = stairLayoutFor(state, fitted);
  const elements = stairFrom(state, fitted);
  if (!layout || !elements) return null;
  const steps = Math.max(2, Math.round(num(da.step_count, 18)));
  const run = layout.runs[0];
  const length = run.arc ? Math.abs(run.arc.sweep) * run.arc.r : Math.hypot(run.end.x - run.start.x, run.end.y - run.start.y);
  const going = length / run.steps;
  const min = STAIR_LIMITS.goingMin * unitsPerMetreOf(getProjectUnits(state));
  const guessed = need > 2 && !isCurvedStair(da.stair_type) && !c;
  return {
    elements, steps, going, built: guessed ? run.steps : steps,
    ...(need <= 2 ? { length, deep: 2 * (spanOf(state) / steps) + going > STAIR_LIMITS.blondelMax * unitsPerMetreOf(getProjectUnits(state)) + 1e-6, ...(going < min - 1e-6 ? { needs: min * steps } : {}) } : {}),
  };
}

const spanOf = (s: StairState) => { const { baseZ, topZ } = stairSpan(s); return topZ - baseZ; };

const num = (s: string | undefined, fallback: number) => {
  const v = parseFloat(s ?? '');
  return Number.isFinite(v) ? v : fallback;
};

/** Level-relative rise of the stair being drawn: base_offset → top level + top_offset. */
export function stairSpan(state: Pick<ToolStateSnapshot, 'document' | 'project' | 'drawingAttrs'>): { baseZ: number; topZ: number } {
  const da = state.drawingAttrs;
  const levels = state.project?.levels ?? [];
  const curId = state.document?.levelId ?? '';
  const curElev = levels.find(l => l.id === curId)?.elevation ?? 0;
  const baseZ = num(da.base_offset, 0);
  const topLevel = levels.find(l => l.id === (da.top_level_id || curId));
  let topZ = (topLevel?.elevation ?? curElev) - curElev + num(da.top_offset, 0);
  if (topZ - baseZ < 1e-6) topZ = baseZ + 3;
  return { baseZ, topZ };
}

/** The rows of the stair the fitted clicks describe. */
function stairFrom(state: StairState, points: Point[]): CanonicalElement[] | null {
  const da = state.drawingAttrs;
  const layout = stairLayoutFor(state, points);
  if (!layout) return null;
  // Turning by winders makes it a winder stair (IfcStairTypeEnum *_WINDING)
  const stairType = layout.landings.some(l => l.steps) ? 'winder' : da.stair_type;
  return stairElements({
    layout,
    taken: takenIds(state),
    levelId: state.document?.levelId ?? '',
    attrs: { ...defaultAttrs('stair', resolveNextLevelId(state as ToolStateSnapshot)), ...da, ...(stairType ? { stair_type: stairType } : {}) },
    width: lengthOr(da.width, 1.2),
    railings: da[STAIR_RAILINGS_KEY],
  });
}
