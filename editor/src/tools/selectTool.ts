import { flushSync } from 'react-dom';
import type { CanonicalElement, Point, PointElement } from '../model/elements.ts';
import type { ToolHandler, ToolContext } from './types.ts';
import { getActiveUnderlayStore } from '../underlay/UnderlayContext.tsx';
import type { UnderlayGrab } from '../underlay/store.ts';
import { computePixelSize } from '../utils/snap.ts';
import { snapFrom } from './drawSnap.ts';
import { rankPicks, wallChain, type PickCandidate, type RankedPick } from './pickPriority.ts';
import { toSelectionId, toElementId, toLevelId } from '../model/ids.ts';
import { isBackgroundDiscipline } from '../state/selectors.ts';
import { tryStartPortDrag, updatePortDrag, finishPortDrag, isPortDragActive } from './portDragTool.ts';
import { metre } from '../annotation/geometry.ts';
import { portRefTargetsHost } from '../utils/portRef.ts';
import { elementOf, isGlobalId, selectedHere, snapElements } from '../model/globalHosts.ts';
import { showNotice } from '../state/modifyUi.ts';
import { expandSelectionForCoMove } from '../model/mepRun.ts';
import { findWallJoins, type WallJoin } from '../geometry/wallJoins.ts';

/** Minimum drag distance (px) before a move starts */
const MOVE_THRESHOLD = 3;

interface Move {
  /** Selection when the drag began, and what of it can be copied (multi-storey elements can't). */
  selected: string[];
  copied: string[];
  /** Raw ids that move: the selection plus the collinear MEP runs it is part of (mepRun.ts). */
  ids: string[];
  /** What it snaps to (the model when the drag began), and what in it goes along: no snapping to those. */
  elements: ReadonlyMap<string, CanonicalElement>;
  along: Set<string>;
  /** The point of the grabbed element that snaps. */
  anchor: Point | null;
  /** Wall joins as they were, so walls met on the way aren't picked up. */
  wallJoins: WallJoin[];
  /** Alt is held: copies move, the originals stay. */
  copying: boolean;
  dx: number;
  dy: number;
}

const gesture = {
  isDragging: false,
  isMoving: false,
  isMarquee: false,
  /** True once a marquee gesture has dragged past the move threshold. Lets
   *  pointerup tell a real box-select from a bare click on empty space. */
  marqueeMoved: false,
  startScreen: { x: 0, y: 0 },
  startSvg: { x: 0, y: 0 },
  clickedId: null as string | null,
  /** Pressed inside a room / floor / roof with nothing else there: a click
   *  selects it, a drag box-selects instead of moving it. */
  softId: null as string | null,
  /** Pressed on this open port: a drag draws a run from it. */
  /** The selected element under the press, though not on top. */
  selectedId: null as string | null,
  port: null as string | null,
  /** Pressed on the underlay picked in its panel: a drag takes it along. */
  underlay: null as UnderlayGrab | null,
  /** What a drag started from, and where it is now. */
  move: null as Move | null,
  reset() {
    this.isDragging = false;
    this.isMoving = false;
    this.isMarquee = false;
    this.marqueeMoved = false;
    this.clickedId = null;
    this.softId = null;
    this.port = null;
    this.selectedId = null;
    this.underlay = null;
    this.move = null;
  },
};

/** Last pointer position over the canvas (Tab cycles what lies under it). */
const lastPointer = { x: NaN, y: NaN };
const tabCycle = { key: '', index: -1 };

/** Pixels around the pointer that count as on a floor / roof edge. */
const EDGE_PX = 6;
/** Pixels around a corner of an underlay that take hold of it. */
const GRIP_PX = 8;

/** An invisible hit shape (no fill, no stroke): a pick area, not drawing. */
function isPickArea(node: Element): boolean {
  const clear = (v: string | null) => v === 'none' || v === 'transparent';
  const fill = node.getAttribute('fill'), stroke = node.getAttribute('stroke');
  return clear(fill) && (stroke == null || clear(stroke));
}

