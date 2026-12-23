/**
 * Modify tools for any selection (Revit RO / MM / DM / AR / AL / OF) and
 * paste-at-cursor. Each operation is one APPLY_PATCH / MOVE_ELEMENTS (one
 * undo step); options (copy, count, distance…) come from modifyOptions.ts.
 *
 *   rotate — centre = selection centre (or click "Centre" and place it);
 *            click the start ray, then the end ray — or type an angle + Enter.
 *   mirror — pick a line (wall / grid / beam centreline) or draw an axis.
 *   array  — linear: click start and end of the step (or the whole span with
 *            "fit"), or type the distance; radial: click the centre.
 *   align  — pick a reference line (wall face / centreline, grid, column
 *            edge), then the element lines to bring onto it; Esc picks a new
 *            reference.
 *   offset — hover a wall / line: the copy (or the moved element) goes to the
 *            cursor's side at the typed distance.
 *   paste  — the clipboard follows the cursor; click to place.
 */
import i18next from 'i18next';
import { takenIds } from '../model/takenIds.ts';
import type { ToolHandler, ToolContext, ToolStateSnapshot } from './types.ts';
import type { EditorAction, ModifyState, Tool, TypedInput } from '../state/editorTypes.ts';
import type { CanonicalElement, LineElement, Point, SpatialLineElement } from '../model/elements.ts';
import { drawSnap } from './drawSnap.ts';
import { typedFrom } from './typedPoint.ts';
import { nearestPointOnSegment } from '../utils/snap.ts';
import { nearestPointOnArc } from '../geometry/arc.ts';
import { getProjectUnits, readNumber } from '../utils/units.ts';
import { toElementId, toSelectionId, idOnLevel } from '../model/ids.ts';
import { parseTypedLength, typedKey, resolveTypedPoint, isTypedZero, sayNotPlaced } from './typedInput.ts';
import { getModifyOptions, offsetDistanceOf, setModifyOptions, setOffsetDistance } from './modifyOptions.ts';
import { expandCopySet } from '../model/copySet.ts';
import { projectNumbers } from '../state/levelEdits.ts';
import { mirrorAcross, rotationAbout, transformElements, translation, type Xform } from '../model/transform.ts';
import {
  alignDelta, arrayPatch, canOffset, linearArrayTransforms, nearestAlignLine, offsetElement, offsetPatch, offsetSide,
  radialArrayTransforms, selectionCenter, transformedCopies, transformPatch, type AlignLine,
} from '../model/modifyOps.ts';
import { nextGroupName, GROUP_TABLE } from '../model/groups.ts';
import { withoutStacked } from '../model/stacked.ts';
import { pasteElements, pasteNeedsTypesSaved, type ClipboardPayload } from '../model/clipboard.ts';
import { elementOf, isGlobalId, withGlobalHosts } from '../model/globalHosts.ts';
import { isInsert, missedNotice, seatLoose, type Missed } from '../model/seatInsert.ts';
import { hostReach } from './drawHostedTool.ts';
import { clearNotice, showNotice } from '../state/modifyUi.ts';
import { refuseGlobal } from './wallModifyTools.ts';

type Dispatch = (a: EditorAction) => void;

/** Max elements drawn as ghosts while a tool previews its result. */
const PREVIEW_CAP = 400;

export const SELECTION_TOOLS: ReadonlySet<Tool> = new Set(['rotate', 'mirror', 'array']);

function selRaw(state: ToolStateSnapshot): string[] {
  const doc = state.document;
  if (!doc) return [];
  return [...state.selectedIds].map(id => idOnLevel(id, doc.levelId)).filter(id => doc.elements.has(id));
}

