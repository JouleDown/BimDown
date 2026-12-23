import { useEffect, useRef } from 'react';
import type { EditorState, Tool } from '../state/editorTypes.ts';
import type { ToolContext } from '../tools/types.ts';
import { getToolHandler } from '../tools/registry.ts';
import { isTyping } from '../utils/typing.ts';

const LOOKS_ONLY = new Set(['select', 'orbit', 'pan', 'zoom']);

/**
 * The preview answers at once to Shift and Alt, to Space and to the options
 * bar, and Move and Copy started by keys take hold where the pointer is: the
 * tool in use gets the last pointer position again, without waiting
 * for the mouse to move.
 */
export function usePointerReplay(
  containerRef: React.RefObject<HTMLElement | null>, stateRef: React.RefObject<EditorState>, ctx: ToolContext, attrs: EditorState['drawingAttrs'], tool: Tool,
  /** Where the button went down, until the pointer moves from there. */
  pressedAt: React.RefObject<unknown>,
) {
  const last = useRef<{ clientX: number; clientY: number; target: EventTarget | null } | null>(null);
  const keys = useRef({ shiftKey: false, altKey: false });
  const replay = useRef(() => {});
  replay.current = () => {
    const tool = stateRef.current.activeTool;
    if (!last.current || LOOKS_ONLY.has(tool)) return;
    getToolHandler(tool).onPointerMove?.(ctx, { ...last.current, ...keys.current, ctrlKey: false, metaKey: false, button: -1, buttons: 0, pointerType: 'mouse', preventDefault() {}, stopPropagation() {} } as unknown as React.PointerEvent);
  };

  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      const over = e.pointerType !== 'touch' && containerRef.current?.contains(e.target as Node);
      last.current = over ? { clientX: e.clientX, clientY: e.clientY, target: e.target } : null;
      keys.current = { shiftKey: e.shiftKey, altKey: e.altKey };
    };
    const onKey = (e: KeyboardEvent) => {
      if ((e.key !== 'Shift' && e.key !== 'Alt') || e.repeat || isTyping(e.target)) return;
      // Alt alone would move the focus to the browser's menu
      if (e.key === 'Alt' && last.current && !LOOKS_ONLY.has(stateRef.current.activeTool)) e.preventDefault();
      keys.current = { shiftKey: e.shiftKey, altKey: e.altKey };
      replay.current();
    };
    window.addEventListener('pointermove', onMove, true);
    window.addEventListener('keydown', onKey);
    window.addEventListener('keyup', onKey);
    return () => {
      window.removeEventListener('pointermove', onMove, true);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('keyup', onKey);
    };
  }, [containerRef, stateRef]);

  // (what a click has just finished stays finished: no guides for the next one until the pointer moves)
  useEffect(() => { if (!pressedAt.current || stateRef.current.drawingState?.points.length) replay.current(); }, [attrs, pressedAt, stateRef]);
  useEffect(() => { if (tool === 'relocate' || tool === 'relocate_hosted') replay.current(); }, [tool]);
}
