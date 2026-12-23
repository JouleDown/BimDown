import { useEffect, useRef, useCallback } from 'react';
import { useThree } from '@react-three/fiber';
import { TOUCH } from 'three';

import type { OrbitControls as OrbitControlsImpl } from 'three-stdlib';
import { getToolHandler } from '../../tools/registry.ts';
import type { ToolContext } from '../../tools/types.ts';
import { useEditorDispatch, useEditorState } from '../../state/EditorContext.tsx';
import { useCanvasKeyboard } from '../../hooks/useCanvasKeyboard.ts';
import { toElementId, toLevelId } from '../../model/ids.ts';
import { showNotice } from '../../state/modifyUi.ts';
import type { CameraMoves } from './useCameraMoves.ts';
import { pickElement } from '../pick.ts';
import { TouchGesture, type Pt } from '../../tools/touchGesture.ts';
import { TAP_REACH_PX, touchDrawing, touchEvent } from '../../tools/touchDrawing.ts';

/** Tools that place points in the 3D view (the others leave the pointer to the camera). */
const placesPoints = (tool: string) => tool.startsWith('draw_') || tool === 'relocate' || tool === 'relocate_hosted' || tool === 'rotate';

/** Max pointer travel (px) for a press+release to still count as a "click"
 *  rather than a drag. */
const CLICK_THRESHOLD_PX = 4;

interface UseInteraction3DOptions {
  toolCtx: ToolContext;
  hitElementIdRef: React.RefObject<string | null>;
  controlsRef: React.RefObject<OrbitControlsImpl | null>;
  resizeDraggingRef: React.RefObject<boolean>;
  /** Height the pointer runs at while it drags an element (useToolContext3D). */
  dragHeightRef: React.RefObject<number | null>;
  moves: CameraMoves;
  /** A right click that didn't drag, or a long press. */
  onMenu: (at: { x: number; y: number; targetId: string | null }) => void;
}

/**
 * What the pointer does in the 3D view.
 *
 * Left:   a drawing tool places points; Select drags the element pressed on
 *         when it is selected; anything else turns the view (Orbit always
 *         does), and a click picks.
 * Middle, right, Space or the Pan tool: move the view. Right click: the menu.
 * Wheel, trackpad: useCameraMoves.
 */
