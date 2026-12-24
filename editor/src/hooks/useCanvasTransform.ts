import { useRef, useCallback, useLayoutEffect, useState } from 'react';
import type { ViewTransform } from '../state/editorTypes.ts';
import { viewReaders } from '../state/keptView.ts';
import { metre } from '../annotation/geometry.ts';
import { NO_INSETS, zoomAbout, boxInView, revealTransform, fitTransform, keepInPlace, measureOverlayInsets, usableInsets, sameBox, shouldAutoFit, unionBox, type Box } from '../utils/fitView.ts';

/** The plan's view while the plan is not on screen (3D). Without `project`: of whatever opens. */
export interface PlanView { project?: string; level: string | null; hadContent: boolean; viewBox: Box; size: { w: number; h: number }; transform: ViewTransform; userMoved: boolean }

export type TransformUpdater = ViewTransform | ((prev: ViewTransform) => ViewTransform);

interface UseCanvasTransformOptions {
  svgRef: React.RefObject<SVGSVGElement | null>;
  containerRef: React.RefObject<HTMLDivElement | null>;
  viewBox: Box | null;
  currentLevel: string;
  /** Current level's content extent (SVG units, grids excluded); null when the level is empty */
  contentBounds: Box | null;
  /** Extent of the visible underlays, read when fitting (they load after the level) */
  getUnderlayBounds?: () => Box | null;
  /** The user has edited this level (drawing the first wall must not refit the view) */
  userEdited: boolean;
  /** The user has edited something in the project (going back to its level keeps the view) */
  projectEdited: boolean;
  /** The canvas has another size: before the plan is placed in it and anything drawn to its scale. */
  onSize: () => void;
  /** Where the view is kept while the canvas is away, and whose it is. */
  memory: React.RefObject<PlanView | null>;
  project: string;
}

/**
 * Manages canvas transform (pan/zoom) via direct DOM manipulation.
 * Pan updates bypass React entirely — only scale changes trigger re-renders
 * for overlays that need scale-dependent stroke widths.
 */
