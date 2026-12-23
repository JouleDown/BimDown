import { takenIds } from '../model/takenIds.ts';
import type { ToolHandler, ToolContext, ToolStateSnapshot } from './types.ts';
import type { CanonicalElement, LineElement, Point } from '../model/elements.ts';
import { hostTablesFor, widthAttrFor, isHostedTable } from '../model/elements.ts';
import { generateId } from '../model/ids.ts';
import { defaultAttrs } from '../model/defaults.ts';
import { computePixelSize } from '../utils/snap.ts';
import { resolveNextLevelId } from './levelUtil.ts';
import { resolveHostedGeometry, computeHostedPosition } from '../geometry/hosted.ts';
import { arcLength, nearestPointOnArc, pointOnArc } from '../geometry/arc.ts';
import { metre, lengthOr } from '../annotation/geometry.ts';
import { besideWalls, clearBeside, CORNER_STUB, fitInsert, insertSill, markOf, occupiedSpans, type InsertFit, type InsertSpan } from './insertFit.ts';
import { drawStep } from './drawSnap.ts';
import { parseTypedLength, typedKey } from './typedInput.ts';
import type { DrawingState, TypedInput } from '../state/editorTypes.ts';
import { formatLength, getProjectUnits } from '../utils/units.ts';
import { withGlobalHosts } from '../model/globalHosts.ts';
import { HOST_REACH, nearestHost } from '../model/seatInsert.ts';
import { showNotice } from '../state/modifyUi.ts';

/** What an insert of the open level can sit on: its walls and the multi-storey ones standing there. */
const hostsOf = (state: ToolStateSnapshot) => withGlobalHosts(state.project, state.currentLevel, state.document!.elements);

/** The host wall of a 3D raycast ("levelId:id"): of the open level or multi-storey. Another level's wall may have the same id. */
export function findHostById(
  elementId: string,
  elements: ReadonlyMap<string, CanonicalElement>,
  hostTables: Set<string>,
  levelId: string,
): LineElement | null {
  const colon = elementId.indexOf(':');
  const from = elementId.slice(0, Math.max(0, colon));
  if (from && from !== levelId && from !== 'global') return null;
  const rawId = elementId.slice(colon + 1);
  const el = elements.get(rawId);
  if (!el) return null;
  if (el.geometry !== 'line' && el.geometry !== 'spatial_line') return null;
  if (!hostTables.has(el.tableName)) return null;
  return el as LineElement;
}

/** How far from a wall's face the pointer picks it: a finger reaches a few pixels further when the plan is zoomed out. */
export const hostReach = (ctx: ToolContext) =>
  Math.max(HOST_REACH * metre(), ctx.pickPx ? ctx.pickPx * computePixelSize(ctx.screenToSvg) : 0);

/** Get the current level's elevation from project data. */
function getLevelElevation(state: ToolStateSnapshot): number {
  if (!state.project) return 0;
  const level = state.project.levels.find(l => l.id === state.currentLevel);
  return level?.elevation ?? 0;
}

/**
 * The wall under the pointer.
 * 1. 3D: raycast (screenToScenePoint) hits a wall mesh, which gives the position and the height
 * 2. In plan, or when no wall is hit: the nearest wall to the point on the floor
 */
function hostUnder(
  ctx: ToolContext, e: React.PointerEvent, state: ToolStateSnapshot, hostTables: Set<string>, tableName: string, elementHeight: number,
): { wall: LineElement; t: number; baseOffset: number; side: number } | null {
  const elements = hostsOf(state);
  const sceneHit = ctx.screenToScenePoint?.(e.clientX, e.clientY);
  const hitWall = sceneHit ? findHostById(sceneHit.elementId, elements, hostTables, state.currentLevel) : null;
  if (sceneHit && hitWall) {
    const raw = sceneHit.elevation - getLevelElevation(state) - elementHeight / 2;
    return {
      wall: hitWall, t: computeHostedPosition(hitWall, sceneHit), side: sideOf(hitWall, sceneHit),
      baseOffset: tableName === 'door' ? 0 : Math.max(0, Math.round(raw * 100) / 100),
    };
  }
  const p = ctx.screenToSvg(e.clientX, e.clientY);
  const hit = p && nearestHost(p, elements, hostTables, hostReach(ctx));
  return hit ? { ...hit, baseOffset: 0, side: sideOf(hit.wall, p) } : null;
}

/** The side of `wall` the point is on: + = left of its direction. */
function sideOf(wall: LineElement, p: Point): number {
  if (wall.arc) {
    const { point, t } = nearestPointOnArc(p, wall.start, wall.end, wall.arc);
    const { tangent } = pointOnArc(wall.start, wall.end, wall.arc, t);
    return tangent.x * (p.y - point.y) - tangent.y * (p.x - point.x);
  }
  const dx = wall.end.x - wall.start.x, dy = wall.end.y - wall.start.y;
  return (dx * (p.y - wall.start.y) - dy * (p.x - wall.start.x)) / (Math.hypot(dx, dy) || 1);
}