/** Elements under the pointer (2D plan), most specific first (pickPriority.ts). */
export function picksAt(ctx: ToolContext, clientX: number, clientY: number): RankedPick[] {
  if (typeof document === 'undefined' || typeof document.elementsFromPoint !== 'function') return [];
  const p = ctx.screenToSvg(clientX, clientY);
  if (!p) return [];
  const state = ctx.getState();
  const byId = new Map<string, PickCandidate>();
  for (const node of document.elementsFromPoint(clientX, clientY)) {
    const sid = ctx.findElementId(node);
    if (!sid) continue;
    const el = elementOf(sid, state.document, state.project);
    if (!el || el.tableName === 'connector' || el.tableName === 'model_group') continue;
    const tag = node.tagName.toLowerCase();
    const onLabel = tag === 'text' || (el.tableName === 'space' && tag === 'circle');
    const pickArea = isPickArea(node);
    const had = byId.get(sid);
    if (had) { had.onLabel = had.onLabel || onLabel; had.pickAreaOnly = had.pickAreaOnly && pickArea; }
    else byId.set(sid, { sid, el, onLabel, pickAreaOnly: pickArea });
  }
  return rankPicks([...byId.values()], p, EDGE_PX * computePixelSize(ctx.screenToSvg));
}

/** Points around a finger tried for something to pick: rings a third, two thirds and the full reach away. */
function* around(x: number, y: number, reach: number): Generator<[number, number][]> {
  yield [[x, y]];
  for (const k of [1 / 3, 2 / 3, 1]) {
    yield Array.from({ length: 12 }, (_, i): [number, number] =>
      [x + Math.cos(i * Math.PI / 6) * reach * k, y + Math.sin(i * Math.PI / 6) * reach * k]);
  }
}

/**
 * What a finger at the point picks (2D plan): the nearest wall, door, … within
 * pickPx; the room or slab under it only when nothing else is in reach.
 * `node` is where it was found, for tools that pick by event target.
 */
export function pickNear(ctx: ToolContext, clientX: number, clientY: number): { pick: RankedPick; node: Element } | null {
  let fallback: { pick: RankedPick; node: Element } | null = null;
  for (const ring of around(clientX, clientY, ctx.pickPx ?? 0)) {
    let best: { pick: RankedPick; node: Element } | null = null;
    for (const [x, y] of ring) {
      const pick = picksAt(ctx, x, y)[0];
      if (!pick || (best && best.pick.rank <= pick.rank)) continue;
      const node = document.elementsFromPoint(x, y).find(n => ctx.findElementId(n) === pick.sid);
      if (node) best = { pick, node };
    }
    if (best && !best.pick.soft) return best;
    fallback ??= best;
  }
  return fallback;
}

/** The selected element a finger at the point can drag: any in reach, except from inside a room or slab. */
export function selectedNear(ctx: ToolContext, clientX: number, clientY: number, reach: number): string | null {
  const { selectedIds } = ctx.getState();
  if (selectedIds.size === 0) return null;
  for (const ring of around(clientX, clientY, reach)) {
    for (const [x, y] of ring) {
      const hit = picksAt(ctx, x, y).find(p => !p.soft && selectedIds.has(p.sid));
      if (hit) return hit.sid;
    }
  }
  return null;
}

/** A finger pressed on the selected element `sid`: the moves that follow drag the selection. */
export function pressSelected(ctx: ToolContext, e: { clientX: number; clientY: number }, sid: string): void {
  gesture.reset();
  gesture.isDragging = true;
  gesture.clickedId = sid;
  gesture.startScreen = { x: e.clientX, y: e.clientY };
  gesture.startSvg = ctx.screenToSvg(e.clientX, e.clientY) ?? { x: 0, y: 0 };
}

/** The underlay picked in its panel, if a press here takes hold of it. */
export function underlayAt(ctx: ToolContext, clientX: number, clientY: number): UnderlayGrab | null {
  const store = getActiveUnderlayStore();
  const p = store?.getSnapshot().loose ? ctx.screenToSvg(clientX, clientY) : null;
  return p ? store!.grabAt(p, (ctx.pickPx ?? GRIP_PX) * computePixelSize(ctx.screenToSvg)) : null;
}

/** Pressed on the underlay: the moves that follow drag it. */
export function pressUnderlay(ctx: ToolContext, e: { clientX: number; clientY: number }, grab: UnderlayGrab, soft: string | null = null): void {
  gesture.reset();
  gesture.isDragging = true;
  gesture.underlay = grab;
  gesture.softId = soft;
  gesture.startScreen = { x: e.clientX, y: e.clientY };
  gesture.startSvg = ctx.screenToSvg(e.clientX, e.clientY) ?? { x: 0, y: 0 };
}

