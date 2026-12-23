import { useRef, useCallback, useEffect, useLayoutEffect, useState, useMemo, useImperativeHandle, forwardRef } from 'react';
import StairRepetitions2D from './StairRepetitions2D.tsx';
import { useCoreEditorState, useSelectionState, useEditorDispatch } from '../state/EditorContext.tsx';
import type { ProcessedLayer, EditorAction } from '../state/editorTypes.ts';
import { LAYER_STYLES } from '../types.ts';
import { getToolHandler } from '../tools/registry.ts';
import { hoverStack, pickNear, pressSelected, selectedNear, selectTool } from '../tools/selectTool.ts';
import { TouchGesture, type Pt } from '../tools/touchGesture.ts';
import { GRAB_REACH_PX, TAP_REACH_PX, touchDrawing, touchEvent } from '../tools/touchDrawing.ts';
import { useTouchInput } from '../hooks/useTouchInput.ts';
import { useTranslation } from 'react-i18next';
import { finishPolygon, isDrawingPolygon } from '../tools/drawPolygonTool.ts';
import type { ToolContext, ToolStateSnapshot, TransformAction } from '../tools/types.ts';
import type { SnapResult } from '../utils/snap.ts';
import { useCanvasTransform, type PlanView } from '../hooks/useCanvasTransform.ts';
import { useCanvasKeyboard } from '../hooks/useCanvasKeyboard.ts';
import SVGLayers from './SVGLayers.tsx';
import SelectionOverlay from './SelectionOverlay.tsx';
import WallFlipArrows from './WallFlipArrows.tsx';
import TempHideFrame from './TempHideFrame.tsx';
import MarqueeSelection from './MarqueeSelection.tsx';
import DrawingOverlay from './DrawingOverlay.tsx';
import ModifyOverlay from './ModifyOverlay.tsx';
import WallLengthArrow from './WallLengthArrow.tsx';
import { isPinned } from '../model/pins.ts';
import { previewRegion } from '../tools/drawRegionTool.ts';
import ResizeHandles from './ResizeHandles.tsx';
import SnapOverlay from './SnapOverlay.tsx';
import PortDragOverlay from './PortDragOverlay.tsx';
import AnnotationOverlay from './AnnotationOverlay.tsx';
import Minimap from './Minimap.tsx';
import { pruneCache } from './ElementNode.tsx';
import { REVERSE_PREFIX_MAP, toSelectionId, toElementId } from '../model/ids.ts';
import CanvasContextMenu from './CanvasContextMenu.tsx';
import CanvasOverlay from './CanvasOverlay.tsx';
import { SVGGeometryProvider } from '../adapters/svg/context.tsx';
import { LayerHatchDefs } from '../elements/_layerHatch.tsx';
import { getProjectUnits, unitsPerMetreOf } from '../utils/units.ts';
import { applyPlanDetail } from './planDetail.ts';
import { getContentBounds } from '../state/selectors.ts';
import UnderlayLayer from '../underlay/UnderlayLayer.tsx';
import LevelUnderlay2D from './LevelUnderlay2D.tsx';
import UnderlayToolOverlay from '../underlay/UnderlayToolOverlay.tsx';
import { ClashMarkers2D } from '../mep/clashView.tsx';
import { WarningMarkers2D } from './WarningsPanel.tsx';
import { useUnderlayStore } from '../underlay/UnderlayContext.tsx';

import type { ProjectData } from '../types.ts';
import type { DocumentState } from '../model/document.ts';
import type { CanonicalElement } from '../model/elements.ts';
import { parseLayer } from '../model/parse.ts';
import SectionMarks2D from '../views/SectionMarks2D.tsx';
import { consumeRouteEnded, isRouteTool } from '../mep/routeTool.ts';

/** Look up an element by selection ID, checking document first, then globalLayers. */
function findCanonicalElement(
  sid: string,
  document: DocumentState | null,
  project: ProjectData | null,
): CanonicalElement | undefined {
  if (sid.startsWith('global:') && project) {
    const rawId = sid.slice('global:'.length);
    for (const gl of project.globalLayers) {
      const parsed = parseLayer(gl);
      const el = parsed.find(e => e.id === rawId);
      if (el) return el;
    }
    return undefined;
  }
  return document?.elements.get(toElementId(sid));
}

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

