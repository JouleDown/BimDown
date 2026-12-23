/**
 * What the buttons shown to a finger do in place of the keyboard: step back
 * one point, finish, cancel, and type a length. Finishing and typing go
 * through the tools' own key handling, so there is one implementation of each.
 */
import { flushSync } from 'react-dom';
import type { DrawingState, EditorAction, EditorState } from '../state/editorTypes.ts';
import type { LineElement, Point, SpatialLineElement } from '../model/elements.ts';
import { annotationToolState } from './annotationTools.ts';
import { typesInto } from './typedInput.ts';
import { plain } from '../utils/units.ts';
import { isDrawingPolygon } from './drawPolygonTool.ts';
import { isWallDrawTable, wallDrawOptions } from './wallDrawTool.ts';
import { endRoute, getRouteSnapshot, isRouting, segmentWith, typedSegment } from '../mep/routeTool.ts';
import { getActiveUnderlayStore } from '../underlay/UnderlayContext.tsx';

type Dispatch = (a: EditorAction) => void;
type DrawState = Pick<EditorState, 'activeTool' | 'drawingState' | 'drawingTarget' | 'drawingAttrs' | 'history'>;

/** Press a key for the tool in use (rendered before returning, so keys can follow each other). */
export function pressKey(key: string): void {
  flushSync(() => { window.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })); });
}

// ─── Typed length ───────────────────────────────────────────────────────────

export interface TypedEntry {
  /** `offset`: @ΔX,ΔY; `segment`: a pipe or duct run, whose one text holds both values (@3,2 or 5<45). */
  kind: 'length' | 'rect' | 'angle' | 'offset' | 'segment';
  length: string;
  /** Second value: the angle, or a rectangle's height. Absent when the tool takes one value. */
  angle?: string;
  field: 'length' | 'angle';
  /** The length is the size of what is drawn (readTypedLength). */
  built?: boolean;
}

const entry = (kind: TypedEntry['kind'], typed: DrawingState['typed'], two = true): TypedEntry =>
  ({ kind: typed?.relative ? 'offset' : kind, length: typed?.length ?? '', angle: two ? typed?.angle ?? '' : undefined, field: typed?.field ?? 'length' });

/** The value the tool takes at this step (after its first point), or null. */
export function typedEntry(s: DrawState): TypedEntry | null {
  const ds = s.drawingState;
  if (s.activeTool === 'underlay') {
    const snap = getActiveUnderlayStore()?.getSnapshot();
    return snap?.mode?.kind === 'move' && snap.mode.base ? entry('length', snap.typed) : null;
  }
  if (!ds) return null;
  if (s.activeTool === 'rotate') return ds.modify?.center && !ds.modify.pickCenter ? entry('angle', ds.typed, false) : null;
  if (s.activeTool === 'array') return ds.modify?.ref ? entry('length', ds.typed) : null;
  if (ds.points.length === 0) return null;
  if (s.activeTool === 'relocate' || isDrawingPolygon(s)) return { ...entry('length', ds.typed), built: s.activeTool !== 'relocate' };
  if (s.activeTool === 'draw_grid' || s.activeTool === 'draw_section') return { ...entry('length', ds.typed), built: true };
  if (s.activeTool !== 'draw_line') return null;
  if (isRouting(s)) return { kind: 'segment', length: getRouteSnapshot().typed, field: 'length', built: true };
  if (!isWallDrawTable(s.drawingTarget?.tableName)) return { ...entry('length', ds.typed), built: true };
  if (ds.arcEnd) return null;
  const { mode } = wallDrawOptions(s.drawingAttrs);
  return mode === 'pick' ? null : { ...entry(mode === 'rect' ? 'rect' : 'length', ds.typed), built: true };
}

/** Something is typed: the next point is at that length, whatever the pointer says. */
export function hasTyped(ds: DrawingState | null): boolean {
  const t = ds?.typed ?? getActiveUnderlayStore()?.getSnapshot().typed;
  return !!(t && (t.length || t.angle || t.relative)) || !!getRouteSnapshot().typed;
}

/** The key goes on the value being typed at the cursor ("200m" + "m"): no shortcut may take it. */
export function typesAtCursor(key: string, ds: DrawingState | null): boolean {
  const t = ds?.typed ?? getActiveUnderlayStore()?.getSnapshot().typed;
  const run = typedSegment(getRouteSnapshot().typed);
  const cur = t ? t[t.field] : run[run.field];
  return !!cur && typesInto(cur, key);
}

