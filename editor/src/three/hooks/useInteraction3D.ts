import { useEffect, useRef, useCallback } from 'react';
import { useThree } from '@react-three/fiber';
import { Raycaster, TOUCH, Vector2, type Object3D, type Intersection } from 'three';

import type { OrbitControls as OrbitControlsImpl } from 'three-stdlib';
import { getToolHandler } from '../../tools/registry.ts';
import type { ToolContext } from '../../tools/types.ts';
import { useEditorState } from '../../state/EditorContext.tsx';
import { resolveBatchElementId } from '../staticBatch.ts';
import { isPointVisible } from '../clipHit.ts';
import { requestDelete } from '../../state/selectionOps.ts';
import { TouchGesture, type Pt } from '../../tools/touchGesture.ts';
import { TAP_REACH_PX, touchDrawing, touchEvent } from '../../tools/touchDrawing.ts';

/** Tools that place points in the 3D view (the others leave the pointer to the camera). */
const placesPoints = (tool: string) => tool.startsWith('draw_') || tool === 'relocate' || tool === 'relocate_hosted' || tool === 'rotate';

/**
 * Resolves an element ID from a raycast intersection.
 * Walks up the object tree looking for userData.elementId or userData.indexToId.
 */
function resolveElementId(intersection: Intersection): string | null {
  const batched = resolveBatchElementId(intersection);
  if (batched !== undefined) return batched;
  let obj: Object3D | null = intersection.object;
  while (obj) {
    if (obj.userData.indexToId && intersection.instanceId !== undefined) {
      return obj.userData.indexToId[intersection.instanceId] ?? null;
    }
    // Section-box caps: one element id per cap triangle
    if (obj.userData.faceToId && intersection.faceIndex != null) {
      return obj.userData.faceToId[intersection.faceIndex] || null;
    }
    if (obj.userData.elementId) {
      return obj.userData.elementId as string;
    }
    obj = obj.parent;
  }
  return null;
}

/** Max pointer travel (px) for a press+release to still count as a "click"
 *  rather than an orbit drag. */
const CLICK_THRESHOLD_PX = 4;

interface UseInteraction3DOptions {
  toolCtx: ToolContext;
  hitElementIdRef: React.RefObject<string | null>;
  floorElevation: number;
  controlsRef: React.RefObject<OrbitControlsImpl | null>;
  resizeDraggingRef: React.RefObject<boolean>;
}

/**
 * Left-click behavior:
 *
 * 1. Draw tool active → tool handles everything, no orbit
 * 2. Select tool active → selectTool handles everything (select, move, marquee), no orbit
 * 3. Resize handle drag → handled by ResizeHandles3D (skipped here)
 *
 * Middle = pan, right = dolly, scroll = zoom (always via OrbitControls)
 */