/** Enter a modify tool from the toolbar, a shortcut or the selection bar. */
export function enterModifyToolFor(
  dispatch: Dispatch,
  state: { selectedIds: Set<string>; document: ToolStateSnapshot['document'] },
  tool: Tool,
  opts?: { mirrorMode?: 'pick' | 'draw' },
): boolean {
  if (opts?.mirrorMode) setModifyOptions({ mirrorMode: opts.mirrorMode });
  const doc = state.document;
  const ids = doc ? [...state.selectedIds].map(id => idOnLevel(id, doc.levelId)).filter(id => doc.elements.has(id)) : [];
  if (SELECTION_TOOLS.has(tool) && ids.length === 0) {
    if (![...state.selectedIds].some(isGlobalId)) return false;
    showNotice('notice.globalElement');
    return true;
  }
  const modify: ModifyState = {};
  if (tool === 'rotate' && doc) modify.center = selectionCenter(doc.elements, expandCopySet(doc.elements, ids)) ?? undefined;
  dispatch({ type: 'SET_TOOL', tool });
  dispatch({ type: 'SET_DRAWING_TARGET', target: null });
  dispatch({ type: 'SET_DRAWING_STATE', state: { points: [], cursor: null, modify } });
  if (tool === 'align' || tool === 'offset') dispatch({ type: 'CLEAR_SELECTION' });
  return true;
}

function exitTool(ctx: ToolContext) {
  ctx.dispatch({ type: 'SET_TOOL', tool: 'select' });
  ctx.dispatch({ type: 'SET_DRAWING_STATE', state: null });
  ctx.dispatch({ type: 'SET_HOVER', id: null });
  ctx.setSnap(null);
}

function snapped(ctx: ToolContext, e: React.PointerEvent, anchor?: Point, exclude?: Set<string>, move = false): Point | null {
  const snap = drawSnap(ctx, e, { anchor, move, exclude: exclude ?? new Set(selRaw(ctx.getState())) });
  ctx.setSnap(snap);
  return snap && snap.point;
}

function setModify(ctx: ToolContext, patch: Partial<ModifyState>, cursor?: Point | null, extra?: Record<string, unknown>) {
  const ds = ctx.getState().drawingState;
  ctx.dispatch({
    type: 'SET_DRAWING_STATE',
    state: { points: ds?.points ?? [], ...ds, ...(extra ?? {}), cursor: cursor !== undefined ? cursor : ds?.cursor ?? null, modify: { ...ds?.modify, ...patch } },
  });
}

/** The level's elements and the multi-storey walls on it: what a door or window can go on. */
const hostsOf = (s: ToolStateSnapshot) => withGlobalHosts(s.project, s.currentLevel, s.document!.elements);

/** Ghosts of the selection under each transform. */
export function ghosts(state: ToolStateSnapshot, transforms: readonly Xform[]): CanonicalElement[] {
  const doc = state.document;
  if (!doc) return [];
  const set = [...expandCopySet(doc.elements, selRaw(state))].slice(0, PREVIEW_CAP);
  const hosts = hostsOf(state);
  const out: CanonicalElement[] = [];
  for (const T of transforms) {
    for (const el of transformedCopies(doc.elements, set, T, hosts).values()) {
      out.push(el);
      if (out.length >= PREVIEW_CAP) return out;
    }
  }
  return out;
}

/** Commit a patch, select the result (whole groups) and go back to Select. */
function commit(ctx: ToolContext, description: string, r: { patch: Map<string, CanonicalElement | null>; select: string[]; missed?: Missed[] }, stay = false) {
  const left = missedNotice(r.missed ?? [], r.patch.size);
  if (left) showNotice(left.key, left.values); else clearNotice();
  if (r.patch.size === 0) return;
  const s = ctx.getState();
  ctx.dispatch({ type: 'APPLY_PATCH', description, patches: r.patch });
  if (r.select.length) ctx.dispatch({ type: 'SELECT', ids: r.select.map(id => s.currentLevel ? toSelectionId(s.currentLevel, id) : id) });
  if (!stay) exitTool(ctx);
}

function escape(ctx: ToolContext, e: KeyboardEvent, back: () => boolean): boolean {
  if (e.key !== 'Escape') return false;
  if (!back()) exitTool(ctx);
  return true;
}

const deg = (v: Point) => Math.atan2(v.y, v.x) * 180 / Math.PI;