/** 100 % zoom, px per metre: the same picture whatever the model's extent, the level or the way back from 3D. */
const PX_PER_M_100 = 30;

type CanvasAction = EditorAction | TransformAction;

export interface CanvasHandle {
  zoomToFit: () => void;
  getScale: () => number;
}

export default forwardRef<CanvasHandle, CanvasProps>(function Canvas({ layers, viewBox, activeFilter, activeDiscipline, overlayItems, viewMemory }, ref) {
  const state = useCoreEditorState();
  const globalDispatch = useEditorDispatch();
  const containerRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);

  // UI scale correction: SVG-units-per-pixel at scale=1.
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
    applyZoomBy, applyZoomToFit, applyZoomToScale, applyZoomToBBox,
    subscribeTransform,
  } = useCanvasTransform({
    svgRef, containerRef, viewBox, currentLevel: state.currentLevel,
    contentBounds, getUnderlayBounds, userEdited: state.lastMutation !== null, projectEdited: state.history.undoStack.length + state.history.redoStack.length > 0,
    memory: viewMemory, project: state.modelName,
  });
  const upm = unitsPerMetreOf(getProjectUnits(state));
  const applyZoomToPercent = useCallback(
    (percent: number) => applyZoomToScale(percent / 100 * PX_PER_M_100 / (15 * uiScaleRef.current * upm)), [applyZoomToScale, upm]);

  const getCanvasScale = useCallback(() => transformRef.current.scale * uiScaleRef.current, [transformRef]);

  useImperativeHandle(ref, () => ({
    zoomToFit: applyZoomToFit,
    getScale: () => transformRef.current.scale * uiScaleRef.current * 15 * upm / PX_PER_M_100,
  }), [applyZoomToFit, transformRef, upm]);

  // ────── LOCAL SNAP STATE ──────
  const [activeSnap, setActiveSnap] = useState<SnapResult | null>(null);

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
      case 'ZOOM_TO_PERCENT':
        applyZoomToPercent(action.percent);
        return;
      case 'ZOOM_TO_BBOX':
        applyZoomToBBox(action.minX, action.minY, action.maxX, action.maxY);
        return;
      default:
        globalDispatch(action);
    }
  }, [globalDispatch, updateTransform, applyZoomBy, applyZoomToFit, applyZoomToPercent, applyZoomToBBox]);

  // ────── REFS ──────
  const { activeTool, selectedIds } = state;
  const stateRef = useRef(state);
  stateRef.current = state;

  const lastGestureScale = useRef(1);
  const middlePanning = useRef(false);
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
  const nextTouch = useMemo(() => {
    const ctx: ToolContext = { ...toolCtx, pickPx: TAP_REACH_PX };
    const handler = () => getToolHandler(stateRef.current.activeTool);
    const eventAt = (p: Pt) => touchEvent(p, () => pickNear(ctx, p.x, p.y)?.node ?? document.elementFromPoint(p.x, p.y));
    const drawing = touchDrawing(ctx, handler, eventAt);
    const selecting = () => stateRef.current.readonly || handler() === selectTool || ['pan', 'zoom'].includes(stateRef.current.activeTool);
    /** The selected element the finger pressed on. */
    let grabbed: string | null = null;
    return new TouchGesture({
      ...drawing,
      press(p) {
        grabbed = null;
        if (!selecting()) return handler().dragsBox ? 'drag' : 'point';
        if (!stateRef.current.readonly && handler() === selectTool) grabbed = selectedNear(ctx, p.x, p.y, GRAB_REACH_PX);
        return grabbed ? 'drag' : 'pan';
      },
      aim(p) { setAim(p); drawing.aim(p); },
      place(p) { setAim(null); drawing.place(p); },
      cancelAim() { setAim(null); drawing.cancelAim(); },
      dragStart(p) {
        if (grabbed) pressSelected(ctx, eventAt(p), grabbed);
        else drawing.dragStart(p);
      },
      dragCancel() {
        if (grabbed) selectTool.onPointerCancel?.(ctx);
        else drawing.dragCancel();
      },
      tap(p) {
        if (!selecting()) { drawing.tapBox(p); return; }
        const hit = pickNear(ctx, p.x, p.y);
        globalDispatch(hit ? { type: 'SELECT', ids: [hit.pick.sid] } : { type: 'CLEAR_SELECTION' });
      },
      view(dx, dy, zoom, mid) {
        updateTransform(t => ({ ...t, x: t.x + dx, y: t.y + dy }));
        const rect = containerRef.current?.getBoundingClientRect();
        if (zoom !== 1 && rect) applyZoomBy(zoom, mid.x - rect.left, mid.y - rect.top);
      },
    });
  }, [toolCtx, globalDispatch, updateTransform, applyZoomBy]);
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
    window.addEventListener('bimdown:zoom-to', onZoom);
    return () => window.removeEventListener('bimdown:zoom-to', onZoom);
  }, [applyZoomToBBox]);

  // ────── KEYBOARD SHORTCUTS ──────
  const onToolKeyDown = useCallback(
    (e: KeyboardEvent) => getToolHandler(stateRef.current.activeTool).onKeyDown?.(toolCtx, e) ?? false,
    [toolCtx],
  );
  useCanvasKeyboard({
    globalDispatch, stateRef, applyZoomBy, applyZoomToFit, applyZoomToPercent, activeDiscipline, onToolKeyDown,
  });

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
    return () => {
      el.removeEventListener('touchstart', onTouchStart);
      el.removeEventListener('touchend', onTouchEnd);
    };
  }, [hasViewBox]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      if (e.ctrlKey || e.metaKey) {
        const delta = Math.pow(2, -e.deltaY * 0.01);
        const rect = el.getBoundingClientRect();
        applyZoomBy(delta, e.clientX - rect.left, e.clientY - rect.top);
      } else if (e.deltaX === 0 && e.deltaMode === 0 && Math.abs(e.deltaY) >= 4) {
        const delta = e.deltaY > 0 ? 0.9 : 1.1;
        const rect = el.getBoundingClientRect();
        applyZoomBy(delta, e.clientX - rect.left, e.clientY - rect.top);
      } else {
        updateTransform(prev => ({
          ...prev,
          x: prev.x - e.deltaX,
          y: prev.y - e.deltaY,
        }));
      }
    };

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

    el.addEventListener('wheel', onWheel, { passive: false });
    el.addEventListener('gesturestart', onGestureStart, { passive: false });
    el.addEventListener('gesturechange', onGestureChange, { passive: false });
    el.addEventListener('gestureend', onGestureEnd, { passive: false });
    return () => {
      el.removeEventListener('wheel', onWheel);
      el.removeEventListener('gesturestart', onGestureStart);
      el.removeEventListener('gesturechange', onGestureChange);
      el.removeEventListener('gestureend', onGestureEnd);
    };
  }, [applyZoomBy, updateTransform, hasViewBox]);

  // ────── POINTER HANDLERS ──────
  const handlePointerDown = useCallback((e: React.PointerEvent) => {
    setContextMenu(null);

    if (e.pointerType === 'touch') {
      // On the container: what the finger pressed may be redrawn while it moves
      containerRef.current?.setPointerCapture(e.pointerId);
      if (!touchRef.current.active) touchRef.current = nextTouch;
      touchRef.current.down(e.pointerId, { x: e.clientX, y: e.clientY }, e.timeStamp);
      return;
    }

    if (e.button === 1) {
      middlePanning.current = true;
      middleLastPos.current = { x: e.clientX, y: e.clientY };
      (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
      return;
    }
    const handler = getToolHandler(stateRef.current.activeTool);
    handler.onPointerDown?.(toolCtx, e);
  }, [toolCtx, nextTouch]);

  const handlePointerMove = useCallback((e: React.PointerEvent) => {
    if (e.pointerType === 'touch') {
      touchRef.current.move(e.pointerId, { x: e.clientX, y: e.clientY });
      return;
    }

    if (middlePanning.current) {
      const dx = e.clientX - middleLastPos.current.x;
      const dy = e.clientY - middleLastPos.current.y;
      middleLastPos.current = { x: e.clientX, y: e.clientY };
      updateTransform(prev => ({ ...prev, x: prev.x + dx, y: prev.y + dy }));
      return;
    }
    const handler = getToolHandler(stateRef.current.activeTool);
    handler.onPointerMove?.(toolCtx, e);
  }, [toolCtx, updateTransform]);

  const handlePointerUp = useCallback((e: React.PointerEvent) => {
    if (e.pointerType === 'touch') {
      touchRef.current.up(e.pointerId, { x: e.clientX, y: e.clientY }, e.timeStamp);
      return;
    }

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
  // In edit mode, document holds the live element map. In view mode, layers
  // are the only source — build a map from the processed layers so the
  // geometry context can resolve neighbors / hosted children either way.
  const allElements = useMemo<Map<string, CanonicalElement> | null>(() => {
    if (state.document?.elements) return state.document.elements;
    const map = new Map<string, CanonicalElement>();
    for (const layer of layers) for (const el of layer.elements) map.set(el.id, el);
    return map.size > 0 ? map : null;
  }, [state.document, layers]);

  // ────── RENDER ──────
  const handler = getToolHandler(activeTool);
  const cursorClass = `cursor-${handler.cursor}`;
  const scale = transformRef.current.scale * uiScale;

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
      onPointerLeave={handlePointerUp}
      onPointerCancel={e => { if (e.pointerType === 'touch') touchRef.current.cancel(); }}
      onContextMenu={(e) => {
        e.preventDefault();
        // A finger held still: aiming goes on; without a drawing tool the menu takes over
        if (touchRef.current.active) {
          if (getToolHandler(stateRef.current.activeTool) !== selectTool) return;
          touchRef.current.cancel();
        }
        if (stateRef.current.readonly) {
          // In readonly mode, only show view-related context menu
          const targetId = findElementId(e.target);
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
          if (stateRef.current.drawingState?.points.length) {
            globalDispatch({ type: 'SET_DRAWING_STATE', state: { points: [], cursor: null } });
          } else if (consumeRouteEnded() && isRouteTool(stateRef.current)) {
            // MEP run that ended by itself: keep the tool armed.
          } else {
            globalDispatch({ type: 'SET_TOOL', tool: 'select' });
            globalDispatch({ type: 'SET_DRAWING_STATE', state: null });
            globalDispatch({ type: 'SET_DRAWING_TARGET', target: null });
          }
          return;
        }
        const targetId = findElementId(e.target);
        if (targetId && !stateRef.current.selectedIds.has(targetId)) {
          globalDispatch({ type: 'SELECT', ids: [targetId] });
        }
        setContextMenu({ x: e.clientX, y: e.clientY, targetId });
      }}
      onDoubleClick={(e) => {
        if (state.readonly) return;
        const elementId = findElementId(e.target);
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

        {/* Lightweight overlays — only re-render when scale or selection changes */}
        <SelectionOverlay document={state.document} project={state.project} selectedIds={selectedIds} scale={scale} />
        {/* The flip arrows sit where a finger grabs the wall; the selection bar has the same button */}
        {!state.readonly && activeTool === 'select' && !touchInput && <WallFlipArrows document={state.document} selectedIds={selectedIds} scale={scale} />}

        {!state.readonly && (activeTool === 'select' || activeTool === 'orbit') && (() => {
          const handles = [];
          for (const sid of selectedIds) {
            const el = findCanonicalElement(sid, state.document, state.project);
            // Pinned elements show no drag handles
            if (!el || isPinned(el)) continue;
            if (el.geometry === 'point' || selectedIds.size === 1) {
              handles.push(<ResizeHandles key={sid} element={el} svgRef={svgRef} scale={scale} onSnap={setActiveSnap} />);
            }
          }
          return handles;
        })()}

        <SectionMarks2D scale={scale} />
        <UnderlayToolOverlay scale={scale} />

        <ClashMarkers2D scale={scale} />
        <WarningMarkers2D scale={scale} />
        <WallLengthArrow scale={scale} />
        <SnapOverlay snap={activeSnap} scale={scale} />
        {aim && <TouchCrosshair at={activeSnap?.point ?? screenToSvg(aim.x, aim.y)} px={1 / (15 * scale)} />}

        <PortDragOverlay scale={scale} />

        <AnnotationOverlay scale={scale} />

        {state.drawingState && (
          <DrawingOverlay drawingState={state.drawingState} activeTool={activeTool} scale={scale} drawingAttrs={state.drawingAttrs} tableName={state.drawingTarget?.tableName ?? null} elements={state.document?.elements ?? null} projectUnit={getProjectUnits(state)}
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

      <HoverHighlight svgRef={svgRef} getCanvasScale={getCanvasScale} subscribeTransform={subscribeTransform} />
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

/** Applies CSS hover-highlight class via DOM manipulation — only re-renders on hoveredId change.
 *  The glow width reads `--canvas-scale`, kept on the highlighted nodes only. */
function HoverHighlight({ svgRef, getCanvasScale, subscribeTransform }: {
  svgRef: React.RefObject<SVGSVGElement | null>;
  getCanvasScale: () => number;
  subscribeTransform: (cb: () => void) => () => void;
}) {
  const { hoveredId } = useSelectionState();
  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    svg.querySelectorAll<SVGElement>('.hover-highlight').forEach(el => {
      el.classList.remove('hover-highlight', 'hover-highlight-wide');
      el.style.removeProperty('--canvas-scale');
    });
    if (!hoveredId) return;
    // hoveredId is a selection id ("lv-1:w-3"); plan nodes carry the raw id.
    const els = Array.from(svg.querySelectorAll<SVGElement>(`[data-id="${CSS.escape(toElementId(hoveredId))}"]`));
    // The glow is a blur filter over the element's whole extent: on a room or slab covering much
    // of the view it cost a large blur per frame, and every zoom step re-blurred it (DigitalHub /
    // office: 0.8 to 6.5 s per step with software raster). Elements over an eighth of the view
    // are outlined instead, and the glow pauses while the view zooms / pans.
    const applyScale = () => {
      const scale = String(getCanvasScale());
      const view = svg.parentElement?.getBoundingClientRect();
      const wide = !!view && els.some(el => {
        const r = el.getBoundingClientRect();
        return r.width * r.height > (view.width * view.height) / 8;
      });
      for (const el of els) {
        el.style.setProperty('--canvas-scale', scale);
        el.classList.toggle('hover-highlight-wide', wide);
      }
    };
    for (const el of els) el.classList.add('hover-highlight');
    applyScale();
    let rest: ReturnType<typeof setTimeout> | undefined;
    const unsubscribe = subscribeTransform(() => {
      svg.classList.add('view-moving');
      clearTimeout(rest);
      rest = setTimeout(() => { svg.classList.remove('view-moving'); applyScale(); }, 200);
    });
    return () => { unsubscribe(); clearTimeout(rest); svg.classList.remove('view-moving'); };
  }, [hoveredId, svgRef, getCanvasScale, subscribeTransform]);
  return null;
}

/** Hover tooltip (pre-highlight): category and mark of what a click picks, and the Tab hint when more lies under it. */
function HoverTooltip() {
  const { hoveredId } = useSelectionState();
  const { t } = useTranslation();
  const doc = useCoreEditorState().document;
  if (!hoveredId) return null;
  const raw = toElementId(hoveredId);
  const el = doc?.elements.get(raw);
  const table = el?.tableName ?? REVERSE_PREFIX_MAP[raw.replace(/-\d+$/, '')];
  const kind = table ? t(`layer.${table}`, { defaultValue: getElementType(raw) }) : getElementType(raw);
  const mark = [el?.attrs.number, el?.attrs.name].filter(Boolean).join(' ');
  return (
    <div className="pointer-events-none absolute bottom-24 left-1/2 z-20 flex -translate-x-1/2 items-center gap-1.5 glass-panel rounded border border-border px-2.5 py-1 text-[11px] font-medium tabular-nums animate-in fade-in slide-in-from-bottom-1 duration-150"
      data-testid="hover-tooltip">
      <span className={mark ? 'text-[10px] font-normal text-muted-foreground' : ''}>{kind}</span>
      {mark}
      {hoverStack.count > 1 && <span className="text-[10px] font-normal text-muted-foreground">· {t('hover.tabNext')}</span>}
    </div>
  );
}

function getElementType(id: string): string {
  const prefix = id.replace(/-\d+$/, '');
  const tableName = REVERSE_PREFIX_MAP[prefix];
  const style = tableName ? LAYER_STYLES[tableName] : undefined;
  return style?.displayName || prefix;
}

/** Nothing to draw: the model is still loading, or it has no floor. */
function CanvasEmpty({ loading }: { loading: boolean }) {
  const { t } = useTranslation();
  return (
    <div className="text-center text-muted-foreground" role="status" data-testid={loading ? 'model-loading' : 'no-floors'}>
      {loading && <div className="mx-auto mb-3 size-8 animate-spin rounded-full border-2 border-border border-t-[var(--color-accent)]" />}
      <p className="text-[13px]">{t(loading ? 'view.loadingModel' : 'view.noFloors')}</p>
    </div>
  );
}