export function useInteraction3D({ toolCtx, hitElementIdRef, controlsRef, resizeDraggingRef, dragHeightRef, moves, onMenu }: UseInteraction3DOptions) {
  const { camera, gl, scene } = useThree();
  const state = useEditorState();
  const stateRef = useRef(state);
  stateRef.current = state;

  /** Where the mouse was last over the view; null once it is elsewhere. */
  const lastMove = useRef<PointerEvent | null>(null);
  const { activeTool } = state;
  // Move and Copy started by keys take hold where the pointer is, not at its first movement
  useEffect(() => {
    if (lastMove.current && (activeTool === 'relocate' || activeTool === 'relocate_hosted')) getToolHandler(activeTool).onPointerMove?.(toolCtx, lastMove.current as unknown as React.PointerEvent);
  }, [activeTool, toolCtx]);

  const findHit = useCallback((x: number, y: number) => pickElement(x, y, gl, camera, scene), [camera, scene, gl]);
  const findHitElementId = useCallback((x: number, y: number) => findHit(x, y)?.id ?? null, [findHit]);
  const isSelected = useCallback((id: string) => {
    const { selectedIds, currentLevel } = stateRef.current;
    return selectedIds.has(id) || (toLevelId(id) === currentLevel && selectedIds.has(toElementId(id)));
  }, []);

  // ── Fingers ── (rule in tools/touchGesture.ts; OrbitControls moves the camera)
  useEffect(() => {
    const canvas = gl.domElement;
    const parent = canvas.parentElement;
    // Marks the point a finger is aiming at, above the finger
    const crosshair = document.createElement('div');
    crosshair.className = 'touch-crosshair-3d';
    crosshair.hidden = true;
    parent?.appendChild(crosshair);
    const mark = (p: Pt | null) => {
      crosshair.hidden = !p;
      const rect = canvas.getBoundingClientRect();
      if (p) crosshair.style.transform = `translate(${p.x - rect.left}px, ${p.y - rect.top}px)`;
    };

    const eventAt = (p: Pt) => {
      hitElementIdRef.current = findHitElementId(p.x, p.y);
      return touchEvent(p, () => canvas);
    };
    const tool = () => stateRef.current.activeTool;
    const drawing = touchDrawing({ ...toolCtx, pickPx: TAP_REACH_PX }, () => getToolHandler(tool()), eventAt);
    const gesture = new TouchGesture({
      ...drawing,
      press() {
        return !stateRef.current.readonly && placesPoints(tool()) ? 'point' : 'pan';
      },
      aim(p) { mark(p); drawing.aim(p); },
      place(p) { mark(null); drawing.place(p); },
      cancelAim() { mark(null); drawing.cancelAim(); },
      tap(p) {
        const id = findHitElementId(p.x, p.y);
        toolCtx.dispatch(id ? { type: 'SELECT', ids: [id] } : { type: 'CLEAR_SELECTION' });
      },
      view(dx, dy, zoom, mid) {
        if (fingers.size < 2) return; // one finger turns the view
        if (!pinching) { pinching = true; moves.hold(mid.x - dx, mid.y - dy); }
        moves.drag(dx, dy);
        if (zoom !== 1) moves.zoomHeld(zoom);
      },
    });

    const fingers = new Set<number>();
    let pinching = false;
    const at = (e: PointerEvent): Pt => ({ x: e.clientX, y: e.clientY });
    const onDown = (e: PointerEvent) => {
      if (e.pointerType !== 'touch') return;
      if (!gesture.active) fingers.clear();
      fingers.add(e.pointerId);
      pinching = false;
      gesture.down(e.pointerId, at(e), e.timeStamp);
      // One finger turns the view unless it draws; two always pan and zoom
      const aiming = placesPoints(tool()) && !stateRef.current.readonly;
      if (controlsRef.current) controlsRef.current.touches = { ONE: aiming ? undefined : TOUCH.ROTATE, TWO: undefined };
    };
    const onMove = (e: PointerEvent) => {
      if (e.pointerType !== 'touch') return;
      if (resizeDraggingRef.current) gesture.cancel();
      else gesture.move(e.pointerId, at(e));
    };
    const onUp = (e: PointerEvent) => {
      if (e.pointerType !== 'touch') return;
      fingers.delete(e.pointerId);
      if (resizeDraggingRef.current) gesture.cancel();
      else gesture.up(e.pointerId, at(e), e.timeStamp);
    };
    const onCancel = (e: PointerEvent) => { if (e.pointerType === 'touch') { fingers.clear(); gesture.cancel(); } };
    canvas.addEventListener('pointerdown', onDown, { capture: true });
    canvas.addEventListener('pointermove', onMove);
    canvas.addEventListener('pointerup', onUp);
    canvas.addEventListener('pointercancel', onCancel);
    return () => {
      canvas.removeEventListener('pointerdown', onDown, { capture: true });
      canvas.removeEventListener('pointermove', onMove);
      canvas.removeEventListener('pointerup', onUp);
      canvas.removeEventListener('pointercancel', onCancel);
      crosshair.remove();
    };
  }, [gl, findHitElementId, toolCtx, hitElementIdRef, controlsRef, resizeDraggingRef, moves]);

  // ── Mouse and pen ──
  useEffect(() => {
    const canvas = gl.domElement;
    /** What the pressed button is doing. `click`: nothing yet, a drag would turn the view. */
    let press: { button: number; x: number; y: number; id: string | null; moved: boolean; does: 'tool' | 'click' | 'pan' } | null = null;
    let last = { x: 0, y: 0 };
    let menuFromPointer = 0;
    const tool = () => stateRef.current.activeTool;
    const asReact = (e: PointerEvent) => e as unknown as React.PointerEvent;
    const setCursor = (c: string) => { if (canvas.style.cursor !== c) canvas.style.cursor = c; };
    const hover = (id: string | null) => { if (stateRef.current.hoveredId !== id) toolCtx.dispatch({ type: 'SET_HOVER', id }); };
    const onSelected = (id: string | null) => id !== null && tool() === 'select' && !stateRef.current.readonly && isSelected(id);
    // A drag moves elements of the open level (the tool works on its document)
    const elsewhere = () => [...stateRef.current.selectedIds].map(toLevelId).find(lv => lv !== null && lv !== stateRef.current.currentLevel);
    const canDrag = (id: string | null) => onSelected(id) && !elsewhere();

    // On the canvas itself, so before OrbitControls and the handles (their listeners are on its parent)
    const onDown = (e: PointerEvent) => {
      if (e.pointerType === 'touch' || press || resizeDraggingRef.current) return;
      last = { x: e.clientX, y: e.clientY };
      const pans = e.button === 1 || e.button === 2 || (e.button === 0 && tool() === 'pan');
      if (pans) {
        e.stopPropagation();
        e.preventDefault(); // the middle button's scroll mark
        canvas.setPointerCapture(e.pointerId);
        moves.hold(e.clientX, e.clientY);
        press = { button: e.button, x: e.clientX, y: e.clientY, id: null, moved: false, does: 'pan' };
        return;
      }
      if (e.button !== 0) return;
      const hit = findHit(e.clientX, e.clientY);
      const id = hit?.id ?? null;
      hitElementIdRef.current = id;
      const dragsIt = canDrag(id);
      const does = dragsIt || placesPoints(tool()) ? 'tool' : 'click';
      press = { button: 0, x: e.clientX, y: e.clientY, id, moved: false, does };
      if (does === 'click') { canvas.setPointerCapture(e.pointerId); return; }
      if (dragsIt) dragHeightRef.current = hit!.point.y;
      if (controlsRef.current) controlsRef.current.enabled = false;
      getToolHandler(tool()).onPointerDown?.(toolCtx, asReact(e));
    };

    /** The press was on a resize handle: it has the pointer now. */
    const leaveToHandle = () => {
      if (press?.does === 'tool') getToolHandler(tool()).onPointerCancel?.(toolCtx);
      press = null;
      dragHeightRef.current = null;
    };

    const onMove = (e: PointerEvent) => {
      if (e.pointerType === 'touch') return;
      lastMove.current = e;
      if (resizeDraggingRef.current) { leaveToHandle(); return; }
      if (!press) {
        const id = findHitElementId(e.clientX, e.clientY);
        hitElementIdRef.current = id;
        if (placesPoints(tool())) { setCursor('crosshair'); getToolHandler(tool()).onPointerMove?.(toolCtx, asReact(e)); return; }
        const pan = tool() === 'pan';
        setCursor(pan ? 'grab' : canDrag(id) ? 'move' : '');
        hover(pan ? null : id);
        return;
      }
      const dx = e.clientX - last.x, dy = e.clientY - last.y;
      last = { x: e.clientX, y: e.clientY };
      if (!press.moved && Math.max(Math.abs(e.clientX - press.x), Math.abs(e.clientY - press.y)) > CLICK_THRESHOLD_PX) {
        press.moved = true;
        hover(null);
        if (press.does !== 'tool') setCursor('grabbing');
        if (press.does === 'click' && onSelected(press.id)) showNotice(elsewhere() === 'global' ? 'notice.globalElement' : 'notice.dragOneLevel');
        // From where it was pressed: the point held stays under the pointer
        if (press.does === 'pan') { moves.drag(e.clientX - press.x, e.clientY - press.y); return; }
      }
      if (press.does === 'tool') getToolHandler(tool()).onPointerMove?.(toolCtx, asReact(e));
      else if (press.does === 'pan' && press.moved) moves.drag(dx, dy);
    };

    const onUp = (e: PointerEvent) => {
      if (e.pointerType === 'touch') return;
      if (resizeDraggingRef.current) { leaveToHandle(); return; }
      if (!press || e.button !== press.button) return;
      const p = press;
      press = null;
      setCursor('');
      if (p.does === 'tool') {
        getToolHandler(tool()).onPointerUp?.(toolCtx, asReact(e));
        dragHeightRef.current = null;
        if (controlsRef.current) controlsRef.current.enabled = true;
        return;
      }
      if (p.moved || tool() === 'pan' && p.button === 0) return;
      if (p.button === 2) { menuFromPointer = e.timeStamp; menu(e.clientX, e.clientY); return; }
      if (p.button !== 0) return;
      // A click picks what was under it, or nothing
      if (p.id) toolCtx.dispatch({ type: 'SELECT', ids: [p.id], additive: e.shiftKey });
      else if (!e.shiftKey) toolCtx.dispatch({ type: 'CLEAR_SELECTION' });
    };

    /** The drag is off: another button, or the browser took the pointer. */
    const onCancel = (e: PointerEvent) => {
      if (e.pointerType === 'touch' || !press) return;
      if (press.does === 'tool') getToolHandler(tool()).onPointerCancel?.(toolCtx);
      press = null;
      dragHeightRef.current = null;
      setCursor('');
      if (controlsRef.current) controlsRef.current.enabled = true;
    };

    const menu = (x: number, y: number) => {
      if (placesPoints(tool())) {
        // As in the plan: a right click ends the tool
        toolCtx.dispatch({ type: 'SET_TOOL', tool: 'select' });
        toolCtx.dispatch({ type: 'SET_DRAWING_STATE', state: null });
        toolCtx.dispatch({ type: 'SET_DRAWING_TARGET', target: null });
        return;
      }
      const targetId = findHitElementId(x, y);
      hover(null);
      if (targetId && !isSelected(targetId)) toolCtx.dispatch({ type: 'SELECT', ids: [targetId] });
      onMenu({ x, y, targetId });
    };
    // The right button opens the menu when it is let go (it may drag first); this is the menu key and Ctrl + click
    const onContextMenu = (e: MouseEvent) => {
      e.preventDefault();
      const pointer = (e as PointerEvent).pointerType;
      if (pointer === 'touch' || press?.button === 2 || e.timeStamp - menuFromPointer < 100) return;
      if (press) onCancel(e as PointerEvent);
      menu(e.clientX, e.clientY);
    };
    const onLeave = () => { lastMove.current = null; if (!press) hover(null); };

    canvas.addEventListener('pointerdown', onDown, { capture: true });
    canvas.addEventListener('pointermove', onMove);
    canvas.addEventListener('pointerup', onUp);
    canvas.addEventListener('pointercancel', onCancel);
    canvas.addEventListener('pointerleave', onLeave);
    canvas.addEventListener('contextmenu', onContextMenu);
    return () => {
      canvas.removeEventListener('pointerdown', onDown, { capture: true });
      canvas.removeEventListener('pointermove', onMove);
      canvas.removeEventListener('pointerup', onUp);
      canvas.removeEventListener('pointercancel', onCancel);
      canvas.removeEventListener('pointerleave', onLeave);
      canvas.removeEventListener('contextmenu', onContextMenu);
    };
  }, [gl, findHit, findHitElementId, isSelected, toolCtx, hitElementIdRef, controlsRef, resizeDraggingRef, dragHeightRef, moves, onMenu]);

  // The plan's shortcuts; a tool that only works there takes the view along
  const onToolKeyDown = useCallback((e: KeyboardEvent) => getToolHandler(stateRef.current.activeTool).onKeyDown?.(toolCtx, e) ?? false, [toolCtx]);
  const zoomToFit = useCallback(() => { window.dispatchEvent(new Event('zoom-to-fit-3d')); }, []);
  const zoomToSelection = useCallback(() => { window.dispatchEvent(new Event('zoom-to-selection-3d')); }, []);
  const none = useCallback(() => {}, []);
  // (the arrow keys move things in the plan only)
  const unitsPerPx = useCallback(() => 1, []);
  useCanvasKeyboard({
    globalDispatch: useEditorDispatch(), stateRef, activeDiscipline: state.activeDiscipline, onToolKeyDown,
    applyZoomBy: moves.zoomBy, applyZoomToFit: zoomToFit, applyZoomToPercent: none, zoomToSelection, unitsPerPx,
  });
}
