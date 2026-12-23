import { useEffect, useRef } from 'react';
import { useEditorState } from '../state/EditorContext.tsx';
import { isTyping } from '../utils/typing.ts';

/** Esc closes this panel when nothing else wants the key: no dialog or box, nothing being drawn, nothing selected. */
export function useEscCloses(onClose: () => void) {
  const { activeTool, drawingState, selectedIds, groupEdit } = useEditorState();
  const idle = activeTool === 'select' && !drawingState && selectedIds.size === 0 && !groupEdit;
  const latest = useRef({ idle, onClose });
  useEffect(() => { latest.current = { idle, onClose }; });
  useEffect(() => {
    // Asked before anything handles the key: the same Esc must not clear the selection and close the panel
    let mine = false;
    const ask = (e: KeyboardEvent) => { mine = e.key === 'Escape' && latest.current.idle && !isTyping(e.target); };
    const act = () => { if (mine) latest.current.onClose(); mine = false; };
    window.addEventListener('keydown', ask, true);
    window.addEventListener('keydown', act);
    return () => {
      window.removeEventListener('keydown', ask, true);
      window.removeEventListener('keydown', act);
    };
  }, []);
}