/** Screen px within which a door goes to the middle of its stretch of wall, and the pointer keeps the swing's side. */
const CENTER_PX = 4;
const KEEP_SIDE_PX = 2;

interface Candidate {
  /** What a click places; null without a wall or a free spot there. */
  element: LineElement | null;
  /** The distance along the wall under the pointer (before rounding). */
  host?: { id: string; t: number };
  baseOffset?: number;
  dims?: DrawingState['dims'];
  note?: DrawingState['note'];
  /** The insert in the way. */
  blockedBy?: string;
}

/** The insert a click makes on `raw`: at a round or typed distance from the nearer side, a door opening to the pointer's side. */
function candidateOn(ctx: ToolContext, raw: { wall: LineElement; t: number; baseOffset: number; side: number }, opts: { px: number; free?: boolean; typed?: TypedInput }): Candidate {
  const state = ctx.getState();
  const target = state.drawingTarget!;
  const elements = hostsOf(state);
  const da = state.drawingAttrs;
  const baseAttrs = defaultAttrs(target.tableName, resolveNextLevelId(state));
  const width = lengthOr(da[widthAttrFor(target.tableName)] || baseAttrs[widthAttrFor(target.tableName)], 0.9);
  // Toolbar input wins over the raycast-derived base offset (in 2D there is no Z to derive one from)
  const baseOffsetStr = da.base_offset != null && da.base_offset !== '' ? da.base_offset : String(raw.baseOffset);
  const { sill, height } = insertSill(target.tableName, { ...baseAttrs, ...da, base_offset: baseOffsetStr });
  const { wall } = raw;
  const len = wall.arc ? arcLength(wall.start, wall.end, wall.arc) : Math.hypot(wall.end.x - wall.start.x, wall.end.y - wall.start.y);
  const host = { id: wall.id, t: raw.t };
  const spans = occupiedSpans(wall, elements);
  // Beside a wall that meets this one a little wall stays; a typed distance, or Alt, is taken as it is
  const fit = (at: number, stub = opts.free ? 0 : CORNER_STUB * metre()): InsertFit => {
    const one = (all: InsertSpan[]) => fitInsert(all, at, width, len, sill, height, 0.005 * metre());
    return besideWalls(wall, elements, spans, stub, all => { const f = one(all); return f.ok ? f : null; }) ?? one(spans);
  };

  let found = fit(raw.t);
  if (!found.ok) return { element: null, host, note: overlapNote(elements, found.blockedBy), blockedBy: found.blockedBy };
  const { before, after } = clearBeside(wall, elements, found.position - width / 2, found.position + width / 2);
  const nearStart = before <= after;
  const unit = getProjectUnits(state);
  const typed = opts.typed ? parseTypedLength(opts.typed.length, unit) : null;
  const goTo = (gap: number, stub?: number) => found.ok && fit(nearStart ? found.position - before + gap : found.position + after - gap, stub);
  if (typed !== null) {
    if (typed < 0 || typed > before + after + 1e-9) return { element: null, host, note: { key: 'notice.insertNoRoom', values: { length: formatLength(before + after, unit) }, warn: true } };
    found = goTo(typed, 0) || found;
  } else if (!opts.free && !found.moved && !state.disabledSnapTypes.has('length')) {
    if (Math.abs(before - after) / 2 <= CENTER_PX * opts.px) found = goTo((before + after) / 2) || found;
    else {
      const step = drawStep(opts.px, unit);
      found = goTo(Math.round((nearStart ? before : after) / step) * step) || found;
    }
  }
  if (!found.ok) return { element: null, host, note: overlapNote(elements, found.blockedBy), blockedBy: found.blockedBy };

  const { start, end } = resolveHostedGeometry(wall, found.position, width);
  const id = generateId(target.tableName, takenIds(state));
  const last = state.drawingState?.preview?.[0];
  const swing: Record<string, string> = target.tableName !== 'door' ? {} : {
    swing_side: Math.abs(raw.side) <= KEEP_SIDE_PX * opts.px && last?.hostId === wall.id ? last.attrs.swing_side : raw.side >= 0 ? 'left' : 'right',
  };
  const element: LineElement = {
    id,
    tableName: target.tableName,
    discipline: target.discipline,
    geometry: 'line',
    start,
    end,
    strokeWidth: 0.1 * metre(),
    attrs: { ...baseAttrs, ...da, ...swing, id, host_id: wall.id, position: found.position.toFixed(3), base_offset: baseOffsetStr },
    hostId: wall.id,
    locationParam: found.position,
  };
  let dims: Candidate['dims'];
  if (!wall.arc) {
    const c = clearBeside(wall, elements, found.position - width / 2, found.position + width / 2);
    const u = { x: (wall.end.x - wall.start.x) / len, y: (wall.end.y - wall.start.y) / len };
    dims = [
      { a: { x: start.x - u.x * c.before, y: start.y - u.y * c.before }, b: start },
      { a: end, b: { x: end.x + u.x * c.after, y: end.y + u.y * c.after } },
    ];
  }
  return { element, host, baseOffset: raw.baseOffset, dims };
}

