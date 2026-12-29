import { REVEAL_EVENT, screenScale } from '../utils/fitView.ts';
import { placeName } from '../model/displayNames.ts';
import { useRef, useCallback, useEffect, useLayoutEffect, useState, useMemo, useImperativeHandle, forwardRef, type ReactNode } from 'react';
import StairRepetitions2D from './StairRepetitions2D.tsx';
import { useCoreEditorState, useSelectionState, useEditorDispatch } from '../state/EditorContext.tsx';
import type { ProcessedLayer, EditorAction } from '../state/editorTypes.ts';
import { LAYER_STYLES } from '../types.ts';
import { getToolHandler } from '../tools/registry.ts';
import { hoverStack, pickNear, picksAt, pressSelected, pressUnderlay, selectedNear, selectTool, underlayAt } from '../tools/selectTool.ts';
import { TouchGesture, type Pt } from '../tools/touchGesture.ts';
import { followFinger, keepPageStill } from '../tools/followFinger.ts';
import { GRAB_REACH_PX, TAP_REACH_PX, touchDrawing, touchEvent } from '../tools/touchDrawing.ts';
import { useTouchInput } from '../hooks/useTouchInput.ts';
import { useTranslation } from 'react-i18next';
import { finishPolygon, isDrawingPolygon } from '../tools/drawPolygonTool.ts';
import type { ToolContext, ToolStateSnapshot, TransformAction } from '../tools/types.ts';
import type { SnapResult } from '../utils/snap.ts';
import { useCanvasTransform, type PlanView } from '../hooks/useCanvasTransform.ts';
import { useWheel } from '../hooks/useWheel.ts';
import { useCanvasKeyboard } from '../hooks/useCanvasKeyboard.ts';
import SVGLayers from './SVGLayers.tsx';
import PlanLabels from './PlanLabels.tsx';
import SelectionOverlay, { HoverOutline } from './SelectionOverlay.tsx';
import WallFlipArrows from './WallFlipArrows.tsx';
import { portLabel } from '../mep/portLabel.ts';
import TempHideFrame from './TempHideFrame.tsx';
import MarqueeSelection from './MarqueeSelection.tsx';
import DrawingOverlay from './DrawingOverlay.tsx';
import ModifyOverlay from './ModifyOverlay.tsx';
import WallLengthArrow from './WallLengthArrow.tsx';
import { isPinned } from '../model/pins.ts';
import { previewRegion } from '../tools/drawRegionTool.ts';
import ResizeHandles from './ResizeHandles.tsx';
import SnapOverlay, { snapNameKey } from './SnapOverlay.tsx';
import PortDragOverlay from './PortDragOverlay.tsx';
import AnnotationOverlay from './AnnotationOverlay.tsx';
import Minimap from './Minimap.tsx';
import { pruneCache } from './ElementNode.tsx';
import { tableOfId, toSelectionId, toElementId } from '../model/ids.ts';
import CanvasContextMenu from './CanvasContextMenu.tsx';
import CanvasOverlay from './CanvasOverlay.tsx';
import { SVGGeometryProvider } from '../adapters/svg/context.tsx';
import { LayerHatchDefs } from '../elements/_layerHatch.tsx';
import { getProjectUnits, unitsPerMetreOf } from '../utils/units.ts';
import { applyPlanDetail } from './planDetail.ts';
import { drawnElements, getContentBounds } from '../state/selectors.ts';
import UnderlayLayer from '../underlay/UnderlayLayer.tsx';
import LevelUnderlay2D from './LevelUnderlay2D.tsx';
import UnderlayToolOverlay from '../underlay/UnderlayToolOverlay.tsx';
import { ClashMarkers2D } from '../mep/clashView.tsx';
import { WarningMarkers2D } from './WarningsPanel.tsx';
import { useUnderlayStore } from '../underlay/UnderlayContext.tsx';

import { computeBounds } from '../model/elements.ts';
import { elementOf, isGlobalId } from '../model/globalHosts.ts';
import SectionMarks2D, { sectionAt } from '../views/SectionMarks2D.tsx';
import { escapeTool } from '../tools/drawingControl.ts';
import { usePointerReplay } from '../hooks/usePointerReplay.ts';

// Safari-only event for trackpad pinch gestures
interface GestureEvent extends UIEvent {
  scale: number;
  clientX: number;
  clientY: number;
}

interface CanvasProps {
  layers: ProcessedLayer[];
  viewBox: { x: number; y: number; w: number; h: number } | null;
  activeFilter: string | null;
  activeDiscipline: string | null;
  overlayItems?: import('../hooks/useOverlayItems.ts').OverlayItem[];
  /** Keeps the view while the plan is away (3D). */
  viewMemory: React.RefObject<PlanView | null>;
}