/** Whole degrees; multiples of 15° pull within 3°. Shift: multiples of 45° only. */
function snapAngle(a: number, shift: boolean): number {
  let x = ((a + 540) % 360) - 180;
  if (shift) return Math.round(x / 45) * 45;
  const m = Math.round(x / 15) * 15;
  if (Math.abs(x - m) <= 3) x = m;
  return Math.round(x);
}

// ─── Rotate ──────────────────────────────────────────────────────────────────

/** Room / door numbers in use when copies are renumbered (modify option), else undefined. */
const copyNumbers = (s: ToolStateSnapshot) => (getModifyOptions().renumberCopies ? projectNumbers(s) : undefined);

function rotateBy(ctx: ToolContext, angle: number) {
  const s = ctx.getState();
  const c = s.drawingState?.modify?.center;
  if (!s.document || !c || Math.abs(angle) < 1e-9) return;
  commit(ctx, 'Rotate', transformPatch(s.document.elements, selRaw(s), rotationAbout(c, angle), getModifyOptions().rotateCopy, takenIds(s), copyNumbers(s), hostsOf(s)));
}

export const rotateTool: ToolHandler = {
  cursor: 'crosshair',
  onPointerMove(ctx, e) {
    const s = ctx.getState();
    const m = s.drawingState?.modify;
    if (!m) return;
    // Shift holds the turn, not the ray
    const turning = m.ref && m.center && !m.pickCenter;
    const p = turning && e.shiftKey ? ctx.screenToSvg(e.clientX, e.clientY) : snapped(ctx, e, m.pickCenter ? undefined : m.center);
    if (!p) return;
    if (m.pickCenter || !m.center || !m.ref) { setModify(ctx, { preview: undefined }, p); return; }
    const angle = snapAngle(deg({ x: p.x - m.center.x, y: p.y - m.center.y }) - deg({ x: m.ref.x - m.center.x, y: m.ref.y - m.center.y }), e.shiftKey);
    setModify(ctx, { angle, preview: ghosts(s, [rotationAbout(m.center, angle)]) }, p);
  },
  onPointerDown(ctx, e) {
    if (e.button !== 0) return;
    const s = ctx.getState();
    const m = s.drawingState?.modify;
    if (!m) return;
    const p = snapped(ctx, e, m.pickCenter ? undefined : m.center);
    if (!p) return;
    if (m.pickCenter || !m.center) { setModify(ctx, { center: p, pickCenter: false, ref: undefined, preview: undefined }, p); return; }
    if (!m.ref) {
      if (Math.hypot(p.x - m.center.x, p.y - m.center.y) < 1e-6) return;
      setModify(ctx, { ref: p }, p);
      return;
    }
    rotateBy(ctx, m.angle ?? 0);
  },
  onKeyDown(ctx, e) {
    const s = ctx.getState();
    const ds = s.drawingState;
    if (!ds?.modify) return false;
    // A typed angle: digits (and '-' once started), Enter applies
    const r = typedKey(e, ds.typed, 'number');
    if (r.handled && e.key !== 'Tab') {
      e.preventDefault();
      const value = readNumber(r.typed?.length ?? '') ?? NaN;
      if (r.commit && Number.isFinite(value)) { rotateBy(ctx, value); return true; }
      const c = ds.modify.center;
      const preview = c && Number.isFinite(value) ? ghosts(s, [rotationAbout(c, value)]) : undefined;
      ctx.dispatch({ type: 'SET_DRAWING_STATE', state: { ...ds, typed: r.typed, modify: { ...ds.modify, preview, angle: Number.isFinite(value) ? value : ds.modify.angle } } });
      return true;
    }
    return escape(ctx, e, () => {
      if (ds.modify?.ref || ds.modify?.pickCenter) { setModify(ctx, { ref: undefined, pickCenter: false, preview: undefined }); return true; }
      return false;
    });
  },
};