export function useInteraction3D({ toolCtx, hitElementIdRef, floorElevation: _floorElevation, controlsRef, resizeDraggingRef }: UseInteraction3DOptions) {
  const { camera, gl, scene } = useThree();
  const state = useEditorState();
  const stateRef = useRef(state);
  stateRef.current = state;

  const raycasterRef = useRef(new Raycaster());

  // Track whether our tool system owns the current gesture
  const toolOwnsGestureRef = useRef(false);

  // Press position of a click that started on empty space while orbiting.
  // If the pointer doesn't travel past CLICK_THRESHOLD_PX it's a bare click →
  // clear the selection on release; otherwise it's an orbit drag (ignored).
  const emptyClickRef = useRef<{ x: number; y: number } | null>(null);
  /** Orbit tool: a press on a component, selected on release unless the drag orbited. */
  const orbitPickRef = useRef<{ x: number; y: number; down: PointerEvent; id: string } | null>(null);

  const toNDC = useCallback((clientX: number, clientY: number): Vector2 => {
    const rect = gl.domElement.getBoundingClientRect();
    return new Vector2(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -((clientY - rect.top) / rect.height) * 2 + 1,
    );
  }, [gl]);

  const findHitElementId = useCallback((ndc: Vector2): string | null => {
    raycasterRef.current.setFromCamera(ndc, camera);
    raycasterRef.current.params.Line = { threshold: 0.5 };
    const intersections = raycasterRef.current.intersectObjects(scene.children, true);
    for (const hit of intersections) {
      // Skip hits on invisible objects (hidden floors in single-floor mode)
      let obj: Object3D | null = hit.object;
      let hidden = false;
      while (obj) {
        if (!obj.visible) { hidden = true; break; }
        obj = obj.parent;
      }
      if (hidden) continue;
      if (!isPointVisible(hit.point, gl.clippingPlanes)) continue;
      const id = resolveElementId(hit);
      if (id) return id;
    }
    return null;
  }, [camera, scene, gl]);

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
      hitElementIdRef.current = findHitElementId(toNDC(p.x, p.y));
      return touchEvent(p, () => canvas);
    };
    const tool = () => stateRef.current.activeTool;
    const drawing = touchDrawing({ ...toolCtx, pickPx: TAP_REACH_PX }, () => getToolHandler(tool()), eventAt);
    const gesture = new TouchGesture({
      ...drawing,
      press() {
        if (stateRef.current.readonly || !placesPoints(tool())) return 'pan';
        return getToolHandler(tool()).dragsBox ? 'drag' : 'point';
      },
      aim(p) { mark(p); drawing.aim(p); },
      place(p) { mark(null); drawing.place(p); },
      cancelAim() { mark(null); drawing.cancelAim(); },
      tap(p) {
        if (placesPoints(tool())) { drawing.tapBox(p); return; }
        const id = findHitElementId(toNDC(p.x, p.y));
        toolCtx.dispatch(id ? { type: 'SELECT', ids: [id] } : { type: 'CLEAR_SELECTION' });
      },
      view() {},
    });

    const at = (e: PointerEvent): Pt => ({ x: e.clientX, y: e.clientY });
    const onDown = (e: PointerEvent) => {
      if (e.pointerType !== 'touch') return;
      gesture.down(e.pointerId, at(e), e.timeStamp);
      // One finger turns the view unless it draws; two always pan and zoom
      const aiming = placesPoints(tool()) && !stateRef.current.readonly;
      if (controlsRef.current) controlsRef.current.touches = { ONE: aiming ? undefined : TOUCH.ROTATE, TWO: TOUCH.DOLLY_PAN };
    };
    const onMove = (e: PointerEvent) => {
      if (e.pointerType !== 'touch') return;
      if (resizeDraggingRef.current) gesture.cancel();
      else gesture.move(e.pointerId, at(e));
    };
    const onUp = (e: PointerEvent) => {
      if (e.pointerType !== 'touch') return;
      if (resizeDraggingRef.current) gesture.cancel();
      else gesture.up(e.pointerId, at(e), e.timeStamp);
    };
    const onCancel = (e: PointerEvent) => { if (e.pointerType === 'touch') gesture.cancel(); };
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
  }, [gl, toNDC, findHitElementId, toolCtx, hitElementIdRef, controlsRef, resizeDraggingRef]);

  useEffect(() => {
    const canvas = gl.domElement;

    // We use capture phase to fire BEFORE OrbitControls.
    // This lets us disable orbit before it processes the event.

    const handlePointerDown = (e: PointerEvent) => {
      if (e.button !== 0 || e.pointerType === 'touch') return;
      // Clear any stale pending deselect before this gesture starts (e.g. one
      // left over from a resize-handle drag whose move/up were guarded away).
      emptyClickRef.current = null;
      orbitPickRef.current = null;
      if (resizeDraggingRef.current) return;

      const tool = stateRef.current.activeTool;

      const ndc = toNDC(e.clientX, e.clientY);
      const elementId = findHitElementId(ndc);
      hitElementIdRef.current = elementId;

      if (tool === 'select' || placesPoints(tool)) {
        // Draw tools and select tool: take over gesture, disable orbit
        toolOwnsGestureRef.current = true;
        if (controlsRef.current) controlsRef.current.enabled = false;

        const handler = getToolHandler(tool);
        handler.onPointerDown?.(toolCtx, e as unknown as React.PointerEvent);
        return;
      }

      if (tool === 'orbit') {
        if (elementId) {
          // On a component: a drag still orbits (Revit's Orbit); only a bare
          // click selects it, resolved on release (see handlePointerUp).
          orbitPickRef.current = { x: e.clientX, y: e.clientY, down: e, id: elementId };
        } else {
          // Empty space: let OrbitControls drive the camera, but arm a
          // bare-click deselect resolved on pointer-up.
          emptyClickRef.current = { x: e.clientX, y: e.clientY };
        }
        return;
      }

      // pan/zoom tools: leave orbit enabled
    };

    const handlePointerMove = (e: PointerEvent) => {
      if (e.pointerType === 'touch') return;
      if (resizeDraggingRef.current) return;
      const tool = stateRef.current.activeTool;
      if (tool === 'pan' || tool === 'zoom') return;

      // Once an empty-space press travels far enough it's an orbit drag, not a
      // click — cancel the pending deselect.
      if (emptyClickRef.current) {
        if (
          Math.abs(e.clientX - emptyClickRef.current.x) > CLICK_THRESHOLD_PX ||
          Math.abs(e.clientY - emptyClickRef.current.y) > CLICK_THRESHOLD_PX
        ) {
          emptyClickRef.current = null;
        }
      }
      if (orbitPickRef.current && (
        Math.abs(e.clientX - orbitPickRef.current.x) > CLICK_THRESHOLD_PX ||
        Math.abs(e.clientY - orbitPickRef.current.y) > CLICK_THRESHOLD_PX
      )) orbitPickRef.current = null;

      if (toolOwnsGestureRef.current) {
        // In 3D, components are select-only: swallow moves for the select/orbit
        // gesture so a drag never translates the element. Draw / relocate /
        // rotate tools still need their move events.
        if (tool === 'orbit' || tool === 'select') return;
        // Tool owns this gesture — route to tool handler
        const handler = getToolHandler(tool);
        handler.onPointerMove?.(toolCtx, e as unknown as React.PointerEvent);
      } else {
        // Not in a tool gesture — do hover detection only
        const ndc = toNDC(e.clientX, e.clientY);
        hitElementIdRef.current = findHitElementId(ndc);

        // Dispatch hover
        const handler = getToolHandler(tool);
        handler.onPointerMove?.(toolCtx, e as unknown as React.PointerEvent);
      }
    };

    const handlePointerUp = (e: PointerEvent) => {
      if (e.button !== 0 || e.pointerType === 'touch') return;
      if (resizeDraggingRef.current) return;

      // Orbit tool: a bare click on a component selects it (a drag orbited)
      const pick = orbitPickRef.current;
      orbitPickRef.current = null;
      if (pick && stateRef.current.activeTool === 'orbit') {
        hitElementIdRef.current = pick.id;
        const handler = getToolHandler('orbit');
        handler.onPointerDown?.(toolCtx, pick.down as unknown as React.PointerEvent);
        handler.onPointerUp?.(toolCtx, e as unknown as React.PointerEvent);
      }

      // Bare click on empty space (no orbit drag) clears the selection.
      if (emptyClickRef.current) {
        emptyClickRef.current = null;
        if (!e.shiftKey) toolCtx.dispatch({ type: 'CLEAR_SELECTION' });
      }

      if (toolOwnsGestureRef.current) {
        const tool = stateRef.current.activeTool;
        const handler = getToolHandler(tool);
        handler.onPointerUp?.(toolCtx, e as unknown as React.PointerEvent);
      }

      toolOwnsGestureRef.current = false;

      // Re-enable orbit for next interaction
      if (controlsRef.current) controlsRef.current.enabled = true;
    };

    // capture: true ensures we fire before OrbitControls
    canvas.addEventListener('pointerdown', handlePointerDown, { capture: true });
    canvas.addEventListener('pointermove', handlePointerMove);
    canvas.addEventListener('pointerup', handlePointerUp);

    return () => {
      canvas.removeEventListener('pointerdown', handlePointerDown, { capture: true });
      canvas.removeEventListener('pointermove', handlePointerMove);
      canvas.removeEventListener('pointerup', handlePointerUp);
    };
  }, [gl, camera, scene, toNDC, findHitElementId, toolCtx, hitElementIdRef, controlsRef]);

  // Keyboard shortcuts
  useEffect(() => {
    const stRef = stateRef;

    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).tagName === 'INPUT' || (e.target as HTMLElement).tagName === 'TEXTAREA') return;
      const dispatch = toolCtx.dispatch;

      switch (e.key) {
        case 'v': case 'V':
          if (!e.ctrlKey && !e.metaKey) dispatch({ type: 'SET_TOOL', tool: 'select' });
          break;
        case 'o': case 'O':
          if (!e.ctrlKey && !e.metaKey) dispatch({ type: 'SET_TOOL', tool: 'orbit' });
          break;
        case 'z': case 'Z':
          if (e.ctrlKey || e.metaKey) {
            if (stRef.current.readonly) break;
            e.preventDefault();
            dispatch(e.shiftKey ? { type: 'REDO' } : { type: 'UNDO' });
          }
          break;
        case 'y': case 'Y':
          if (e.ctrlKey || e.metaKey) {
            if (stRef.current.readonly) break;
            e.preventDefault();
            dispatch({ type: 'REDO' });
          }
          break;
        case 'Delete': case 'Backspace':
          if (stRef.current.readonly) break;
          if (stRef.current.selectedIds.size > 0) requestDelete(stRef.current, dispatch);
          break;
        case 'Escape':
          toolCtx.setSnap(null);
          if (stRef.current.activeTool === 'relocate' || stRef.current.activeTool === 'relocate_hosted' || stRef.current.activeTool === 'rotate') {
            dispatch({ type: 'SET_TOOL', tool: 'select' });
            dispatch({ type: 'SET_DRAWING_STATE', state: null });
            dispatch({ type: 'SET_DRAWING_TARGET', target: null });
          } else if (stRef.current.drawingState?.points.length) {
            dispatch({ type: 'SET_DRAWING_STATE', state: { points: [], cursor: null } });
          } else if (stRef.current.activeTool.startsWith('draw_')) {
            dispatch({ type: 'SET_TOOL', tool: 'select' });
            dispatch({ type: 'SET_DRAWING_STATE', state: null });
            dispatch({ type: 'SET_DRAWING_TARGET', target: null });
          } else {
            dispatch({ type: 'CLEAR_SELECTION' });
          }
          break;
        case 'a': case 'A':
          if (e.ctrlKey || e.metaKey) {
            e.preventDefault();
            const s = stRef.current;
            if (s.document) {
              const allIds = Array.from(s.document.elements.keys()).map(id =>
                s.document!.levelId ? `${s.document!.levelId}:${id}` : id
              );
              dispatch({ type: 'SELECT', ids: allIds });
            }
          }
          break;
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [toolCtx.dispatch]);
}
