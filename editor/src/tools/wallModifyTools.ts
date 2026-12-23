/**
 * Modify tools for walls (Revit TR / single trim / SL):
 *   trim_corner — pick two walls; both trim or extend to their corner, the
 *                 picked sides are kept.
 *   trim_single — pick a reference (wall or grid line), then a wall to trim
 *                 or extend to it.
 *   split       — click a wall to split it there; hosted doors / windows go
 *                 to the half they sit in.
 * The tools stay active after each operation; Esc drops the first pick, then
 * leaves the tool.
 */
import { metre } from '../annotation/geometry.ts';
import { elementOf, isGlobalId, snapElements } from '../model/globalHosts.ts';
import { showNotice } from '../state/modifyUi.ts';
import { takenIds } from '../model/takenIds.ts';
import type { ToolHandler, ToolContext, ToolStateSnapshot } from './types.ts';
import type { EditorAction, ModifyState, Tool } from '../state/editorTypes.ts';
import type { CanonicalElement, LineElement, Point } from '../model/elements.ts';
import { drawSnap, drawStep } from './drawSnap.ts';
import { parseTypedLength, typedKey } from './typedInput.ts';
import { computePixelSize, nearestPointOnSegment } from '../utils/snap.ts';
import { formatLength, getProjectUnits } from '../utils/units.ts';
import { isJoinable, projectOnWall, wallLength } from '../geometry/wallJoins.ts';
import { isPinned } from '../model/pins.ts';
import { nearestPointOnArc } from '../geometry/arc.ts';
import {
  MIN_PIECE, refLineOfElement, splitWall, straightWall, trimExtendToCorner, trimExtendToReference, type Patch, type RefLine,
} from '../geometry/wallEdit.ts';

const GRID_PREFIX = 'grid:';

/** Shortcut key → modify tool (2D, disciplines that draw walls). */
export const MODIFY_TOOL_SHORTCUTS: Record<string, Tool> = { J: 'trim_corner', E: 'trim_single', K: 'split' };

export function enterModifyTool(dispatch: (a: EditorAction) => void, tool: Tool) {
  dispatch({ type: 'SET_TOOL', tool });
  dispatch({ type: 'SET_DRAWING_TARGET', target: null });
  dispatch({ type: 'SET_DRAWING_STATE', state: { points: [], cursor: null } });
  dispatch({ type: 'CLEAR_SELECTION' });
}

function svgAt(ctx: ToolContext, e: { clientX: number; clientY: number }): Point | null {
  return ctx.screenToSvg(e.clientX, e.clientY);
}

/** Nearest wall-like element under `p` (within its thickness plus a few px); a multi-storey wall with its `global:` id. */
export function wallAt(ctx: ToolContext, state: ToolStateSnapshot, p: Point, straightOnly: boolean): string | null {
  const tol = computePixelSize(ctx.screenToSvg) * (ctx.pickPx ?? 6);
  let best: string | null = null, bestD = Infinity;
  for (const el of snapElements(state)?.values() ?? []) {
    if (!isJoinable(el) || (straightOnly && el.arc) || isPinned(el)) continue;
    const q = el.arc ? nearestPointOnArc(p, el.start, el.end, el.arc).point : nearestPointOnSegment(p, el.start, el.end);
    const d = Math.hypot(q.x - p.x, q.y - p.y) - el.strokeWidth / 2;
    if (d <= tol && d < bestD) { bestD = d; best = el.id; }
  }
  return best;
}

/** A multi-storey element can't be changed here: true, and says so. */
export function refuseGlobal(id: string | null): boolean {
  if (!id || !isGlobalId(id)) return false;
  showNotice('notice.globalElement');
  return true;
}

function gridAt(ctx: ToolContext, state: ToolStateSnapshot, p: Point): string | null {
  const tol = computePixelSize(ctx.screenToSvg) * (ctx.pickPx ?? 6);
  let best: string | null = null, bestD = tol;
  for (const g of state.grids) {
    const q = nearestPointOnSegment(p, { x: g.x1, y: g.y1 }, { x: g.x2, y: g.y2 });
    const d = Math.hypot(q.x - p.x, q.y - p.y);
    if (d <= bestD) { bestD = d; best = GRID_PREFIX + g.id; }
  }
  return best;
}

function refLine(state: ToolStateSnapshot, id: string): RefLine | null {
  if (id.startsWith(GRID_PREFIX)) {
    const g = state.grids.find(gr => gr.id === id.slice(GRID_PREFIX.length));
    if (!g) return null;
    const len = Math.hypot(g.x2 - g.x1, g.y2 - g.y1);
    return len > 1e-9 ? { p: { x: g.x1, y: g.y1 }, d: { x: (g.x2 - g.x1) / len, y: (g.y2 - g.y1) / len } } : null;
  }
  return refLineOfElement(elementOf(id, state.document, state.project));
}