/** "Place centre" in the options bar. */
export function pickRotateCenter(dispatch: Dispatch, ds: ToolStateSnapshot['drawingState']) {
  dispatch({ type: 'SET_DRAWING_STATE', state: { points: [], cursor: null, ...ds, modify: { ...ds?.modify, pickCenter: true, ref: undefined, preview: undefined } } });
}

// ─── Mirror ──────────────────────────────────────────────────────────────────

/** The centreline of the line element under the pointer (mirror axis pick). */
function lineUnder(ctx: ToolContext, e: { target: EventTarget | null }): { start: Point; end: Point } | null {
  const sid = ctx.findElementId(e.target);
  const s = ctx.getState();
  const el = sid ? elementOf(sid, s.document, s.project) : undefined;
  if (!el || (el.geometry !== 'line' && el.geometry !== 'spatial_line') || el.arc) return null;
  if (Math.hypot(el.end.x - el.start.x, el.end.y - el.start.y) < 1e-6) return null;
  return { start: el.start, end: el.end };
}

function mirrorOf(axis: { start: Point; end: Point }): Xform {
  return mirrorAcross(axis.start, { x: axis.end.x - axis.start.x, y: axis.end.y - axis.start.y });
}

function mirrorBy(ctx: ToolContext, axis: { start: Point; end: Point }) {
  const s = ctx.getState();
  if (!s.document) return;
  if (Math.hypot(axis.end.x - axis.start.x, axis.end.y - axis.start.y) < 1e-6) return;
  commit(ctx, 'Mirror', transformPatch(s.document.elements, selRaw(s), mirrorOf(axis), getModifyOptions().mirrorCopy, takenIds(s), copyNumbers(s), hostsOf(s)));
}

export const mirrorTool: ToolHandler = {
  cursor: 'crosshair',
  onPointerMove(ctx, e) {
    const s = ctx.getState();
    const m = s.drawingState?.modify;
    if (!m) return;
    if (getModifyOptions().mirrorMode === 'pick') {
      const axis = lineUnder(ctx, e);
      const p = ctx.screenToSvg(e.clientX, e.clientY);
      setModify(ctx, { hoverLine: axis ?? undefined, preview: axis ? ghosts(s, [mirrorOf(axis)]) : undefined }, p);
      return;
    }
    const p = snapped(ctx, e, m.ref);
    if (!p) return;
    const axis = m.ref ? { start: m.ref, end: p } : undefined;
    setModify(ctx, { axis, preview: axis && Math.hypot(p.x - m.ref!.x, p.y - m.ref!.y) > 1e-6 ? ghosts(s, [mirrorOf(axis)]) : undefined }, p);
  },
  onPointerDown(ctx, e) {
    if (e.button !== 0) return;
    const s = ctx.getState();
    const m = s.drawingState?.modify;
    if (!m) return;
    if (getModifyOptions().mirrorMode === 'pick') {
      const axis = lineUnder(ctx, e);
      if (axis) mirrorBy(ctx, axis);
      return;
    }
    const p = snapped(ctx, e, m.ref);
    if (!p) return;
    if (!m.ref) { setModify(ctx, { ref: p }, p); return; }
    mirrorBy(ctx, { start: m.ref, end: p });
  },
  onKeyDown(ctx, e) {
    return escape(ctx, e, () => {
      const m = ctx.getState().drawingState?.modify;
      if (m?.ref) { setModify(ctx, { ref: undefined, axis: undefined, preview: undefined }); return true; }
      return false;
    });
  },
};

// ─── Array ───────────────────────────────────────────────────────────────────

function arrayTransforms(m: ModifyState, p: Point): Xform[] {
  const o = getModifyOptions();
  if (o.arrayMode === 'radial') return radialArrayTransforms(p, o.arrayCount, o.arrayAngle);
  if (!m.ref) return [];
  const v = { x: p.x - m.ref.x, y: p.y - m.ref.y };
  if (Math.hypot(v.x, v.y) < 1e-6) return [];
  return linearArrayTransforms(v, o.arrayCount, o.arrayFit);
}

