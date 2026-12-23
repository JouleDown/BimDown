/**
 * Dormer placement (roof toolbar variant `dormer`, driven by the pick tool):
 * hover a sloped roof plane to preview, click to place the dormer's front
 * centre there. Creates the roof opening, dormer roof and walls as one undo
 * step (geometry/dormer.ts, model/dormerElements.ts).
 */
import { takenIds } from '../model/takenIds.ts';
import type { ToolContext, ToolStateSnapshot } from './types.ts';
import type { CanonicalElement, PolygonElement, Point } from '../model/elements.ts';
import { roofSolution } from '../geometry/attach.ts';
import { pointInPolygon, signedArea } from '../geometry/roofSolver.ts';
import { DORMER_DEFAULTS, DORMER_MIN, fitDormer, type DormerKind, type DormerLayout } from '../geometry/dormer.ts';
import { dormerElements } from '../model/dormerElements.ts';
import { clearNotice, saidAtCursor, showNotice } from '../state/modifyUi.ts';
import { formatLength, getProjectUnits } from '../utils/units.ts';
import { metre, lengthOr } from '../annotation/geometry.ts';

export const DORMER_VARIANT = 'dormer';
export const DORMER_KIND_KEY = '__dormer_kind';
export const DORMER_WIDTH_KEY = '__dormer_width';
export const DORMER_FRONT_KEY = '__dormer_front';
export const DORMER_OVERHANG_KEY = '__overhang';

const num = (s: string | undefined, fallback: number) => {
  const v = parseFloat(s ?? '');
  return Number.isFinite(v) ? v : fallback;
};

export function isDormerTarget(state: Pick<ToolStateSnapshot, 'drawingTarget'>): boolean {
  return state.drawingTarget?.tableName === 'roof' && state.drawingTarget.variantId === DORMER_VARIANT;
}

/** The roof under `p` (the smallest containing it) and the dormer it would get. */
export function dormerAt(state: ToolStateSnapshot, p: Point): { host: PolygonElement; layout: DormerLayout; width: number; shrunk: boolean } | { error: string; wanted?: Point[] } | null {
  const roofs: PolygonElement[] = [];
  for (const el of state.document?.elements.values() ?? []) {
    if (el.tableName === 'roof' && el.geometry === 'polygon' && el.vertices.length >= 3 && pointInPolygon(p, el.vertices)) roofs.push(el);
  }
  if (roofs.length === 0) return null;
  roofs.sort((a, b) => Math.abs(signedArea(a.vertices)) - Math.abs(signedArea(b.vertices)));
  const da = state.drawingAttrs;
  const opts = {
    kind: (da[DORMER_KIND_KEY] === 'shed' ? 'shed' : 'gable') as DormerKind,
    width: Math.max(DORMER_MIN.width * metre(), num(da[DORMER_WIDTH_KEY], DORMER_DEFAULTS.width * metre())),
    frontHeight: Math.max(DORMER_MIN.frontHeight * metre(), num(da[DORMER_FRONT_KEY], DORMER_DEFAULTS.frontHeight * metre())),
    slope: Math.min(60, Math.max(1, num(da.slope, DORMER_DEFAULTS.slope))),
    overhang: Math.max(0, num(da[DORMER_OVERHANG_KEY], DORMER_DEFAULTS.overhang * metre())),
  };
  let refused: { error: string; wanted?: Point[] } = { error: 'outside' };
  for (const host of roofs) {
    const fit = fitDormer({
      vertices: host.vertices, baseOffset: num(host.attrs.base_offset, 0),
      thickness: lengthOr(host.attrs.thickness, 0.2), solution: roofSolution(host),
    }, p, opts);
    if ('layout' in fit) return { host, ...fit };
    refused = fit;
  }
  return refused;
}

export function buildDormer(state: ToolStateSnapshot, host: PolygonElement, layout: DormerLayout): CanonicalElement[] {
  const da = state.drawingAttrs;
  return dormerElements({
    layout,
    hostRoofId: host.id,
    levelId: state.document?.levelId ?? state.currentLevel,
    taken: takenIds(state),
    wallThickness: 0.15 * metre(),
    roofThickness: lengthOr(da.thickness || host.attrs.thickness, 0.2),
    material: da.material || host.attrs.material || 'wood',
    wallMaterial: 'wood',
  });
}

const reasonKey = (error: string) =>
  (error === 'shallow' ? 'notice.dormerShallow' : error === 'tall' ? 'notice.dormerTall' : 'notice.dormerFlat');

/** Pick-tool hover: the dormer the click places, made to fit; where none fits, its outline in red and why. */
export function dormerHover(ctx: ToolContext, p: Point) {
  const state = ctx.getState(), r = dormerAt(state, p);
  const note = !r ? undefined : !('layout' in r) ? { key: reasonKey(r.error), warn: true }
    : r.shrunk ? { key: 'notice.dormerShrunk', values: { width: formatLength(r.width, getProjectUnits(state)) } } : undefined;
  ctx.dispatch({ type: 'SET_DRAWING_STATE', state: { points: r ? ('layout' in r ? r.layout.roof : r.wanted ?? []) : [], cursor: p, note } });
}

/** Pick-tool click: place the dormer (one undo step). */
export function dormerClick(ctx: ToolContext, p: Point, e: { pointerType?: string } = {}) {
  const state = ctx.getState();
  const r = dormerAt(state, p);
  if (!r) { showNotice('notice.dormerNoRoof'); return; }
  if (!('layout' in r)) {
    if (!saidAtCursor(state.drawingState?.note, e)) showNotice(reasonKey(r.error));
    return;
  }
  const elements = buildDormer(state, r.host, r.layout);
  clearNotice();
  ctx.dispatch({ type: 'CREATE_ELEMENTS', elements, description: 'Place dormer' });
  ctx.dispatch({ type: 'SET_DRAWING_STATE', state: { points: [], cursor: p } });
}