/** Highlight the element the next click would pick (SVG data-id is the raw id). */
function hover(ctx: ToolContext, state: ToolStateSnapshot, id: string | null) {
  const next = id && !id.startsWith(GRID_PREFIX) && !isGlobalId(id) ? id : null;
  if (next !== state.hoveredId) ctx.dispatch({ type: 'SET_HOVER', id: next });
}

/** Centreline of a picked wall or grid, drawn highlighted until the second pick. */
function pickedLine(state: ToolStateSnapshot, id: string): { start: Point; end: Point } | undefined {
  if (id.startsWith(GRID_PREFIX)) {
    const g = state.grids.find(gr => gr.id === id.slice(GRID_PREFIX.length));
    return g ? { start: { x: g.x1, y: g.y1 }, end: { x: g.x2, y: g.y2 } } : undefined;
  }
  const el = elementOf(id, state.document, state.project);
  return el && (el.geometry === 'line' || el.geometry === 'spatial_line') ? { start: el.start, end: el.end } : undefined;
}

function resetPick(ctx: ToolContext) {
  ctx.dispatch({ type: 'SET_DRAWING_STATE', state: { points: [], cursor: null } });
}

function escKey(ctx: ToolContext, e: KeyboardEvent): boolean {
  if (e.key !== 'Escape') return false;
  const state = ctx.getState();
  if (state.drawingState?.pick) {
    resetPick(ctx);
  } else {
    ctx.dispatch({ type: 'SET_TOOL', tool: 'select' });
    ctx.dispatch({ type: 'SET_DRAWING_STATE', state: null });
    ctx.dispatch({ type: 'SET_HOVER', id: null });
  }
  return true;
}

function twoPickTool(
  firstAt: (ctx: ToolContext, state: ToolStateSnapshot, p: Point) => string | null,
  description: string,
  patchFor: (state: ToolStateSnapshot, first: { id: string; point: Point }, secondId: string, p: Point) => Patch | null | undefined | false,
  /** The first pick is only gone by, not changed: a multi-storey wall will do. */
  reference = false,
): ToolHandler {
  return {
    cursor: 'crosshair',
    onPointerDown(ctx, e) {
      if (e.button !== 0) return;
      const p = svgAt(ctx, e);
      if (!p) return;
      const state = ctx.getState();
      const pick = state.drawingState?.pick;
      if (!pick) {
        const id = firstAt(ctx, state, p);
        if (!id || (!reference && refuseGlobal(id))) return;
        ctx.dispatch({ type: 'SET_DRAWING_STATE', state: { points: [], cursor: p, pick: { id, point: p, line: pickedLine(state, id) } } });
        return;
      }
      const second = wallAt(ctx, state, p, true);
      if (!second || second === pick.id || refuseGlobal(second)) return;
      const patch = patchFor(state, pick, second, p);
      if (!patch) return;
      ctx.dispatch({ type: 'APPLY_PATCH', description, patches: patch });
      resetPick(ctx);
    },
    onPointerMove(ctx, e) {
      const p = svgAt(ctx, e);
      if (!p) return;
      const state = ctx.getState();
      const ds = state.drawingState;
      const pick = ds?.pick;
      const id = pick ? wallAt(ctx, state, p, true) : firstAt(ctx, state, p);
      hover(ctx, state, id);
      if (!pick || !ds) return;
      const patch = id && id !== pick.id && !isGlobalId(id) ? patchFor(state, pick, id, p) : null;
      ctx.dispatch({ type: 'SET_DRAWING_STATE', state: { ...ds, cursor: p, modify: patch ? changeOf(state, patch) : undefined } });
    },
    onKeyDown: escKey,
  };
}

export const trimCornerTool = twoPickTool(
  (ctx, state, p) => wallAt(ctx, state, p, true),
  'Trim/Extend to corner',
  (state, first, second, p) => state.document && trimExtendToCorner(state.document.elements, first.id, first.point, second, p),
);

export const trimSingleTool = twoPickTool(
  (ctx, state, p) => wallAt(ctx, state, p, true) ?? gridAt(ctx, state, p),
  'Trim/Extend to reference',
  (state, first, second, p) => {
    const els = state.document?.elements;
    const ref = refLine(state, first.id);
    return els && ref && straightWall(els, second) && trimExtendToReference(els, ref, second, p);
  },
  true,
);

/** Before and after of a patch: ghosts of what stays or is added, the stretches and inserts that go. */
function changeOf(state: ToolStateSnapshot, patch: Patch): ModifyState {
  const preview: CanonicalElement[] = [];
  const cut: NonNullable<ModifyState['cut']> = [];
  for (const [id, el] of patch) {
    const was = state.document?.elements.get(id);
    if (el) preview.push(el);
    if (!was || was.geometry !== 'line') continue;
    if (!el) { cut.push({ start: was.start, end: was.end }); continue; }
    if (el.geometry !== 'line' || !isJoinable(was)) continue;
    const len = wallLength(was);
    for (const end of ['start', 'end'] as const) {
      const at = projectOnWall(was, el[end])?.along ?? 0;
      if (at > 1e-6 && at < len - 1e-6) cut.push({ start: was[end], end: el[end] });
    }
  }
  return { preview, cut };
}