function arrayAt(ctx: ToolContext, p: Point) {
  const s = ctx.getState();
  const m = s.drawingState?.modify;
  if (!s.document || !m) return;
  const Ts = arrayTransforms(m, p);
  if (Ts.length === 0) return;
  const o = getModifyOptions();
  const group = o.arrayGroup ? { name: nextGroupName(s.document.elements.values(), i18next.t('group.array')) } : undefined;
  commit(ctx, 'Array', arrayPatch(s.document.elements, selRaw(s), Ts, takenIds(s), group, copyNumbers(s), hostsOf(s)));
}

export const arrayTool: ToolHandler = {
  cursor: 'crosshair',
  onPointerMove(ctx, e) {
    const s = ctx.getState();
    const m = s.drawingState?.modify;
    if (!m) return;
    const p = snapped(ctx, e, m.ref, undefined, true);
    if (!p) return;
    const Ts = arrayTransforms(m, typedFrom(m.ref, p, s.drawingState?.typed, getProjectUnits(s)));
    setModify(ctx, { preview: Ts.length ? ghosts(s, Ts) : undefined, axis: m.ref ? { start: m.ref, end: p } : undefined, center: getModifyOptions().arrayMode === 'radial' ? p : undefined }, p);
  },
  onPointerDown(ctx, e) {
    if (e.button !== 0) return;
    const s = ctx.getState();
    const m = s.drawingState?.modify;
    if (!m) return;
    const p = snapped(ctx, e, m.ref, undefined, true);
    if (!p) return;
    if (getModifyOptions().arrayMode === 'linear' && !m.ref) { setModify(ctx, { ref: p }, p); return; }
    arrayAt(ctx, typedFrom(m.ref, p, s.drawingState?.typed, getProjectUnits(s)));
  },
  onKeyDown(ctx, e) {
    const s = ctx.getState();
    const ds = s.drawingState;
    const m = ds?.modify;
    if (!ds || !m) return false;
    if (m.ref && getModifyOptions().arrayMode === 'linear') {
      const r = typedKey(e, ds.typed);
      if (r.handled) {
        e.preventDefault();
        const zero = !!r.commit && isTypedZero(r.typed!, getProjectUnits(s));
        if (zero) sayNotPlaced(r.typed!, getProjectUnits(s), { moving: true });
        const target = r.commit && r.typed && !zero ? resolveTypedPoint(m.ref, ds.cursor, r.typed, getProjectUnits(s)) : null;
        if (target) arrayAt(ctx, target);
        else {
          const Ts = arrayTransforms(m, typedFrom(m.ref, ds.cursor ?? m.ref, r.typed, getProjectUnits(s)));
          ctx.dispatch({ type: 'SET_DRAWING_STATE', state: { ...ds, typed: r.typed, modify: { ...m, preview: Ts.length ? ghosts(s, Ts) : undefined } } });
        }
        return true;
      }
    }
    return escape(ctx, e, () => {
      if (m.ref) { setModify(ctx, { ref: undefined, axis: undefined, preview: undefined }); return true; }
      return false;
    });
  },
};

// ─── Align ───────────────────────────────────────────────────────────────────

function lineSegment(l: AlignLine, el: CanonicalElement): { start: Point; end: Point } {
  // Long enough to read: the element's extent along the line, plus a margin
  const pts: Point[] = el.geometry === 'point' ? [el.position] : el.geometry === 'polygon' ? el.vertices : [el.start, el.end];
  let lo = Infinity, hi = -Infinity;
  for (const p of pts) {
    const t = (p.x - l.p.x) * l.d.x + (p.y - l.p.y) * l.d.y;
    lo = Math.min(lo, t); hi = Math.max(hi, t);
  }
  const ext = el.geometry === 'point' ? Math.max(el.width, el.height) : 0;
  lo -= 1 + ext; hi += 1 + ext;
  return { start: { x: l.p.x + l.d.x * lo, y: l.p.y + l.d.y * lo }, end: { x: l.p.x + l.d.x * hi, y: l.p.y + l.d.y * hi } };
}