/** "D101 is already here", by the number people see. */
function overlapNote(elements: ReadonlyMap<string, CanonicalElement>, id: string): DrawingState['note'] {
  return { key: 'notice.insertOverlap', values: { id: markOf(elements.get(id), id) }, warn: true };
}

function candidateAt(ctx: ToolContext, e: React.PointerEvent): Candidate | null {
  const state = ctx.getState();
  const target = state.drawingTarget;
  if (!target || !state.document || !isHostedTable(target.tableName)) return null;
  const da = state.drawingAttrs;
  const elementHeight = lengthOr(da.height || defaultAttrs(target.tableName, resolveNextLevelId(state)).height, 2.1);
  const raw = hostUnder(ctx, e, state, hostTablesFor(target.tableName), target.tableName, elementHeight);
  return raw ? candidateOn(ctx, raw, { px: pxAt(ctx, e), free: e.altKey, typed: state.drawingState?.typed }) : { element: null };
}

const pxAt = (ctx: ToolContext, e: { clientX: number; clientY: number }): number => {
  const a = ctx.screenToSvg(e.clientX, e.clientY), b = ctx.screenToSvg(e.clientX + 1, e.clientY);
  return (a && b && Math.hypot(b.x - a.x, b.y - a.y)) || 0.01 * metre();
};

/** The placed part of the state: `points[0]` … `cursor` is the opening's span (the 3D view draws it). */
const shown = (c: Candidate, at: Point | null, typed: TypedInput | undefined): DrawingState => ({
  points: c.element ? [c.element.start] : [], cursor: c.element?.end ?? at,
  baseOffset: c.baseOffset, preview: c.element ? [c.element] : undefined, dims: c.dims, note: c.note, host: c.host, typed,
});

/** The one just placed: the pointer is still on it, which needs no "no room here". */
let justPlaced: string | null = null;

function place(ctx: ToolContext, c: Candidate) {
  if (c.note) showNotice(c.note.key, c.note.values);
  if (!c.element) return;
  ctx.dispatch({ type: 'CREATE_ELEMENT', element: c.element });
  justPlaced = c.element.id;
  ctx.dispatch({ type: 'SET_DRAWING_STATE', state: { points: [], cursor: c.element.end } });
  ctx.setSnap(null);
}

export const drawHostedTool: ToolHandler = {
  cursor: 'crosshair',

  onPointerDown(ctx: ToolContext, e: React.PointerEvent) {
    if (e.button !== 0) return;
    const c = candidateAt(ctx, e);
    if (c) place(ctx, c);
  },

  onPointerMove(ctx: ToolContext, e: React.PointerEvent) {
    const c = candidateAt(ctx, e);
    if (c && c.blockedBy !== justPlaced) justPlaced = null;
    if (c?.blockedBy && c.blockedBy === justPlaced) c.note = undefined;
    if (c) ctx.dispatch({ type: 'SET_DRAWING_STATE', state: shown(c, ctx.screenToSvg(e.clientX, e.clientY), ctx.getState().drawingState?.typed) });
  },

  /** A typed distance from the nearer side (the smaller of the two shown); Enter places. */
  onKeyDown(ctx: ToolContext, e: KeyboardEvent) {
    const state = ctx.getState();
    const ds = state.drawingState;
    if (!ds?.host || !state.document) return false;
    const r = typedKey(e, ds.typed, 'number');
    if (!r.handled || e.key === 'Tab') return r.handled;
    e.preventDefault();
    const wall = hostsOf(state).get(ds.host.id);
    if (!wall || wall.geometry !== 'line') return true;
    const c = candidateOn(ctx, { wall, t: ds.host.t, baseOffset: ds.baseOffset ?? 0, side: ds.preview?.[0]?.attrs.swing_side === 'right' ? -1 : 1 },
      { px: computePixelSize(ctx.screenToSvg), typed: r.typed });
    if (r.commit) place(ctx, c);
    else ctx.dispatch({ type: 'SET_DRAWING_STATE', state: shown(c, ds.cursor, r.typed) });
    return true;
  },
};
