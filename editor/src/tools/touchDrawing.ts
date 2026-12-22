/**
 * Runs the ordinary (mouse) drawing tools from a finger: aiming is a pointer
 * move, lifting is a press + release at the aimed point. Shared by the plan
 * and the 3D view; the gesture rule is in touchGesture.ts.
 */
import { flushSync } from 'react-dom';
import type { DrawingState } from '../state/editorTypes.ts';
import type { ToolContext, ToolHandler } from './types.ts';
import type { Pt, TouchHost } from './touchGesture.ts';
import { drawHostedTool } from './drawHostedTool.ts';
import { relocateHostedTool } from './relocateHostedTool.ts';
import { hasTyped, pressKey } from './drawingControl.ts';

/** How far (px) a finger reaches for what it picks. */
export const TAP_REACH_PX = 10;
/** How far (px) from a selected element a finger still grabs it. */
export const GRAB_REACH_PX = 18;

/** The pointer event a tool sees for a finger at `p`. `target` is looked up only by tools that pick by it. */
export function touchEvent(p: Pt, target: () => EventTarget | null): React.PointerEvent {
  return {
    clientX: p.x, clientY: p.y, button: 0, buttons: 1, pointerType: 'touch',
    shiftKey: false, altKey: false, ctrlKey: false, metaKey: false,
    preventDefault() {}, stopPropagation() {},
    get target() { return target(); },
  } as unknown as React.PointerEvent;
}

type DrawingHost = Pick<TouchHost, 'aim' | 'place' | 'cancelAim' | 'dragStart' | 'drag' | 'dragEnd' | 'dragCancel'>;

/** `tapBox`: a tap with a tool that pulls a box open (one grid crossing, one bay). */
export function touchDrawing(
  ctx: ToolContext,
  handler: () => ToolHandler,
  eventAt: (p: Pt) => React.PointerEvent,
): DrawingHost & { tapBox(p: Pt): void } {
  /** The drawing as it was when the finger pressed. */
  let before: DrawingState | null = null;
  let pressed = false;
  const press = () => {
    if (pressed) return;
    pressed = true;
    before = ctx.getState().drawingState;
  };
  const clearMarks = () => {
    ctx.setSnap(null);
    if (ctx.getState().hoveredId) ctx.dispatch({ type: 'SET_HOVER', id: null });
  };
  const takeBack = () => {
    pressed = false;
    ctx.dispatch({ type: 'SET_DRAWING_STATE', state: before });
    handler().onPointerCancel?.(ctx);
    clearMarks();
  };
  // The tools read the state of the last render, so steps that build on each other are flushed
  const aimNow = (p: Pt) => {
    const typed = ctx.getState().drawingState?.typed;
    flushSync(() => handler().onPointerMove?.(ctx, eventAt(p)));
    // A typed length outlives aiming: the finger then only gives the direction
    const ds = ctx.getState().drawingState;
    if (typed && ds && !ds.typed) flushSync(() => ctx.dispatch({ type: 'SET_DRAWING_STATE', state: { ...ds, typed } }));
  };

  return {
    aim(p) {
      press();
      if (ctx.getState().drawingState?.typed) aimNow(p);
      else handler().onPointerMove?.(ctx, eventAt(p));
    },
    place(p) {
      pressed = false;
      const tool = handler();
      aimNow(p);
      if (hasTyped(ctx.getState().drawingState)) {
        pressKey('Enter');
      } else {
        flushSync(() => {
          tool.onPointerDown?.(ctx, eventAt(p));
          tool.onPointerUp?.(ctx, eventAt(p));
        });
      }
      // With no pointer left over the canvas, the preview of the next point goes too
      const ds = ctx.getState().drawingState;
      const hosted = tool === drawHostedTool || tool === relocateHostedTool;
      if (ds && (hosted || ds.points.length === 0)) {
        ctx.dispatch({ type: 'SET_DRAWING_STATE', state: { ...ds, points: [], cursor: null, ghost: undefined } });
      }
      clearMarks();
    },
    cancelAim: takeBack,
    dragStart(p) {
      press();
      flushSync(() => handler().onPointerDown?.(ctx, eventAt(p)));
    },
    drag(p) {
      handler().onPointerMove?.(ctx, eventAt(p));
    },
    dragEnd(p) {
      pressed = false;
      aimNow(p);
      handler().onPointerUp?.(ctx, eventAt(p));
    },
    dragCancel: takeBack,
    tapBox(p) {
      flushSync(() => handler().onPointerDown?.(ctx, eventAt(p)));
      handler().onPointerUp?.(ctx, eventAt(p));
    },
  };
}