/** What is under the pointer; a multi-storey element with its `global:` id. */
function elementUnder(ctx: ToolContext, e: { target: EventTarget | null }): CanonicalElement | null {
  const sid = ctx.findElementId(e.target);
  const s = ctx.getState();
  const el = sid ? elementOf(sid, s.document, s.project) : undefined;
  if (!el || el.tableName === GROUP_TABLE) return null;
  return isGlobalId(sid!) ? { ...el, id: sid! } : el;
}



/** Reference picked in the first step (kept in the drawing state). */
const alignRef: { line: AlignLine | null } = { line: null };

export const alignTool: ToolHandler = {
  cursor: 'crosshair',
  onPointerMove(ctx, e) {
    const p = ctx.screenToSvg(e.clientX, e.clientY);
    const el = elementUnder(ctx, e);
    if (!p) return;
    const ref = ctx.getState().drawingState?.pick ? alignRef.line : null;
    let line = el ? nearestAlignLine(el, p) : null;
    if (line && ref && (isGlobalId(el!.id) || !alignDelta(ref, line))) line = null;
    setModify(ctx, { hoverLine: line && el ? lineSegment(line, el) : undefined }, p);
    const over = el && !isGlobalId(el.id) ? el.id : null;
    if (over !== toElementId(ctx.getState().hoveredId ?? '')) ctx.dispatch({ type: 'SET_HOVER', id: over });
  },
  onPointerDown(ctx, e) {
    if (e.button !== 0) return;
    const p = ctx.screenToSvg(e.clientX, e.clientY);
    const el = elementUnder(ctx, e);
    const s = ctx.getState();
    if (!p || !el || !s.document) return;
    const line = nearestAlignLine(el, p);
    if (!line) return;
    if (!s.drawingState?.pick || !alignRef.line) {
      alignRef.line = line;
      const seg = lineSegment(line, el);
      setModify(ctx, { axis: seg, hoverLine: undefined }, p, { pick: { id: el.id, point: p, line: seg } });
      return;
    }
    if (refuseGlobal(el.id)) return;
    const d = alignDelta(alignRef.line, line);
    if (!d) return;
    // A group member moves its whole instance
    const gid = el.attrs.group_id;
    const ids = gid ? [...s.document.elements.values()].filter(x => x.id === gid || x.attrs.group_id === gid).map(x => x.id) : [el.id];
    ctx.dispatch({ type: 'MOVE_ELEMENTS', ids, dx: d.x, dy: d.y });
    // The line it had is not there any more
    setModify(ctx, { hoverLine: undefined }, p);
  },
  onKeyDown(ctx, e) {
    return escape(ctx, e, () => {
      const ds = ctx.getState().drawingState;
      if (ds?.pick) {
        alignRef.line = null;
        ctx.dispatch({ type: 'SET_DRAWING_STATE', state: { points: [], cursor: ds.cursor, modify: {} } });
        return true;
      }
      return false;
    });
  },
};

// ─── Offset ──────────────────────────────────────────────────────────────────

/** How close beside a line the pointer picks it (screen px): it is offset from beside it, not from on it. */
const OFFSET_REACH_PX = 10;
const AROUND = [0, 45, 90, 135, 180, 225, 270, 315].map(a => ({ x: Math.cos(a * Math.PI / 180), y: Math.sin(a * Math.PI / 180) }));

/** The wall or line nearest to the pointer: what is drawn (and can be picked) under it or just beside it. */
function offsetLineAt(ctx: ToolContext, e: React.PointerEvent, p: Point): LineElement | SpatialLineElement | null {
  const reach = Math.max(OFFSET_REACH_PX, ctx.pickPx ?? 0);
  const targets = [e.target, ...(typeof document === 'undefined' ? [] : [reach / 2, reach].flatMap(r =>
    AROUND.map(d => document.elementFromPoint(e.clientX + d.x * r, e.clientY + d.y * r))))];
  let best: LineElement | SpatialLineElement | null = null, bestD = Infinity;
  for (const target of targets) {
    const line = elementUnder(ctx, { target });
    if (!line || line === best || !canOffset(line)) continue;
    const q = line.arc ? nearestPointOnArc(p, line.start, line.end, line.arc).point : nearestPointOnSegment(p, line.start, line.end);
    const d = Math.hypot(q.x - p.x, q.y - p.y) - ('strokeWidth' in line ? line.strokeWidth / 2 : 0);
    if (d < bestD) { bestD = d; best = line; }
  }
  return best;
}