/**
 * Tab / Shift+Tab: select, one at a time, what lies under the pointer, in
 * pick order (a door, its wall, the wall's chain, the room, the slab). Like
 * Revit, where hovering pre-selects the first, the first Tab goes to the
 * second: over a wall that is its chain of walls joined end to end.
 */
function cycleUnderPointer(ctx: ToolContext, back: boolean): boolean {
  if (!Number.isFinite(lastPointer.x)) return false;
  const state = ctx.getState();
  const picks = picksAt(ctx, lastPointer.x, lastPointer.y);
  if (picks.length === 0) return false;
  const entries: string[][] = [];
  let chained = false;
  for (const pk of picks) {
    entries.push([pk.sid]);
    if (!chained && !isGlobalId(pk.sid) && (pk.el.tableName === 'wall' || pk.el.tableName === 'curtain_wall' || pk.el.tableName === 'structure_wall')) {
      chained = true;
      const chain = wallChain(pk.el, state.document?.elements.values() ?? []);
      if (chain.length > 1) {
        const lv = toLevelId(pk.sid);
        entries.push(chain.map(w => (lv ? toSelectionId(lv, w.id) : w.id)));
      }
    }
  }
  const key = entries.map(e => e.join(',')).join('|');
  if (tabCycle.key !== key) {
    tabCycle.key = key;
    tabCycle.index = entries.length > 1 ? (back ? entries.length - 1 : 1) : 0;
  } else {
    tabCycle.index = (tabCycle.index + (back ? -1 : 1) + entries.length) % entries.length;
  }
  const pick = entries[tabCycle.index];
  lastHover = pick[0];
  ctx.dispatch({ type: 'SET_HOVER', id: pick[0] });
  ctx.dispatch({ type: 'SELECT', ids: pick, exact: true });
  return true;
}

/** The port on top under the pointer, when a drag from it draws a run (as a press there does). */
function openPortAt(ctx: ToolContext, x: number, y: number): string | null {
  const sid = ctx.findElementId(document.elementsFromPoint(x, y)[0]);
  const elements = ctx.getState().document?.elements;
  const port = sid ? elements?.get(toElementId(sid)) : undefined;
  return sid && port?.tableName === 'connector' && isPortOpen(port, elements) && !inMiddle(port, resolveConnectorHost(port, elements)) ? sid : null;
}

/** How many elements lie under the pointer (the hover tooltip's "Tab" hint). */
export const hoverStack = { count: 0 };
let hoverFrame = 0;
let lastHover: string | null = null;

function scheduleHover(ctx: ToolContext) {
  // 2D plan only (the 3D view picks by ray, not by the DOM under the pointer)
  if (hoverFrame || typeof requestAnimationFrame !== 'function' || ctx.screenToScenePoint) return;
  hoverFrame = requestAnimationFrame(() => {
    hoverFrame = 0;
    if (gesture.isDragging || !Number.isFinite(lastPointer.x)) return;
    const port = openPortAt(ctx, lastPointer.x, lastPointer.y);
    const picks = port ? [] : picksAt(ctx, lastPointer.x, lastPointer.y);
    hoverStack.count = picks.length;
    const id = port ?? picks[0]?.sid ?? null;
    // (the tool snapshot's hoveredId can lag: the canvas reads the hover-free core state)
    if (id !== lastHover) { lastHover = id; ctx.dispatch({ type: 'SET_HOVER', id }); }
  });
}