type CanvasAction = EditorAction | TransformAction;

export interface CanvasHandle {
  zoomToFit: () => void;
  /** An elevation beside the plan opened, closed or changed its width: the middle of the free canvas went by `dx`. */
  room: (dx: number, animated: boolean) => void;
  /** Moves the plan by px, smoothly. */
  panBy: (dx: number, dy: number) => void;
  /** The plan is drawn at 1:n on screen. */
  getScale: () => number;
  setScale: (n: number) => void;
}

export default forwardRef<CanvasHandle, CanvasProps>(function Canvas({ layers, viewBox, activeFilter, activeDiscipline, overlayItems, viewMemory }, ref) {
  const state = useCoreEditorState();
  const globalDispatch = useEditorDispatch();
  const containerRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);

  // UI scale correction: SVG-units-per-pixel at scale=1.
  const { t: tr } = useTranslation();
  const uiScaleRef = useRef(1);
  const measureUiScale = useCallback(() => {
    if (!viewBox || !containerRef.current) return;
    const cw = containerRef.current.clientWidth;
    const ch = containerRef.current.clientHeight;
    if (cw > 0 && ch > 0) {
      const svgToPixel = Math.min(cw / viewBox.w, ch / viewBox.h);
      uiScaleRef.current = svgToPixel / 15;
    }
  }, [viewBox]);
  measureUiScale();
  // The container has a size only after the first render: draw again with it
  const [, setMounted] = useState(false);
  useLayoutEffect(() => { measureUiScale(); setMounted(true); }, [measureUiScale]);
  const uiScale = uiScaleRef.current;

  // ────── TRANSFORM (ref-based, pan bypasses React) ──────
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const contentBounds = useMemo(() => getContentBounds(state), [state.document, state.project, state.currentLevel]);
  const underlayStore = useUnderlayStore();
  const getUnderlayBounds = useCallback(() => {
    const b = underlayStore?.visibleBounds();
    return b ? { x: b.minX, y: -b.maxY, w: b.maxX - b.minX, h: b.maxY - b.minY } : null;
  }, [underlayStore]);
  const {
    transformRef, updateTransform,
    applyZoomBy, applyZoomToFit, applyZoomToScale, applyZoomToBBox, applyRoom, applyPanBy, reveal,
    subscribeTransform,
  } = useCanvasTransform({
    svgRef, containerRef, viewBox, currentLevel: state.currentLevel,
    contentBounds, getUnderlayBounds, userEdited: state.lastMutation !== null, projectEdited: state.history.undoStack.length + state.history.redoStack.length > 0,
    onSize: measureUiScale, memory: viewMemory, project: state.modelName,
  });
  const upm = unitsPerMetreOf(getProjectUnits(state));
  const applyScreenScale = useCallback(
    (n: number) => applyZoomToScale(screenScale(n) / (15 * uiScaleRef.current * upm)), [applyZoomToScale, upm]);

  useImperativeHandle(ref, () => ({
    zoomToFit: applyZoomToFit,
    room: applyRoom,
    panBy: applyPanBy,
    getScale: () => screenScale(transformRef.current.scale * uiScaleRef.current * 15 * upm),
    setScale: applyScreenScale,
  }), [applyZoomToFit, applyRoom, applyPanBy, applyScreenScale, transformRef, upm]);

  // ────── LOCAL SNAP STATE ──────
  const [activeSnap, setActiveSnap] = useState<SnapResult | null>(null);

  // ────── NOTE BEING EDITED ──────
  const [editNote, setEditNote] = useState<{ id: string; at: Pt } | null>(null);

  // ────── CONTEXT MENU STATE ──────
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number; targetId: string | null } | null>(null);

  // Clear snap guides when exiting draw mode
  useEffect(() => {
    if (!state.drawingState && !state.activeTool.startsWith('draw_')) {
      setActiveSnap(null);
    }
  }, [state.drawingState, state.activeTool]);

  // Prune SVG cache when elements change to prevent memory leaks
  const elements = state.document?.elements;
  useEffect(() => {
    if (elements) pruneCache(new Set(elements.keys()));
  }, [elements]);

  // ────── DISPATCH WRAPPER (intercepts transform actions) ──────
  const dispatch = useCallback((action: CanvasAction) => {
    switch (action.type) {
      case 'SET_TRANSFORM':
        updateTransform(action.transform);
        return;
      case 'ZOOM_BY':
        applyZoomBy(action.delta, action.centerX, action.centerY);
        return;
      case 'ZOOM_TO_FIT':
        applyZoomToFit();
        return;
      case 'ZOOM_TO_SCALE':
        applyScreenScale(action.scale);
        return;
      case 'ZOOM_TO_BBOX':
        applyZoomToBBox(action.minX, action.minY, action.maxX, action.maxY);
        return;
      default:
        globalDispatch(action);
    }
  }, [globalDispatch, updateTransform, applyZoomBy, applyZoomToFit, applyScreenScale, applyZoomToBBox]);

  // ────── REFS ──────
  const { activeTool, selectedIds } = state;
  const stateRef = useRef(state);
  stateRef.current = state;

  const lastGestureScale = useRef(1);
  const middlePanning = useRef(false);
  /** Where the button went down, until the pointer moves away from there. */
  const pressedAt = useRef<Pt | null>(null);
  const middleLastPos = useRef({ x: 0, y: 0 });

  const touchInput = useTouchInput();
  /** Where a finger is aiming a drawing tool (screen px), for the crosshair. */
  const [aim, setAim] = useState<Pt | null>(null);

  // ────── SVG HELPERS ──────
  const findElementId = useCallback((target: EventTarget | null): string | null => {
    let el = target as Element | null;
    while (el && el !== svgRef.current) {
      const id = el.getAttribute('data-id') || el.getAttribute('id');
      if (id) {
        // Global-prefixed IDs (from globalLayers) are already fully qualified
        if (id.startsWith('global:')) return id;
        // Regular element IDs (w-1, and named ones like grid gr-A): prefix with current level
        if (/^[a-z]+-[a-z0-9]+$/i.test(id)) {
          return state.currentLevel ? toSelectionId(state.currentLevel, id) : id;
        }
      }
      el = el.parentElement;
    }
    return null;
  }, [state.currentLevel]);

  const screenToSvg = useCallback((clientX: number, clientY: number): { x: number; y: number } | null => {
    const svg = svgRef.current;
    if (!svg || !Number.isFinite(clientX) || !Number.isFinite(clientY)) return null;
    const pt = svg.createSVGPoint();
    pt.x = clientX;
    pt.y = clientY;
    const ctm = svg.getScreenCTM();
    if (!ctm) return null;
    const svgPt = pt.matrixTransform(ctm.inverse());
    return { x: svgPt.x, y: -svgPt.y };
  }, []);

  // Underlay imports: a DXF at its own coordinates, others in the visible part of the plan.
  const contentBoundsRef = useRef(contentBounds);
  contentBoundsRef.current = contentBounds;
  useEffect(() => {
    if (!underlayStore) return;
    underlayStore.setViewport(() => {
      const rect = containerRef.current?.getBoundingClientRect();
      const a = rect && screenToSvg(rect.left, rect.top);
      const b = rect && screenToSvg(rect.right, rect.bottom);
      if (!a || !b) return null;
      return { minX: Math.min(a.x, b.x), minY: Math.min(a.y, b.y), maxX: Math.max(a.x, b.x), maxY: Math.max(a.y, b.y) };
    // At once: animating from a drawing kilometres wide stalls the browser
    }, () => applyZoomToFit(false), () => {
      const c = contentBoundsRef.current;
      return c && { minX: c.x, minY: -c.y - c.h, maxX: c.x + c.w, maxY: -c.y };
    });
    return () => underlayStore.setViewport(null);
  }, [underlayStore, screenToSvg, applyZoomToFit]);

  const toolCtx = useMemo<ToolContext>(() => ({
    dispatch,
    svgRef,
    containerRef,
    getState: (): ToolStateSnapshot => {
      const s = stateRef.current;
      return {
        transform: transformRef.current,
        selectedIds: s.selectedIds,
        hoveredId: s.hoveredId,
        drawingTarget: s.drawingTarget,
        drawingAttrs: s.drawingAttrs,
        drawingState: s.drawingState,
        document: s.document,
        project: s.project,
        grids: s.grids,
        disabledSnapTypes: s.disabledSnapTypes,
        currentLevel: s.currentLevel,
        activeDiscipline: s.activeDiscipline,
        showArchContext: s.showArchContext,
      };
    },
    screenToSvg,
    findElementId,
    setSnap: setActiveSnap,
  }), [dispatch, screenToSvg, findElementId, transformRef]);

  // ────── TOUCH ──────
  // What fingers do is decided in tools/touchGesture.ts; the tools are the mouse's own.
  /** Double click or double tap: the text of a note, or one dimension out of its chain. */
  const openPart = useCallback((sid: string): boolean => {
    const { activeTool: tool, document: doc, readonly } = stateRef.current;
    const el = tool === 'select' && !readonly ? doc?.elements.get(toElementId(sid)) : undefined;
    if (el?.tableName === 'dimension') { globalDispatch({ type: 'SELECT', ids: [sid], exact: true }); return true; }
    const m = svgRef.current?.getScreenCTM();
    if (el?.tableName !== 'text_note' || el.geometry !== 'point' || !m) return false;
    setEditNote({ id: el.id, at: { x: m.a * el.position.x + m.e, y: -m.d * el.position.y + m.f } });
    return true;
  }, [globalDispatch]);

  const nextTouch = useMemo(() => {
    const ctx: ToolContext = { ...toolCtx, pickPx: TAP_REACH_PX };
    const handler = () => getToolHandler(stateRef.current.activeTool);
    const eventAt = (p: Pt) => touchEvent(p, () => pickNear(ctx, p.x, p.y)?.node ?? document.elementFromPoint(p.x, p.y));
    const drawing = touchDrawing(ctx, handler, eventAt);
    const selecting = () => stateRef.current.readonly || handler() === selectTool || ['pan', 'zoom'].includes(stateRef.current.activeTool);
    /** The selected element the finger pressed on. */
    let grabbed: string | null = null;
    /** Else the underlay picked in its panel. */
    let underlay: ReturnType<typeof underlayAt> = null;
    return new TouchGesture({
      ...drawing,
      press(p) {
        grabbed = underlay = null;
        if (!selecting()) return handler().dragsBox ? 'drag' : 'point';
        if (!stateRef.current.readonly && handler() === selectTool) grabbed = selectedNear(ctx, p.x, p.y, GRAB_REACH_PX);
        if (!stateRef.current.readonly && handler() === selectTool && !grabbed) underlay = underlayAt(ctx, p.x, p.y);
        return grabbed || underlay ? 'drag' : 'pan';
      },
      aim(p) { setAim(p); drawing.aim(p); },
      place(p) { setAim(null); drawing.place(p); },
      cancelAim() { setAim(null); drawing.cancelAim(); },
      dragStart(p) {
        if (grabbed) pressSelected(ctx, eventAt(p), grabbed);
        else if (underlay) pressUnderlay(ctx, eventAt(p), underlay);
        else drawing.dragStart(p);
      },
      dragCancel() {
        if (grabbed || underlay) selectTool.onPointerCancel?.(ctx);
        else drawing.dragCancel();
      },
      tap(p) {
        if (!selecting()) { drawing.tapBox(p); return; }
        const mark = sectionAt(p.x, p.y);
        if (mark) {
          if (!stateRef.current.readonly) globalDispatch({ type: 'SELECT_SECTION', id: mark.id });
          if (mark.head) globalDispatch({ type: 'OPEN_VIEW', view: { kind: 'section', id: mark.id } });
          return;
        }
        const hit = pickNear(ctx, p.x, p.y);
        if (!hit && !underlayAt(ctx, p.x, p.y)) underlayStore?.letGo();
        globalDispatch(hit ? { type: 'SELECT', ids: [hit.pick.sid] } : { type: 'CLEAR_SELECTION' });
      },
      doubleTap(p) {
        const hit = selecting() ? pickNear(ctx, p.x, p.y) : null;
        if (hit) openPart(hit.pick.sid);
      },
      view(dx, dy, zoom, mid) {
        updateTransform(t => ({ ...t, x: t.x + dx, y: t.y + dy }));
        const rect = containerRef.current?.getBoundingClientRect();
        if (zoom !== 1 && rect) applyZoomBy(zoom, mid.x - rect.left, mid.y - rect.top);
      },
    });
  }, [toolCtx, globalDispatch, updateTransform, applyZoomBy, openPart, underlayStore]);
  // The one in use lives until its last finger lifts: moving an element re-renders the canvas
  const touchRef = useRef(nextTouch);

  // Drafting detail and pen widths follow the zoom (planDetail.ts)
  useEffect(() => {
    const apply = () => {
      if (svgRef.current) applyPlanDetail(svgRef.current, transformRef.current.scale * uiScaleRef.current * 15, upm);
    };
    apply();
    return subscribeTransform(apply);
  }, [subscribeTransform, transformRef, upm, viewBox]);

  const pxPerUnit = useCallback(() => transformRef.current.scale * uiScaleRef.current * 15, [transformRef]);

  // Zoom to fit from the ZF shortcut
  useEffect(() => {
    const onFit = () => applyZoomToFit();
    window.addEventListener('bimdown:zoom-fit', onFit);
    return () => window.removeEventListener('bimdown:zoom-fit', onFit);
  }, [applyZoomToFit]);

  // Zoom requests from outside the canvas (schedule rows)
  useEffect(() => {
    const onZoom = (e: Event) => {
      const b = (e as CustomEvent<{ minX: number; minY: number; maxX: number; maxY: number }>).detail;
      if (b) applyZoomToBBox(b.minX, b.minY, b.maxX, b.maxY);
    };
    // Rows of the layer list: only as far as needed to see it
    const onReveal = (e: Event) => {
      const b = (e as CustomEvent<{ minX: number; minY: number; maxX: number; maxY: number }>).detail;
      if (b) reveal(b.minX, b.minY, b.maxX, b.maxY);
    };
    window.addEventListener('bimdown:zoom-to', onZoom);
    window.addEventListener(REVEAL_EVENT, onReveal);
    return () => {
      window.removeEventListener('bimdown:zoom-to', onZoom);
      window.removeEventListener(REVEAL_EVENT, onReveal);
    };
  }, [applyZoomToBBox, reveal]);

  // ────── KEYBOARD SHORTCUTS ──────
  const onToolKeyDown = useCallback(
    (e: KeyboardEvent) => getToolHandler(stateRef.current.activeTool).onKeyDown?.(toolCtx, e) ?? false,
    [toolCtx],
  );
  const zoomToSelection = useCallback(() => {
    const { document: doc, project, selectedIds: ids } = stateRef.current;
    const b = computeBounds([...ids].flatMap(id => elementOf(id, doc, project) ?? []));
    if (b) applyZoomToBBox(b.x, -b.y - b.h, b.x + b.w, -b.y);
  }, [applyZoomToBBox]);
  const unitsPerPx = useCallback(() => 1 / (15 * transformRef.current.scale * uiScaleRef.current), [transformRef]);
  useCanvasKeyboard({
    globalDispatch, stateRef, applyZoomBy, applyZoomToFit, applyScreenScale, zoomToSelection, unitsPerPx, activeDiscipline, onToolKeyDown,
  });

  usePointerReplay(containerRef, stateRef, toolCtx, state.drawingAttrs, activeTool, pressedAt);

  // ────── WHEEL + GESTURE LISTENERS ──────
  const hasViewBox = !!viewBox;

  // After a tap the browser sends a mouse click to the same spot. While drawing that
  // spot may be something the tap has just opened (the underlay scale dialog).
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    // Asked when the finger lands: the point it places may end the tool
    let drawing = false;
    const onTouchStart = (e: TouchEvent) => {
      drawing = !['select', 'pan', 'zoom'].includes(stateRef.current.activeTool) && !(e.target as Element).closest('input, textarea, button');
    };
    const onTouchEnd = (e: TouchEvent) => { if (drawing && e.cancelable) e.preventDefault(); };
    el.addEventListener('touchstart', onTouchStart, { passive: true });
    el.addEventListener('touchend', onTouchEnd, { passive: false });
    const letGo = keepPageStill(el, () => touchRef.current.active);
    return () => {
      letGo();
      el.removeEventListener('touchstart', onTouchStart);
      el.removeEventListener('touchend', onTouchEnd);
    };
  }, [hasViewBox]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const onGestureStart = (e: Event) => {
      e.preventDefault();
      lastGestureScale.current = (e as GestureEvent).scale;
    };
    const onGestureEnd = (e: Event) => {
      e.preventDefault();
    };
    const onGestureChange = (e: Event) => {
      e.preventDefault();
      const ge = e as GestureEvent;
      const delta = ge.scale / lastGestureScale.current;
      lastGestureScale.current = ge.scale;
      // iOS sends these beside the fingers' own events, which already zoom (Mac trackpads send only these)
      if (touchRef.current.active) return;
      const rect = el.getBoundingClientRect();
      applyZoomBy(delta, ge.clientX - rect.left, ge.clientY - rect.top);
    };

    el.addEventListener('gesturestart', onGestureStart, { passive: false });
    el.addEventListener('gesturechange', onGestureChange, { passive: false });
    el.addEventListener('gestureend', onGestureEnd, { passive: false });
    return () => {
      el.removeEventListener('gesturestart', onGestureStart);
      el.removeEventListener('gesturechange', onGestureChange);
      el.removeEventListener('gestureend', onGestureEnd);
    };
  }, [applyZoomBy, hasViewBox]);

  useWheel(containerRef, (move, x, y) => {
    if ('zoom' in move) applyZoomBy(move.zoom, x, y);
    else updateTransform(prev => ({ ...prev, x: prev.x - move.dx, y: prev.y - move.dy }));
  }, hasViewBox);

  /** What a click there picks. */
  const pickAt = useCallback((e: React.MouseEvent) => {
    const id = picksAt(toolCtx, e.clientX, e.clientY)[0]?.sid ?? findElementId(e.target);
    return id && stateRef.current.document?.elements.get(toElementId(id))?.tableName === 'connector' ? null : id;
  }, [toolCtx, findElementId]);

  // ────── POINTER HANDLERS ──────
  const handlePointerDown = useCallback((e: React.PointerEvent) => {
    setContextMenu(null);

    if (e.pointerType === 'touch') {
      if (!touchRef.current.active) touchRef.current = nextTouch;
      touchRef.current.down(e.pointerId, { x: e.clientX, y: e.clientY }, e.timeStamp);
      followFinger(e.currentTarget, e.nativeEvent, touchRef.current);
      return;
    }

    if (e.button === 1) {
      middlePanning.current = true;
      middleLastPos.current = { x: e.clientX, y: e.clientY };
      (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
      return;
    }
    const handler = getToolHandler(stateRef.current.activeTool);
    pressedAt.current = { x: e.clientX, y: e.clientY };
    handler.onPointerDown?.(toolCtx, e);
  }, [toolCtx, nextTouch]);

  const handlePointerMove = useCallback((e: React.PointerEvent) => {
    if (e.pointerType === 'touch') return; // (followFinger)

    if (middlePanning.current) {
      const dx = e.clientX - middleLastPos.current.x;
      const dy = e.clientY - middleLastPos.current.y;
      middleLastPos.current = { x: e.clientX, y: e.clientY };
      updateTransform(prev => ({ ...prev, x: prev.x + dx, y: prev.y + dy }));
      return;
    }
    // The browser reports a move of its own when what lies under a still pointer changes:
    // a finished outline must not start the guides of the next one where it was closed
    const at = pressedAt.current;
    if (at && at.x === e.clientX && at.y === e.clientY) return;
    pressedAt.current = null;
    const handler = getToolHandler(stateRef.current.activeTool);
    handler.onPointerMove?.(toolCtx, e);
  }, [toolCtx, updateTransform]);

  const handlePointerUp = useCallback((e: React.PointerEvent) => {
    if (e.pointerType === 'touch') return;

    if (middlePanning.current) {
      middlePanning.current = false;
      return;
    }
    const handler = getToolHandler(stateRef.current.activeTool);
    handler.onPointerUp?.(toolCtx, e);
  }, [toolCtx]);

  // ────── GEOMETRY CONTEXT INPUTS ──────
  // Hooks must run unconditionally — compute these before any early return.
  const currentLevelData = state.project?.levels.find(l => l.id === state.currentLevel) ?? null;
  const allLevels = state.project?.levels ?? [];
  const allElements = useMemo(() => drawnElements(state.document?.elements, layers), [state.document, layers]);

  // ────── RENDER ──────
  const handler = getToolHandler(activeTool);
  const cursorClass = `cursor-${handler.cursor}`;
  const scale = transformRef.current.scale * uiScale;
  const snapName = snapNameKey(activeSnap);

  if (!viewBox) {
    return (
      <div className="canvas flex items-center justify-center">
        <CanvasEmpty loading={!state.project || !!state.currentLevel} />
      </div>
    );
  }

  const vb = `${viewBox.x} ${viewBox.y} ${viewBox.w} ${viewBox.h}`;
  const t = transformRef.current;

  return (
    <SVGGeometryProvider level={currentLevelData} allLevels={allLevels} allElements={allElements} mepSystems={state.project?.mepSystems} types={state.project?.types}>
    <div
      ref={containerRef}
      className={`canvas ${cursorClass}`}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      // (React says `window` for nothing; a pencil only when it went onto something: Safari says it left whenever what is under it changes)
      onPointerLeave={e => { if (e.pointerType === 'mouse' || (e.pointerType === 'pen' && e.nativeEvent.relatedTarget)) handlePointerUp(e); }}
      onContextMenu={(e) => {
        e.preventDefault();
        // A finger held still: aiming goes on; without a drawing tool the menu takes over
        if (touchRef.current.active) {
          if (getToolHandler(stateRef.current.activeTool) !== selectTool) return;
          touchRef.current.cancel();
        }
        if (stateRef.current.readonly) {
          // In readonly mode, only show view-related context menu
          const targetId = pickAt(e);
          if (targetId && !stateRef.current.selectedIds.has(targetId)) {
            globalDispatch({ type: 'SELECT', ids: [targetId] });
          }
          setContextMenu({ x: e.clientX, y: e.clientY, targetId });
          return;
        }
        if (stateRef.current.activeTool === 'match_type') {
          // Match type pick flow: right-click ends it (as Esc)
          globalDispatch({ type: 'SET_TOOL', tool: 'select' });
          globalDispatch({ type: 'SET_DRAWING_STATE', state: null });
          return;
        }
        if (stateRef.current.activeTool.startsWith('draw_')) {
          // Polygon tools: right-click closes the outline (3+ vertices).
          if (isDrawingPolygon(stateRef.current) && finishPolygon(stateRef.current, globalDispatch)) return;
          escapeTool(stateRef.current, globalDispatch);
          return;
        }
        const targetId = pickAt(e);
        if (targetId && !stateRef.current.selectedIds.has(targetId)) {
          globalDispatch({ type: 'SELECT', ids: [targetId] });
        }
        setContextMenu({ x: e.clientX, y: e.clientY, targetId });
      }}
      onDoubleClick={(e) => {
        if (state.readonly) return;
        const elementId = pickAt(e);
        if (elementId && openPart(elementId)) return;
        if (elementId && selectedIds.has(elementId)) {
          globalDispatch({ type: 'SET_EDIT_MODE', active: !state.editMode });
        }
      }}
    >
      <svg
        ref={svgRef}
        className="canvas-svg"
        viewBox={vb}
        style={{
          transform: `translate(${t.x}px, ${t.y}px) scale(${t.scale})`,
          transformOrigin: '0 0',
          overflow: 'visible',
          transition: 'none',
        }}
      >
        <LayerHatchDefs />
        {/* Reference drawings under everything (underlay/) */}
        <UnderlayLayer />
        {/* The level below, halftone (view option) */}
        <LevelUnderlay2D />

        {/* Heavy SVG content — React.memo, never re-renders during pan/zoom */}
        <SVGLayers layers={layers} activeFilter={activeFilter} activeDiscipline={activeDiscipline} />
        {/* Multi-storey stairs of lower levels repeating on this one */}
        <StairRepetitions2D />
        <PlanLabels layers={layers} activeFilter={activeFilter} activeDiscipline={activeDiscipline} pxPerUnit={pxPerUnit} subscribeTransform={subscribeTransform} />

        {/* Lightweight overlays — only re-render when scale or selection changes */}
        <HoverOutline svgRef={svgRef} scale={scale} />
        <SelectionOverlay document={state.document} project={state.project} selectedIds={selectedIds} scale={scale} />
        {/* The flip arrows sit where a finger grabs the wall; the selection bar has the same button */}
        {!state.readonly && activeTool === 'select' && !touchInput && <WallFlipArrows document={state.document} selectedIds={selectedIds} scale={scale} />}

        {!state.readonly && (activeTool === 'select' || activeTool === 'orbit') && (() => {
          const handles = [];
          // One element's handles; many would cover the drawing
          for (const sid of selectedIds.size === 1 ? selectedIds : []) {
            const el = elementOf(sid, state.document, state.project);
            // Pinned and multi-storey elements show no drag handles
            if (!el || isPinned(el) || isGlobalId(sid)) continue;
            handles.push(<ResizeHandles key={sid} element={el} svgRef={svgRef} scale={scale} onSnap={setActiveSnap} onView={subscribeTransform} />);
          }
          return handles;
        })()}

        <SectionMarks2D scale={scale} ctx={toolCtx} />
        <UnderlayToolOverlay scale={scale} />

        <ClashMarkers2D scale={scale} />
        <WarningMarkers2D scale={scale} />
        <WallLengthArrow scale={scale} />
        <SnapOverlay snap={activeSnap} scale={scale} drawing={!!state.drawingState?.points.length} />
        {aim && <TouchCrosshair at={activeSnap?.point ?? screenToSvg(aim.x, aim.y)} px={1 / (15 * scale)} />}

        <PortDragOverlay scale={scale} />

        <AnnotationOverlay scale={scale} editNote={editNote} onNoteEdited={() => setEditNote(null)} />

        {state.drawingState && (
          <DrawingOverlay drawingState={state.drawingState} activeTool={activeTool} scale={scale} drawingAttrs={state.drawingAttrs} tableName={state.drawingTarget?.tableName ?? null} elements={state.document?.elements ?? null} projectUnit={getProjectUnits(state)}
            snapName={snapName ? tr(snapName) : undefined}
            regionPreview={activeTool === 'draw_region' && state.drawingState?.points.length === 1 && state.drawingState.cursor
              ? previewRegion(toolCtx.getState(), state.drawingState.points[0], state.drawingState.cursor) : null} />
        )}
        {state.drawingState?.modify && <ModifyOverlay drawingState={state.drawingState} activeTool={activeTool} scale={scale} />}
      </svg>

      {state.marquee && <MarqueeSelection marquee={state.marquee} />}
      <TempHideFrame />

      {overlayItems && overlayItems.length > 0 && (
        <CanvasOverlay
          items={overlayItems}
          svgRef={svgRef}
          containerRef={containerRef}
          subscribeTransform={subscribeTransform}
        />
      )}

      {state.showMinimap && (
        <Minimap
          layers={layers}
          viewBox={viewBox}
          transformRef={transformRef}
          updateTransform={updateTransform}
          subscribeTransform={subscribeTransform}
          containerRef={containerRef}
        />
      )}

      {contextMenu && state.document && (
        <CanvasContextMenu
          menu={contextMenu}
          selectedIds={selectedIds}
          document={state.document}
          visibleLayers={state.visibleLayers}
          dispatch={globalDispatch}
          canvasDispatch={dispatch as (action: { type: string; [k: string]: unknown }) => void}
          onClose={() => setContextMenu(null)}
          readonly={state.readonly}
        />
      )}

      <HoverTooltip />
    </div>
    </SVGGeometryProvider>
  );
});