/** The distance typed so far, else the one in the options bar. */
function offsetBy(ctx: ToolContext, typed: TypedInput | undefined): number {
  const v = typed ? parseTypedLength(typed.length, getProjectUnits(ctx.getState())) : null;
  return v !== null && v > 0 ? v : offsetDistanceOf(getModifyOptions());
}

function showOffset(ctx: ToolContext, el: LineElement | SpatialLineElement | null, p: Point, typed: TypedInput | undefined) {
  const zero = !!typed && isTypedZero(typed, getProjectUnits(ctx.getState()));
  const shifted = el && !zero && offsetElement(el, offsetBy(ctx, typed), offsetSide(el, p));
  setModify(ctx, { preview: shifted ? [shifted] : undefined }, p, { typed, host: el ? { id: el.id, t: 0 } : undefined });
  if ((el?.id ?? null) !== toElementId(ctx.getState().hoveredId ?? '')) ctx.dispatch({ type: 'SET_HOVER', id: el?.id ?? null });
}

function applyOffset(ctx: ToolContext, el: LineElement | SpatialLineElement, p: Point, typed: TypedInput | undefined) {
  const s = ctx.getState();
  if (typed && isTypedZero(typed, getProjectUnits(s))) { sayNotPlaced(typed, getProjectUnits(s), { moving: true }); return; }
  const distance = offsetBy(ctx, typed);
  const r = s.document && offsetPatch(s.document.elements, el.id, distance, offsetSide(el, p), getModifyOptions().offsetCopy, takenIds(s));
  if (!r) return;
  // A typed distance stays for the next one
  setOffsetDistance(distance);
  if ('move' in r) ctx.dispatch({ type: 'MOVE_ELEMENTS', ids: [el.id], dx: r.move.x, dy: r.move.y });
  else ctx.dispatch({ type: 'APPLY_PATCH', description: 'Offset', patches: r.patch });
  setModify(ctx, { preview: undefined }, undefined, { typed: undefined, host: undefined });
}

export const offsetTool: ToolHandler = {
  cursor: 'crosshair',
  onPointerMove(ctx, e) {
    const p = ctx.screenToSvg(e.clientX, e.clientY);
    const el = p && offsetLineAt(ctx, e, p);
    if (p) showOffset(ctx, el && !isGlobalId(el.id) ? el : null, p, ctx.getState().drawingState?.typed);
  },
  onPointerDown(ctx, e) {
    if (e.button !== 0) return;
    const p = ctx.screenToSvg(e.clientX, e.clientY);
    const el = p && offsetLineAt(ctx, e, p);
    if (p && el && !refuseGlobal(el.id)) applyOffset(ctx, el, p, ctx.getState().drawingState?.typed);
  },
  /** A typed distance shows at once; Enter offsets the line pointed at, and without one keeps the distance. */
  onKeyDown(ctx, e) {
    const s = ctx.getState();
    const ds = s.drawingState;
    if (!ds) return false;
    const r = typedKey(e, ds.typed, 'number');
    if (r.handled && e.key !== 'Tab') {
      e.preventDefault();
      const line = ds.host && s.document?.elements.get(ds.host.id);
      const el = line && canOffset(line) && ds.cursor ? line : null;
      if (r.commit && el) applyOffset(ctx, el, ds.cursor!, r.typed);
      else if (r.commit && isTypedZero(r.typed!, getProjectUnits(s))) sayNotPlaced(r.typed!, getProjectUnits(s), { moving: true });
      else if (r.commit) {
        setOffsetDistance(offsetBy(ctx, r.typed));
        ctx.dispatch({ type: 'SET_DRAWING_STATE', state: { ...ds, typed: undefined } });
      } else if (el) showOffset(ctx, el, ds.cursor!, r.typed);
      else ctx.dispatch({ type: 'SET_DRAWING_STATE', state: { ...ds, typed: r.typed } });
      return true;
    }
    return escape(ctx, e, () => false);
  },
};