export function useCanvasTransform({ svgRef, containerRef, viewBox, currentLevel, contentBounds, getUnderlayBounds, userEdited, projectEdited, onSize, memory, project }: UseCanvasTransformOptions) {
  const transformRef = useRef<ViewTransform>({ x: 0, y: 0, scale: 1 });
  // Set by any user pan/zoom; auto-fit leaves the view alone after that
  const userMovedRef = useRef(false);
  // Incremented only when scale changes — triggers re-render for overlays
  const [, setScaleTick] = useState(0);
  // Listeners for external subscribers (Minimap)
  const listenersRef = useRef(new Set<() => void>());

  // `--canvas-scale` is not set on the container: an inherited custom
  // property there restyles every SVG node on each zoom step. The hover
  // highlight (its only user) sets it on the hovered nodes, via subscribe.
  const syncDOM = useCallback(() => {
    const t = transformRef.current;
    if (svgRef.current) {
      svgRef.current.style.transform = `translate(${t.x}px, ${t.y}px) scale(${t.scale})`;
    }
    for (const cb of listenersRef.current) cb();
  }, [svgRef]);

  const setTransform = useCallback((updater: TransformUpdater, animated = false) => {
    const prev = transformRef.current;
    const next = typeof updater === 'function' ? updater(prev) : updater;
    transformRef.current = next;
    if (!animated && svgRef.current) {
      svgRef.current.style.transition = 'none';
    }
    syncDOM();
    if (prev.scale !== next.scale) {
      setScaleTick(v => v + 1);
    }
  }, [syncDOM, svgRef]);

  /** Update transform (user pan/zoom). Direct DOM update; only triggers React re-render when scale changes. */
  const updateTransform = useCallback((updater: TransformUpdater, animated = false) => {
    userMovedRef.current = true;
    setTransform(updater, animated);
  }, [setTransform]);

  /** Move to a view smoothly. */
  const glide = useCallback((next: ViewTransform) => {
    if (svgRef.current) svgRef.current.style.transition = 'transform 0.3s cubic-bezier(0.25, 0.1, 0.25, 1)';
    setTransform(next, true);
    setTimeout(() => { if (svgRef.current) svgRef.current.style.transition = 'none'; }, 300);
  }, [setTransform, svgRef]);

  /** Fit the level's content into the canvas area not covered by floating panels. */
  const fitView = useCallback((animated: boolean, box?: Box) => {
    const el = containerRef.current;
    if (!el || !viewBox) return;
    const bounds = box ?? unionBox(contentBounds, getUnderlayBounds?.() ?? null);
    const next = bounds
      ? fitTransform(bounds, viewBox, { w: el.clientWidth, h: el.clientHeight }, measureOverlayInsets(el))
      : { x: 0, y: 0, scale: 1 };
    if (animated) glide(next); else setTransform(next);
  }, [containerRef, viewBox, contentBounds, getUnderlayBounds, glide, setTransform]);

  /**
   * An elevation opened beside the plan, changed its width or closed. A plan as
   * it was fitted is fitted again; one the user has zoomed keeps its scale, and
   * its middle goes `dx` to the middle of the room there is now.
   */
  const applyRoom = useCallback((dx: number, animated: boolean) => {
    if (!userMovedRef.current) { fitView(animated); return; }
    const t = transformRef.current, next = { ...t, x: t.x + dx };
    if (animated) glide(next); else setTransform(next);
  }, [fitView, glide, setTransform]);

  /** Move the plan by px, smoothly. */
  const applyPanBy = useCallback((dx: number, dy: number) => {
    const t = transformRef.current;
    glide({ ...t, x: t.x + dx, y: t.y + dy });
  }, [glide]);

  /** Move (not zoom) until a part of the plan shows beside the panels; nothing when it does. */
  const reveal = useCallback((minX: number, minY: number, maxX: number, maxY: number) => {
    const el = containerRef.current;
    if (!el || !viewBox) return;
    const next = revealTransform({ x: minX, y: -maxY, w: maxX - minX, h: maxY - minY }, transformRef.current, viewBox,
      { w: el.clientWidth, h: el.clientHeight }, measureOverlayInsets(el));
    if (!next) return;
    userMovedRef.current = true;
    glide(next);
  }, [containerRef, viewBox, glide]);

  // ────── AUTO-FIT ──────
  // Fit on project open / floor switch, and once when an empty level first
  // gets content (unless the user moved or edited meanwhile). When the viewBox
  // follows new content otherwise, keep the drawing where it is on screen.
  const fitStateRef = useRef<{ level: string | null; hadContent: boolean }>({ level: null, hadContent: false });
  const prevViewBoxRef = useRef<Box | null>(null);
  const hasContent = contentBounds !== null;
  const projectRef = useRef(project);
  projectRef.current = project;
  useLayoutEffect(() => {
    const read = (): PlanView | null => {
      const el = containerRef.current;
      if (!el || !prevViewBoxRef.current || !el.clientWidth) return null;
      return {
        project: projectRef.current, ...fitStateRef.current, viewBox: prevViewBoxRef.current,
        size: { w: el.clientWidth, h: el.clientHeight }, transform: transformRef.current, userMoved: userMovedRef.current,
      };
    };
    viewReaders.plan = read;
    return () => {
      if (viewReaders.plan === read) viewReaders.plan = undefined;
      memory.current = read() ?? memory.current;
    };
  }, [containerRef, memory]);
  useLayoutEffect(() => {
    const el = containerRef.current;
    if (!el || !viewBox) return;
    // The first time there is a plan to show: go on from the view that was left
    const m = fitStateRef.current.level === null ? memory.current : null;
    if (m && (m.project === undefined || m.project === projectRef.current) && m.size.w === el.clientWidth && m.size.h === el.clientHeight) {
      fitStateRef.current = { level: m.level, hadContent: m.hadContent };
      prevViewBoxRef.current = m.viewBox;
      userMovedRef.current = m.userMoved;
      setTransform(m.transform);
    }
    const prevViewBox = prevViewBoxRef.current;
    prevViewBoxRef.current = viewBox;
    const size = { w: el.clientWidth, h: el.clientHeight };
    const fit = shouldAutoFit(fitStateRef.current, {
      level: currentLevel, hasContent, userMoved: userMovedRef.current, userEdited, projectEdited,
      inView: () => !contentBounds || !prevViewBox || boxInView(contentBounds, transformRef.current, prevViewBox, size),
    });
    fitStateRef.current = { level: currentLevel, hadContent: hasContent };
    if (fit) {
      userMovedRef.current = false;
      fitView(false);
    } else if (prevViewBox && !sameBox(prevViewBox, viewBox)) {
      setTransform(keepInPlace(transformRef.current, prevViewBox, viewBox, size));
    }
  }, [viewBox, currentLevel, hasContent, contentBounds, userEdited, projectEdited, containerRef, memory, fitView, setTransform]);

  // The canvas got another size (the schedule under it, the window): a plan as it
  // was fitted is fitted again, one the user has zoomed stays where it is.
  const fitRef = useRef(fitView), sizeRef = useRef(onSize);
  useLayoutEffect(() => { fitRef.current = fitView; sizeRef.current = onSize; });
  // There is no canvas until the project is loaded, and none again while there is nothing to show
  const [el, setEl] = useState<HTMLElement | null>(null);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- a ref tells nobody when it changes; the same element changes nothing
  useLayoutEffect(() => { setEl(containerRef.current); });
  useLayoutEffect(() => {
    if (!el || typeof ResizeObserver === 'undefined') return;
    let size = { w: el.clientWidth, h: el.clientHeight };
    const ro = new ResizeObserver(() => {
      const now = { w: el.clientWidth, h: el.clientHeight }, box = prevViewBoxRef.current;
      if ((now.w === size.w && now.h === size.h) || !now.w || !now.h) return;
      sizeRef.current();
      if (!userMovedRef.current) fitRef.current(false);
      else if (box && size.w && size.h) setTransform(t => keepInPlace(t, box, box, size, now));
      // The same zoom is another scale in a canvas of another size
      setScaleTick(v => v + 1);
      size = now;
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [el, setTransform]);

  // ────── ZOOM FUNCTIONS ──────

  /** Without a point (keys, a scale from the list): about the middle of the canvas between the panels. */
  const applyZoomBy = useCallback((delta: number, centerX?: number, centerY?: number) => {
    const el = containerRef.current;
    if (!el) return;
    const size = { w: el.clientWidth, h: el.clientHeight };
    const { left, right, top, bottom } = centerX === undefined ? usableInsets(measureOverlayInsets(el), size) : NO_INSETS;
    const x = centerX ?? (left + size.w - right) / 2, y = centerY ?? (top + size.h - bottom) / 2;
    updateTransform(prev => zoomAbout(prev, prev.scale * delta, x, y));
  }, [updateTransform, containerRef]);

  const applyZoomToFit = useCallback((animated = true) => fitView(animated), [fitView]);

  const applyZoomToScale = useCallback((scale: number) => applyZoomBy(scale / transformRef.current.scale), [applyZoomBy]);

  const applyZoomToBBox = useCallback((minX: number, minY: number, maxX: number, maxY: number) => {
    userMovedRef.current = true;
    // Room around it (at least a metre), so the neighbours show
    const m = Math.max((maxX - minX) * 0.15, (maxY - minY) * 0.15, metre());
    fitView(true, { x: minX - m, y: -maxY - m, w: maxX - minX + 2 * m, h: maxY - minY + 2 * m });
  }, [fitView]);

  /** Subscribe to transform changes (for Minimap etc.) */
  const subscribeTransform = useCallback((cb: () => void) => {
    listenersRef.current.add(cb);
    return () => { listenersRef.current.delete(cb); };
  }, []);

  return {
    transformRef,
    updateTransform,
    applyZoomBy,
    applyZoomToFit,
    applyZoomToScale,
    applyZoomToBBox,
    applyRoom,
    applyPanBy,
    reveal,
    subscribeTransform,
  };
}