/** The point a finger is aiming at (`px`: one screen pixel in plan units). */
function TouchCrosshair({ at, px }: { at: Pt | null; px: number }) {
  if (!at) return null;
  const arms = [[1, 0], [-1, 0], [0, 1], [0, -1]].map(([x, y]) => `M${at.x + x * 5 * px},${-at.y + y * 5 * px} l${x * 17 * px},${y * 17 * px}`).join(' ');
  return (
    <g data-testid="touch-crosshair" pointerEvents="none" fill="none" strokeLinecap="round">
      <path d={arms} stroke="#fff" strokeWidth={4 * px} />
      <circle cx={at.x} cy={-at.y} r={12 * px} stroke="#fff" strokeWidth={4 * px} />
      <path d={arms} stroke="#0891b2" strokeWidth={1.8 * px} />
      <circle cx={at.x} cy={-at.y} r={12 * px} stroke="#0891b2" strokeWidth={1.8 * px} />
    </g>
  );
}

/** Hover tooltip (pre-highlight): category and mark of what a click picks, and the Tab hint when more lies under it. */
function HoverTooltip() {
  const { hoveredId } = useSelectionState();
  const { t } = useTranslation();
  const { document: doc, project, readonly } = useCoreEditorState();
  if (!hoveredId) return null;
  const raw = toElementId(hoveredId);
  const el = elementOf(hoveredId, doc, project);
  const table = el?.tableName ?? tableOfId(raw);
  const kind = table ? t(`layer.${table}`, { defaultValue: getElementType(raw) }) : getElementType(raw);
  if (el?.tableName === 'connector') return <HoverNote>{portLabel(el, project)}{!readonly && <span className="text-2xs font-normal text-muted-foreground">· {t('hover.port')}</span>}</HoverNote>;
  const mark = [el?.attrs.number, placeName(el?.attrs.name ?? '')].filter(Boolean).join(' ');
  return (
    <HoverNote>
      <span className={mark ? 'text-2xs font-normal text-muted-foreground' : ''}>{kind}</span>
      {mark}
      {hoverStack.count > 1 && <span className="text-2xs font-normal text-muted-foreground">· {t('hover.tabNext')}</span>}
    </HoverNote>
  );
}