// ─── Paste at cursor ─────────────────────────────────────────────────────────

/** The payload being placed (set by the clipboard handler before entering the tool). */
const pasting: { payload: ClipboardPayload | null } = { payload: null };

export function startPaste(dispatch: Dispatch, payload: ClipboardPayload) {
  pasting.payload = payload;
  dispatch({ type: 'SET_TOOL', tool: 'paste' });
  dispatch({ type: 'SET_DRAWING_TARGET', target: null });
  dispatch({ type: 'SET_DRAWING_STATE', state: { points: [], cursor: null, modify: {} } });
}

function pastePreview(p: ClipboardPayload, at: Point, elements: ReadonlyMap<string, CanonicalElement>, reach: number): CanonicalElement[] {
  const T = translation(at.x - p.base.x, at.y - p.base.y);
  const map = new Map(p.elements.slice(0, PREVIEW_CAP).map(e => [e.id, e]));
  const free = [...transformElements(map, map.keys(), T).values()];
  // Not over a wall: the door or window still follows the cursor
  const seated = seatLoose(free.map(e => ({ ...e, id: `paste:${e.id}`, ...(e.hostId ? { hostId: `paste:${e.hostId}` } : {}) })), elements, reach, alone(p)).elements;
  return seated.length ? seated : free;
}

/** A door or window alone: it is put on a wall like a new one. */
const alone = (p: ClipboardPayload) => p.selected.length === 1 && isInsert(p.elements.find(el => el.id === p.selected[0]));

/** Where the copy goes: the snapped cursor; a door or window alone takes the wall under the bare cursor. */
function pastePoint(ctx: ToolContext, e: React.PointerEvent, p: ClipboardPayload): Point | null {
  if (alone(p)) return ctx.screenToSvg(e.clientX, e.clientY);
  return snapped(ctx, e, undefined, new Set());
}

export const pasteTool: ToolHandler = {
  cursor: 'copy',
  onPointerMove(ctx, e) {
    const p = pasting.payload;
    const at = p && pastePoint(ctx, e, p);
    const doc = ctx.getState().document;
    if (!p || !at || !doc) return;
    setModify(ctx, { preview: pastePreview(p, at, hostsOf(ctx.getState()), hostReach(ctx)) }, at);
  },
  onPointerDown(ctx, e) {
    if (e.button !== 0) return;
    const p = pasting.payload;
    const s = ctx.getState();
    const at = p && pastePoint(ctx, e, p);
    if (!p || !at || !s.document || !s.project) return;
    const { elements, selected } = pasteElements(p, s.currentLevel, s.project.levels, takenIds(s), { x: at.x - p.base.x, y: at.y - p.base.y }, s.project.types, copyNumbers(s), new Set(s.grids.map(g => g.number)));
    const fresh = withoutStacked(elements, s.document.elements.values());
    const seated = seatLoose(fresh.elements, hostsOf(s), hostReach(ctx), alone(p));
    if (seated.elements.length && pasteNeedsTypesSaved(p, s.project.types)) ctx.dispatch({ type: 'SET_TYPES', types: { ...s.project.types!, saved: true, fromDisk: false } });
    commit(ctx, 'Paste', { patch: new Map(seated.elements.map(el => [el.id, el])), select: selected.filter(id => !seated.dropped.has(id)).map(id => fresh.same.get(id) ?? id), missed: seated.missed });
    if (fresh.same.size > 0 && seated.missed.length === 0) showNotice('notice.alreadyThere');
    // Nothing placed: the copy stays on the cursor for another try
    if (seated.elements.length) pasting.payload = null;
  },
  onKeyDown(ctx, e) {
    return escape(ctx, e, () => { pasting.payload = null; return false; });
  },
};