/** What a field of the entry takes of a text: what the same keys would type at the cursor. */
export function cleanTyped(raw: string, field: TypedEntry['field'], kind: TypedEntry['kind'] = 'length'): string {
  const text = plain(raw).toLowerCase().replace(/毫米/g, 'mm').replace(/厘米/g, 'cm').replace(/米/g, 'm');
  if (kind === 'segment') return [...text].reduce((typed, ch) => segmentWith(typed, ch) ?? typed, '');
  const isLength = kind === 'rect' || kind === 'offset' || (kind === 'length' && field === 'length');
  if (!isLength) return text.replace(/[^\d.,-]/g, '');
  // A length can't start with a sign (its direction comes from the point), ΔX and ΔY can
  return [...text.replace(kind === 'offset' ? /^[^\d.-]+/ : /^[^\d.]+/, '')].reduce((typed, ch) => (typesInto(typed, ch) ? typed + ch : typed), '');
}

/**
 * What is typed or pasted into a field of the bar. @3,2 and 5<45 mean there
 * what they mean at the cursor. True when the second field is next.
 */
export function typeText(cur: TypedEntry, field: TypedEntry['field'], raw: string): boolean {
  const text = plain(raw);
  if (cur.kind === 'segment' || cur.kind === 'angle' || cur.kind === 'rect' && !text.startsWith('@') || field === 'angle') {
    typeValue(cur, field, cleanTyped(raw, field, cur.kind));
    return false;
  }
  const offset = cur.kind === 'offset' || text.startsWith('@') && !text.includes('<');
  const mark = offset ? ',' : '<';
  const at = text.indexOf(mark);
  if (offset && cur.kind !== 'offset') {
    typeValue(cur, 'length', '');
    if (cur.angle) typeValue({ ...cur, length: '' }, 'angle', '');
    pressKey('@');
  }
  const now: TypedEntry = offset && cur.kind !== 'offset' ? { kind: 'offset', length: '', angle: '', field: 'length' } : cur;
  const first = cleanTyped(at < 0 ? text : text.slice(0, at), 'length', now.kind);
  typeValue(now, 'length', first);
  if (at < 0) return false;
  const rest = cleanTyped(text.slice(at + 1), 'angle', now.kind);
  if (rest) typeValue({ ...now, length: first, field: 'length' }, 'angle', rest);
  else pressKey('Tab');
  return true;
}

/** Change a typed value to `next`, key by key. */
export function typeValue(cur: TypedEntry, field: TypedEntry['field'], next: string): void {
  const from = (field === 'length' ? cur.length : cur.angle) ?? '';
  if (from === next) return;
  if (cur.field !== field) pressKey('Tab');
  let same = 0;
  while (same < from.length && same < next.length && from[same] === next[same]) same++;
  for (let i = from.length; i > same; i--) pressKey('Backspace');
  for (const ch of next.slice(same)) pressKey(ch);
}

// ─── Finish, step back, cancel ──────────────────────────────────────────────

const isSketch = (s: DrawState) => s.drawingTarget?.tableName === 'stair' && s.drawingTarget.variantId === 'sketch';

/** Points on screen that are placed, not a preview (a door's preview uses `points` too). */
export function placedPoints(s: DrawState): number {
  if (s.activeTool === 'draw_hosted' || s.activeTool === 'relocate_hosted' || s.activeTool === 'relocate') return 0;
  return s.drawingState?.points.length ?? 0;
}

/** Something is drawn or picked that Cancel can drop. */
export function hasStarted(s: DrawState): boolean {
  const m = s.drawingState?.modify;
  if (s.activeTool === 'underlay') {
    const mode = getActiveUnderlayStore()?.getSnapshot().mode;
    return !!mode && (mode.kind === 'calibrate' ? mode.points.length > 0 : mode.kind === 'move' ? !!mode.base : !!mode.center);
  }
  return placedPoints(s) > 0 || !!m?.ref || !!m?.pickCenter || !!s.drawingState?.pick || !!s.drawingState?.stairSketch?.risers.length || !!s.drawingState?.stairSketch?.boundary.length;
}

/** The key that finishes the drawing as it stands, or null when it can't be finished yet. */
function finishKey(s: DrawState): 'Enter' | 'Escape' | null {
  const ds = s.drawingState;
  if (!ds) return null;
  if (isSketch(s)) return ds.stairSketch?.risers.length ? 'Enter' : null;
  if (isDrawingPolygon(s)) return ds.points.length >= 3 ? 'Enter' : null;
  if (s.activeTool !== 'draw_line' || ds.points.length === 0) return null;
  if (isRouting(s)) return 'Escape';
  return ds.chain?.ids.length || s.drawingTarget?.tableName === 'railing' ? 'Enter' : null;
}

export const canFinish = (s: DrawState): boolean => finishKey(s) !== null;

export function finishDrawing(s: DrawState): void {
  const key = finishKey(s);
  if (!key) return;
  dropTyped(s);
  pressKey(key);
}