function HoverNote({ children }: { children: ReactNode }) {
  return (
    <div className="over-options pointer-events-none absolute bottom-24 compact:bottom-[var(--bars-bottom)] mid-free z-20 flex -translate-x-1/2 items-center gap-1.5 glass-panel rounded-xl border border-border px-2.5 py-1 text-2xs font-medium tabular-nums animate-in fade-in slide-in-from-bottom-1 duration-150"
      data-testid="hover-tooltip">{children}</div>
  );
}

function getElementType(id: string): string {
  const tableName = tableOfId(id);
  const style = tableName ? LAYER_STYLES[tableName] : undefined;
  return style?.displayName || id.replace(/-\d+[a-z0-9]*$/, '');
}

/** Nothing to draw: the model is still loading, or it has no floor. */
function CanvasEmpty({ loading }: { loading: boolean }) {
  const { t } = useTranslation();
  return (
    <div className="text-center text-muted-foreground" role="status" data-testid={loading ? 'model-loading' : 'no-floors'}>
      {loading && <div className="mx-auto mb-3 size-8 animate-spin rounded-full border-2 border-border border-t-[var(--color-accent)]" />}
      <p className="text-sm">{t(loading ? 'view.loadingModel' : 'view.noFloors')}</p>
    </div>
  );
}