/** Where the wall under the pointer splits: a round or typed distance from its nearer end, a snap point first. */
function splitAt(ctx: ToolContext, e: { clientX: number; clientY: number; altKey?: boolean }) {
  const raw = svgAt(ctx, e);
  const state = ctx.getState();
  const id = raw && wallAt(ctx, state, raw, false);
  const wall = id ? state.document?.elements.get(id) : undefined;
  if (!raw || !isJoinable(wall) || !state.document) return null;
  const snap = drawSnap(ctx, e, { exclude: new Set([wall.id]), round: false });
  if (!snap) return null;
  // A grid line the wall itself runs on doesn't say where along it
  const along = (p: Point) => projectOnWall(wall, p)?.along ?? 0;
  const free = !e.altKey && !snap.onPoint && Math.abs(along(snap.point) - along(raw)) < 1e-6;
  return splitOf(state, wall, snap.point, free ? computePixelSize(ctx.screenToSvg) : null);
}

/** `px`: round the distance for this zoom; null keeps the point. */
function splitOf(state: ToolStateSnapshot, wall: LineElement, at: Point, px: number | null) {
  const len = wallLength(wall);
  let p = at;
  if (!wall.arc) {
    const s = Math.max(0, Math.min(len, projectOnWall(wall, at)?.along ?? 0));
    const unit = getProjectUnits(state);
    const typed = state.drawingState?.typed ? parseTypedLength(state.drawingState.typed.length, unit, true) : null;
    const near = Math.min(s, len - s);
    const step = px ? drawStep(px, unit) : 0;
    const want = typed ?? (step ? Math.round(near / step) * step : near);
    const along = (s <= len / 2 ? want : len - want) / len;
    p = { x: wall.start.x + (wall.end.x - wall.start.x) * along, y: wall.start.y + (wall.end.y - wall.start.y) * along };
  }
  return { wall, r: splitWall(state.document!.elements, wall.id, p, takenIds(state)) };
}

function applySplit(ctx: ToolContext, s: ReturnType<typeof splitOf> | null) {
  if (!s?.r) return;
  ctx.dispatch({ type: 'APPLY_PATCH', description: 'Split wall', patches: s.r.patch });
  resetPick(ctx);
}

/** The cut and the length left on either side of it. */
function showSplit(ctx: ToolContext, s: ReturnType<typeof splitOf> | null, cursor: Point | null) {
  const ds = ctx.getState().drawingState;
  const at = s?.r?.point;
  ctx.dispatch({
    type: 'SET_DRAWING_STATE',
    state: {
      points: [], cursor: at ?? cursor, typed: ds?.typed,
      dims: at && s && !s.wall.arc ? [{ a: s.wall.start, b: at }, { a: at, b: s.wall.end }] : undefined,
      host: s ? { id: s.wall.id, t: 0 } : undefined,
    },
  });
}

export const splitTool: ToolHandler = {
  cursor: 'crosshair',
  onPointerDown(ctx, e) {
    if (e.button !== 0) return;
    const p = svgAt(ctx, e);
    if (p && refuseGlobal(wallAt(ctx, ctx.getState(), p, false))) return;
    applySplit(ctx, splitAt(ctx, e));
  },
  onPointerMove(ctx, e) {
    const p = svgAt(ctx, e);
    if (!p) return;
    const state = ctx.getState();
    hover(ctx, state, wallAt(ctx, state, p, false));
    showSplit(ctx, splitAt(ctx, e), p);
  },
  /** A typed distance from the nearer end; Enter splits. */
  onKeyDown(ctx, e) {
    const state = ctx.getState();
    const ds = state.drawingState;
    const wall = ds?.host && state.document?.elements.get(ds.host.id);
    if (ds?.cursor && isJoinable(wall) && !wall.arc) {
      const r = typedKey(e, ds.typed, 'number');
      if (r.handled && e.key !== 'Tab') {
        e.preventDefault();
        const next = { ...state, drawingState: { ...ds, typed: r.typed } };
        const s = splitOf(next, wall, ds.cursor, computePixelSize(ctx.screenToSvg));
        if (r.commit && !s.r) {
          const unit = getProjectUnits(state);
          showNotice('notice.splitNoRoom', { min: formatLength(MIN_PIECE * metre(), unit), length: formatLength(wallLength(wall), unit) });
        } else if (r.commit) applySplit(ctx, s);
        else { ctx.dispatch({ type: 'SET_DRAWING_STATE', state: next.drawingState }); showSplit({ ...ctx, getState: () => next }, s, ds.cursor); }
        return true;
      }
    }
    return escKey(ctx, e);
  },
};