export const selectTool: ToolHandler = {
  cursor: 'default',

  onKeyDown(ctx: ToolContext, e: KeyboardEvent) {
    const store = getActiveUnderlayStore();
    if (e.key === 'Escape' && !gesture.isDragging && store?.getSnapshot().loose && ctx.getState().selectedIds.size === 0) { store.letGo(); return true; }
    // Esc (or an undo) in the middle of a drag: it never happened
    if (gesture.isDragging && (gesture.move || gesture.marqueeMoved || gesture.underlay) && (e.key === 'Escape' || ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z'))) {
      this.onPointerCancel?.(ctx);
      e.preventDefault();
      return true;
    }
    if (e.key !== 'Tab' || e.ctrlKey || e.metaKey || e.altKey) return false;
    if (!cycleUnderPointer(ctx, e.shiftKey)) return false;
    e.preventDefault();
    return true;
  },

  onPointerDown(ctx: ToolContext, e: React.PointerEvent) {
    if (e.button !== 0) return;

    const rect = ctx.containerRef.current?.getBoundingClientRect();
    if (!rect) return;

    gesture.reset();
    gesture.isDragging = true;
    gesture.startScreen = { x: e.clientX, y: e.clientY };
    gesture.clickedId = ctx.findElementId(e.target);
    // 2D plan: pick by priority among everything under the pointer (3D
    // picks the nearest hit; connectors keep their port-drag handling below).
    if (!ctx.resolveMarquee) {
      const direct = gesture.clickedId ? ctx.getState().document?.elements.get(toElementId(gesture.clickedId)) : undefined;
      if (direct?.tableName !== 'connector') {
        const picks = picksAt(ctx, e.clientX, e.clientY), top = picks[0];
        // Selected and under something else (picked with Tab): a drag moves what is selected
        const { selectedIds } = ctx.getState();
        gesture.selectedId = picks.find(p => !p.soft && selectedIds.has(p.sid))?.sid ?? null;
        if (top?.soft) { gesture.softId = top.sid; gesture.clickedId = null; }
        else if (top) gesture.clickedId = top.sid;
      }
    }

    const svgPt = ctx.screenToSvg(e.clientX, e.clientY);
    gesture.startSvg = svgPt || { x: 0, y: 0 };

    // The underlay: its corners before what lies there, the rest of it where there is nothing to pick
    const grab = ctx.resolveMarquee || e.shiftKey ? null : underlayAt(ctx, e.clientX, e.clientY);
    if (grab && (grab.corner || !gesture.clickedId)) {
      pressUnderlay(ctx, e, grab, gesture.softId);
      (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
      return;
    }

    // A port is not an element of its own: a click on it selects the device it
    // belongs to, and dragging an open one at the device's edge draws a run from
    // it (portDragTool). One in the middle of the device is the middle of the
    // device: that drag moves it.
    const { document: doc } = ctx.getState();
    const port = gesture.clickedId ? doc?.elements.get(toElementId(gesture.clickedId)) : undefined;
    if (gesture.clickedId && port?.tableName === 'connector') {
      const host = resolveConnectorHost(port, doc?.elements);
      const levelId = toLevelId(gesture.clickedId);
      gesture.clickedId = !host ? null : levelId ? toSelectionId(levelId, host.id) : host.id;
      if (isPortOpen(port, doc?.elements) && !inMiddle(port, host)) gesture.port = port.id;
    }

    if (gesture.clickedId) {
      // Selection is committed on pointer-up (a completed click), not on
      // press — see onPointerUp. Pressing only arms the gesture so a
      // subsequent drag can move the element (onPointerMove selects it when
      // the move actually starts).
    } else {
      // Clicking on empty space. Don't clear the selection yet — a bare click
      // clears on release (onPointerUp); a drag from here becomes a marquee.
      // Prepare for marquee
      gesture.isMarquee = true;
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;
      gesture.startScreen = { x: sx, y: sy };
      ctx.dispatch({ type: 'SET_MARQUEE', marquee: { x1: sx, y1: sy, x2: sx, y2: sy } });
    }

    (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
  },

  onPointerMove(ctx: ToolContext, e: React.PointerEvent) {
    // Port-drag gesture takes precedence — it captured the pointer on its
    // pointerdown branch, so we must keep feeding it move events even though
    // the select-tool's own gesture state is reset.
    if (isPortDragActive()) {
      updatePortDrag(ctx, e);
      return;
    }
    lastPointer.x = e.clientX;
    lastPointer.y = e.clientY;
    if (!gesture.isDragging) {
      // Hover pre-highlight (Revit): what a click would pick, once per frame
      scheduleHover(ctx);
      return;
    }

    if (gesture.underlay) {
      const p = ctx.screenToSvg(e.clientX, e.clientY);
      if (!gesture.isMoving && Math.hypot(e.clientX - gesture.startScreen.x, e.clientY - gesture.startScreen.y) <= MOVE_THRESHOLD) return;
      gesture.isMoving = true;
      if (p) getActiveUnderlayStore()?.dragTo(gesture.underlay, p, e.shiftKey);
      return;
    }

    if (gesture.isMarquee) {
      const rect = ctx.containerRef.current?.getBoundingClientRect();
      if (!rect) return;
      const curX = e.clientX - rect.left;
      const curY = e.clientY - rect.top;
      if (
        Math.abs(curX - gesture.startScreen.x) > MOVE_THRESHOLD ||
        Math.abs(curY - gesture.startScreen.y) > MOVE_THRESHOLD
      ) {
        gesture.marqueeMoved = true;
      }
      ctx.dispatch({
        type: 'SET_MARQUEE',
        marquee: {
          x1: gesture.startScreen.x,
          y1: gesture.startScreen.y,
          x2: curX,
          y2: curY,
        },
      });
      return;
    }

    // Element drag → move
    if (gesture.clickedId) {
      const dx = e.clientX - gesture.startScreen.x;
      const dy = e.clientY - gesture.startScreen.y;

      if (!gesture.isMoving && (Math.abs(dx) > MOVE_THRESHOLD || Math.abs(dy) > MOVE_THRESHOLD)) {
        gesture.isMoving = true;
        if (gesture.port && tryStartPortDrag(ctx, e, gesture.port)) {
          lastHover = null;
          ctx.dispatch({ type: 'SET_HOVER', id: null });
          gesture.reset();
          updatePortDrag(ctx, e);
          return;
        }
        // Not on the pressed node: it may be redrawn on the way
        if (!ctx.resolveMarquee) ctx.containerRef.current?.setPointerCapture?.(e.pointerId);
        // An element that isn't selected is taken along by the same press
        const clickedId = (!e.shiftKey && gesture.selectedId) || gesture.clickedId;
        // Grid lines run through everything and belong to every level: one is dragged
        // only once selected, else this is a box selection that began on it
        if (!ctx.resolveMarquee && !ctx.getState().selectedIds.has(clickedId) && ctx.getState().document?.elements.get(toElementId(clickedId))?.tableName === 'grid') {
          const rect = ctx.containerRef.current?.getBoundingClientRect();
          gesture.clickedId = null;
          gesture.isMoving = false;
          gesture.isMarquee = gesture.marqueeMoved = true;
          gesture.startScreen = { x: gesture.startScreen.x - (rect?.left ?? 0), y: gesture.startScreen.y - (rect?.top ?? 0) };
          this.onPointerMove?.(ctx, e);
          return;
        }
        if (!ctx.getState().selectedIds.has(clickedId)) {
          flushSync(() => ctx.dispatch({ type: 'SELECT', ids: [clickedId], additive: e.shiftKey }));
        }
        // A multi-storey element stays where it is, and says why
        if ([...ctx.getState().selectedIds].some(isGlobalId)) showNotice('notice.globalElement');
        gesture.move = isGlobalId(clickedId) ? null : startMove(ctx, clickedId);
      }
      if (gesture.move) showMove(ctx, e, gesture.move);
    }
  },

  onPointerUp(ctx: ToolContext, e: React.PointerEvent) {
    if (isPortDragActive()) {
      finishPortDrag(ctx);
      ctx.setSnap(null);
      return;
    }
    if (gesture.underlay) {
      if (gesture.isMoving) getActiveUnderlayStore()?.dragEnd(true);
      // A bare click is as if it were not there
      else ctx.dispatch(gesture.softId ? { type: 'SELECT', ids: [gesture.softId] } : { type: 'CLEAR_SELECTION' });
    } else if (gesture.isMarquee) {
      if (gesture.marqueeMoved) {
        // A real box-select: pick what's inside the rect.
        const state = ctx.getState();
        const container = ctx.containerRef.current;
        if (container && state.drawingState === null) {
          finishMarquee(ctx, e);
        }
      } else if (gesture.softId) {
        // A click inside a room / floor / roof with nothing else there selects it.
        ctx.dispatch({ type: 'SELECT', ids: [gesture.softId], additive: e.shiftKey });
      } else if (!e.shiftKey) {
        // Bare click on empty space → clear the selection on release.
        getActiveUnderlayStore()?.letGo();
        ctx.dispatch({ type: 'CLEAR_SELECTION' });
      }
      ctx.dispatch({ type: 'SET_MARQUEE', marquee: null });
    } else if (gesture.move) {
      endMove(ctx, gesture.move, true);
    } else if (gesture.clickedId && !gesture.isMoving) {
      // Completed click on an element (press + release, no drag) — this is
      // where selection commits.
      if (e.shiftKey) {
        ctx.dispatch({ type: 'SELECT', ids: [gesture.clickedId], additive: true });
      } else {
        ctx.dispatch({ type: 'SELECT', ids: [gesture.clickedId] });
      }
    }

    gesture.reset();
    ctx.setSnap(null);
  },

  onPointerCancel(ctx: ToolContext) {
    if (gesture.move) endMove(ctx, gesture.move, false);
    if (gesture.underlay) getActiveUnderlayStore()?.dragEnd(false);
    if (gesture.isMarquee) ctx.dispatch({ type: 'SET_MARQUEE', marquee: null });
    gesture.reset();
    ctx.setSnap(null);
  },
};

function startMove(ctx: ToolContext, grabbed: string): Move {
  const state = ctx.getState();
  const { document: doc, selectedIds } = state;
  const elements = doc?.elements ?? new Map<string, CanonicalElement>();
  const moving = expandSelectionForCoMove(elements, selectedHere(selectedIds, doc?.levelId));
  const wallJoins = findWallJoins(elements, moving);
  const along = new Set(moving);
  for (const el of elements.values()) if (el.hostId && along.has(el.hostId)) along.add(el.id);
  for (const j of wallJoins) along.add(j.otherId);
  for (const id of moving) { const host = elements.get(id)?.hostId; if (host) along.add(host); }
  return {
    selected: [...selectedIds], copied: [...selectedIds].filter(id => !isGlobalId(id)), ids: [...moving],
    elements: snapElements(state) ?? elements, along, wallJoins,
    anchor: anchorOf(elements.get(toElementId(grabbed))), copying: false, dx: 0, dy: 0,
  };
}

/** Show the selection (Alt: copies of it) where the pointer has taken it. Shift: straight along an axis. */
function showMove(ctx: ToolContext, e: React.PointerEvent, m: Move) {
  const p = ctx.screenToSvg(e.clientX, e.clientY);
  if (!p) return;
  let dx = p.x - gesture.startSvg.x, dy = p.y - gesture.startSvg.y;
  const axis = !e.shiftKey ? null : Math.abs(dx) >= Math.abs(dy) ? 'x' : 'y';
  if (axis === 'x') dy = 0;
  if (axis === 'y') dx = 0;
  if (m.anchor) {
    const state = ctx.getState();
    // It moves by round distances, unless it meets something (as Move does): what lay between round marks keeps its odd rest
    const snap = snapFrom({ x: m.anchor.x + dx, y: m.anchor.y + dy }, computePixelSize(ctx.screenToSvg, e.clientX, e.clientY), m.elements, state,
      { anchor: m.anchor, move: true, free: true, exclude: m.along });
    if (axis !== 'y') dx = snap.point.x - m.anchor.x;
    if (axis !== 'x') dy = snap.point.y - m.anchor.y;
    ctx.setSnap((axis === 'x' ? snap.snapX : axis === 'y' ? snap.snapY : snap.snapX || snap.snapY) ? snap : null);
  }
  // (3.9999999999999996 is 4)
  m.dx = dx = Math.round(dx * 1e9) / 1e9;
  m.dy = dy = Math.round(dy * 1e9) / 1e9;
  if (e.altKey) {
    m.copying = true;
    ctx.dispatch({ type: 'DUPLICATE_ELEMENTS', ids: m.copied, offset: { dx, dy }, preview: 'total' });
    return;
  }
  if (m.copying) ctx.dispatch({ type: 'SELECT', ids: m.selected, exact: true });
  m.copying = false;
  ctx.dispatch({ type: 'MOVE_ELEMENTS', ids: m.ids, dx, dy, preview: 'total', wallJoins: m.wallJoins });
}

function endMove(ctx: ToolContext, m: Move, keep: boolean) {
  if (keep && !m.copying) { ctx.dispatch({ type: 'COMMIT_PREVIEW', description: 'Move elements' }); return; }
  ctx.dispatch({ type: 'CANCEL_PREVIEW' });
  if (!m.copying) return;
  ctx.dispatch({ type: 'SELECT', ids: m.selected, exact: true });
  if (keep && (m.dx || m.dy)) ctx.dispatch({ type: 'DUPLICATE_ELEMENTS', ids: m.copied, offset: { dx: m.dx, dy: m.dy } });
}

/** Resolve a connector's host element (equipment / terminal / mep_node) by
 *  scanning the elements map. Accepts prefixed and unprefixed host_id values. */
function resolveConnectorHost(
  conn: CanonicalElement,
  elements: ReadonlyMap<string, CanonicalElement> | undefined,
): CanonicalElement | null {
  if (!elements) return null;
  if (conn.geometry !== 'point') return null;
  const p = conn as PointElement;
  const hostRaw = p.hostId || p.attrs.host_id || '';
  if (!hostRaw) return null;
  const direct = elements.get(hostRaw);
  if (direct) return direct;
  for (const el of elements.values()) {
    const colon = el.id.indexOf(':');
    if (colon >= 0 && el.id.substring(colon + 1) === hostRaw) return el;
  }
  return null;
}

/** Is the port within the inner half of its device? */
function inMiddle(port: CanonicalElement, host: CanonicalElement | null): boolean {
  if (port.geometry !== 'point' || host?.geometry !== 'point') return false;
  const r = Math.max(0.05 * metre(), Math.min(host.width, host.height) / 4);
  return Math.hypot(port.position.x - host.position.x, port.position.y - host.position.y) < r;
}

/** Is this connector free (no pipe references its host:port pair)? */
function isPortOpen(
  conn: CanonicalElement,
  elements: ReadonlyMap<string, CanonicalElement> | undefined,
): boolean {
  if (!elements || conn.geometry !== 'point') return true;
  const p = conn as PointElement;
  const portName = (p.attrs.name || '').trim();
  const host = resolveConnectorHost(conn, elements);
  if (!host) return true;
  const target = portName ? `${host.id}:${portName}` : host.id;
  const altHost = host.id.includes(':') ? host.id.substring(host.id.indexOf(':') + 1) : host.id;
  const altTarget = portName ? `${altHost}:${portName}` : altHost;
  for (const el of elements.values()) {
    if (el.tableName !== 'duct' && el.tableName !== 'pipe' &&
        el.tableName !== 'conduit' && el.tableName !== 'cable_tray') continue;
    if (el.attrs.from === target || el.attrs.to === target) return false;
    if (el.attrs.from === altTarget || el.attrs.to === altTarget) return false;
    if (!portName) {
      // Bare-host references; check both forms via portRefTargetsHost.
      if (portRefTargetsHost(el.attrs.from, host.id) || portRefTargetsHost(el.attrs.to, host.id)) return false;
    }
  }
  return true;
}

/** The point of an element that snaps while it is dragged. */
function anchorOf(el: CanonicalElement | undefined): Point | null {
  if (!el) return null;
  if (el.geometry === 'line' || el.geometry === 'spatial_line') return el.start;
  if (el.geometry === 'point') return el.position;
  return el.vertices[0] ?? null;
}

export interface ScreenRect { x: number; y: number; w: number; h: number }

/**
 * Marquee rule (Revit / AutoCAD): dragged left → right is a window — only
 * elements entirely inside are taken; right → left is crossing — anything
 * the box touches. `pts` are the element's extreme points, `rect` the box, both on screen or in the plan.
 */
export function marqueeHits(window: boolean, pts: readonly { x: number; y: number }[], rect: ScreenRect): boolean {
  if (pts.length === 0) return false;
  const xs = pts.map(p => p.x), ys = pts.map(p => p.y);
  const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  if (window) return x0 >= rect.x && x1 <= rect.x + rect.w && y0 >= rect.y && y1 <= rect.y + rect.h;
  return x0 < rect.x + rect.w && x1 > rect.x && y0 < rect.y + rect.h && y1 > rect.y;
}

/** Model-space extreme points of an element (outline, line ends, point footprint). */
function modelExtent(el: import('../model/elements.ts').CanonicalElement): { x: number; y: number }[] {
  if (el.geometry === 'polygon') return el.vertices;
  if (el.geometry === 'line' || el.geometry === 'spatial_line') return [el.start, el.end];
  const hw = (el.width || 0) / 2, hh = (el.height || el.width || 0) / 2;
  const a = (parseFloat(el.attrs.rotation ?? '') || 0) * Math.PI / 180, c = Math.cos(a), s = Math.sin(a);
  return [[-hw, -hh], [hw, -hh], [hw, hh], [-hw, hh]].map(([x, y]) => ({ x: el.position.x + x * c - y * s, y: el.position.y + x * s + y * c }));
}

function finishMarquee(ctx: ToolContext, _e: React.PointerEvent) {
  const container = ctx.containerRef.current;
  if (!container) return;

  const containerRect = container.getBoundingClientRect();
  const marqueeRect = {
    x: Math.min(gesture.startScreen.x, _e.clientX - containerRect.left),
    y: Math.min(gesture.startScreen.y, _e.clientY - containerRect.top),
    w: Math.abs((_e.clientX - containerRect.left) - gesture.startScreen.x),
    h: Math.abs((_e.clientY - containerRect.top) - gesture.startScreen.y),
  };

  if (marqueeRect.w < 5 && marqueeRect.h < 5) return;

  // 3D mode: use resolveMarquee callback
  if (ctx.resolveMarquee) {
    const ids = ctx.resolveMarquee(marqueeRect, containerRect);
    if (ids.length > 0) {
      ctx.dispatch({ type: 'SELECT', ids });
    }
    return;
  }

  // 2D mode: use SVG DOM. Like Revit, dragging left → right selects what
  // lies wholly inside the box (window); right → left also what it crosses.
  const svg = ctx.svgRef.current;
  if (!svg) return;
  const crossing = _e.clientX - containerRect.left < gesture.startScreen.x;

  const state = ctx.getState();

  // Screen box per element id: the union of its outermost tagged nodes
  const boxes = new Map<string, { x0: number; y0: number; x1: number; y1: number }>();
  const elements = svg.querySelectorAll('[data-id]');
  for (const el of elements) {
    const rawId = el.getAttribute('data-id');
    if (!rawId || el.closest('.level-underlay')) continue;
    // A node inside a group tagged with the same id is already in its box
    if (el.parentElement?.closest('[data-id]')?.getAttribute('data-id') === rawId) continue;
    try {
      const bbox = (el as SVGGraphicsElement).getBBox();
      const ctm = (el as SVGGraphicsElement).getScreenCTM();
      if (!ctm) continue;
      const pt1 = svg.createSVGPoint();
      pt1.x = bbox.x;
      pt1.y = bbox.y;
      const a = pt1.matrixTransform(ctm);
      const pt2 = svg.createSVGPoint();
      pt2.x = bbox.x + bbox.width;
      pt2.y = bbox.y + bbox.height;
      const b = pt2.matrixTransform(ctm);
      const r = {
        x0: Math.min(a.x, b.x) - containerRect.left, y0: Math.min(a.y, b.y) - containerRect.top,
        x1: Math.max(a.x, b.x) - containerRect.left, y1: Math.max(a.y, b.y) - containerRect.top,
      };
      const had = boxes.get(rawId);
      boxes.set(rawId, had
        ? { x0: Math.min(had.x0, r.x0), y0: Math.min(had.y0, r.y0), x1: Math.max(had.x1, r.x1), y1: Math.max(had.y1, r.y1) }
        : r);
    } catch {
      // getBBox can throw for hidden elements
    }
  }

  const mx0 = marqueeRect.x, my0 = marqueeRect.y, mx1 = marqueeRect.x + marqueeRect.w, my1 = marqueeRect.y + marqueeRect.h;
  // The box in the plan: a node may be moved or turned by a transform of its own, the model is not
  const p0 = ctx.screenToSvg(mx0 + containerRect.left, my0 + containerRect.top), p1 = ctx.screenToSvg(mx1 + containerRect.left, my1 + containerRect.top);
  const planRect = p0 && p1 && { x: Math.min(p0.x, p1.x), y: Math.min(p0.y, p1.y), w: Math.abs(p1.x - p0.x), h: Math.abs(p1.y - p0.y) };
  const ids = new Set<string>();
  for (const [rawId, r] of boxes) {
    const canonical = elementOf(rawId, state.document, state.project);
    // Window mode tests the element's own geometry where known (its tag text may stick out of the box)
    // (a broken coordinate: by the drawn box)
    const extent = canonical ? modelExtent(canonical) : [];
    const finite = extent.every(p => Number.isFinite(p.x) && Number.isFinite(p.y));
    const hit = crossing
      ? r.x0 < mx1 && r.x1 > mx0 && r.y0 < my1 && r.y1 > my0
      : canonical && planRect && finite
        ? marqueeHits(true, extent, planRect)
        : r.x0 >= mx0 && r.x1 <= mx1 && r.y0 >= my0 && r.y1 <= my1;
    if (!hit) continue;
    if (canonical && isBackgroundDiscipline(canonical.discipline, state.activeDiscipline, canonical.tableName)) continue;
    // Connectors are pure derivatives of their host — not selectable.
    if (canonical?.tableName === 'connector') continue;
    ids.add(state.currentLevel && !isGlobalId(rawId) ? toSelectionId(state.currentLevel, rawId) : rawId);
  }

  if (ids.size > 0) {
    ctx.dispatch({ type: 'SELECT', ids: Array.from(ids) });
  }
}