/** Drop the drawing in progress; the tool stays. */
export function cancelDrawing(s: DrawState): void {
  dropTyped(s);
  pressKey('Escape');
}

/** Esc and Enter act on a typed value first. */
function dropTyped(s: DrawState): void {
  if (hasTyped(s.drawingState)) pressKey('Escape');
}

/**
 * Esc (and right-click) in any tool: the first drops what is being drawn or
 * picked, and with nothing in progress it goes back to Select. False in Select.
 */
export function escapeTool(s: DrawState, dispatch: Dispatch): boolean {
  if (s.activeTool === 'select' || s.activeTool === 'orbit') return false;
  if (!hasStarted(s)) { leaveTool(dispatch); return true; }
  if (s.activeTool === 'underlay') {
    const store = getActiveUnderlayStore();
    const mode = store?.getSnapshot().mode;
    if (mode) store!.startMode(mode.kind, mode.id);
    return true;
  }
  if (isRouting(s)) endRoute();
  const m = s.drawingState?.modify;
  dispatch({ type: 'SET_DRAWING_STATE', state: { points: [], cursor: null, ...(m ? { modify: { center: s.activeTool === 'rotate' ? m.center : undefined } } : {}) } });
  return true;
}

export function leaveTool(dispatch: Dispatch): void {
  dispatch({ type: 'SET_TOOL', tool: 'select' });
  dispatch({ type: 'SET_DRAWING_TARGET', target: null });
  dispatch({ type: 'SET_DRAWING_STATE', state: null });
  dispatch({ type: 'SET_HOVER', id: null });
}

/** The segment the last edit drew: the wall `id`, or a line ending at `at`. */
function lastSegment(s: DrawState, id: string | undefined, at: Point): LineElement | SpatialLineElement | null {
  const cmd = s.history.undoStack[s.history.undoStack.length - 1];
  for (const [key, el] of cmd?.after ?? []) {
    if (!el || cmd.before.get(key) || (el.geometry !== 'line' && el.geometry !== 'spatial_line')) continue;
    if (id ? key === id : Math.hypot(el.end.x - at.x, el.end.y - at.y) < 1e-6) return el;
  }
  return null;
}

/** Take back the last placed point (and the wall it made). False when there is none. */
export function stepBack(s: DrawState, dispatch: Dispatch): boolean {
  if (s.activeTool === 'underlay') {
    const store = getActiveUnderlayStore();
    const mode = store?.getSnapshot().mode;
    if (mode && hasStarted(s)) store!.startMode(mode.kind, mode.id);
    return true;
  }
  const ds = s.drawingState;
  if (!ds || s.activeTool === 'draw_text' || s.activeTool === 'draw_region') return false;
  const set = (patch: Partial<DrawingState>) =>
    dispatch({ type: 'SET_DRAWING_STATE', state: { ...ds, typed: undefined, ghost: undefined, preview: undefined, dims: undefined, note: undefined, ...patch } });

  // Rotate / mirror / array and the two-pick tools step back on Esc
  if (ds.modify?.ref || ds.modify?.pickCenter || (ds.pick && s.activeTool !== 'match_type')) {
    cancelDrawing(s);
    return true;
  }
  if (isSketch(s) && ds.points.length === 0 && ds.stairSketch?.risers.length) {
    pressKey('Backspace');
    return true;
  }
  if (placedPoints(s) === 0) return false;
  if (s.activeTool === 'draw_dimension') annotationToolState.picks.pop();

  if (ds.arcEnd) {
    set({ arcEnd: undefined, cursor: ds.points[0] });
    return true;
  }
  const last = ds.points[ds.points.length - 1];
  const chained = s.activeTool === 'draw_line' ? lastSegment(s, ds.chain?.ids[ds.chain.ids.length - 1], last) : null;
  if (ds.chain?.ids.length) {
    const path = ds.chain.path.slice(0, -1);
    const at = path[path.length - 1];
    if (chained) dispatch({ type: 'UNDO' });
    set({ points: [at], cursor: at, chain: { path, ids: ds.chain.ids.slice(0, -1), through: ds.chain.through.slice(0, -1) } });
    return true;
  }
  if (chained && (s.drawingTarget?.tableName === 'railing' || isRouting(s))) {
    dispatch({ type: 'UNDO' });
    // A railing goes on from the segment's start; a duct or pipe run ends (its next one starts on it)
    const at = s.drawingTarget?.tableName === 'railing' ? chained.start : null;
    set({ points: at ? [at] : [], cursor: at });
    return true;
  }
  const points = ds.points.slice(0, -1);
  set({ points, cursor: points[points.length - 1] ?? null });
  return true;
}
