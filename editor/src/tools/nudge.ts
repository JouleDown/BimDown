/**
 * Arrow keys move the selection one snap step (Shift: ten), as a drag would:
 * joined walls and connected ducts follow. Presses held down are one undo
 * step, made when the keys are let go.
 */
import type { EditorAction, EditorState } from '../state/editorTypes.ts';
import { isGlobalId, selectedHere } from '../model/globalHosts.ts';
import { showNotice } from '../state/modifyUi.ts';
import { expandSelectionForCoMove } from '../model/mepRun.ts';
import { findWallJoins } from '../geometry/wallJoins.ts';
import { metre } from '../annotation/geometry.ts';
import { roundSnapStep } from '../utils/snap.ts';

const ARROWS: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] };

/** Where a duplicate made without a drag lands: down and to the right, clear of the original. */
export const duplicateOffset = () => ({ dx: 0.5 * metre(), dy: -0.5 * metre() });

export function createNudge(getState: () => EditorState, dispatch: (a: EditorAction) => void) {
  const held = new Set<string>();
  /** What moves and how far, from the first press until the last key is up. */
  let run: { of: Set<string>; shown: boolean; act: Extract<EditorAction, { type: 'MOVE_ELEMENTS' }> } | null = null;

  const end = () => {
    held.clear();
    if (run) dispatch({ type: 'COMMIT_PREVIEW', description: 'Move elements' });
    run = null;
  };
  return {
    /** An arrow key: true when it moved something. `unitsPerPx`: the zoom. */
    press(key: string, tenfold: boolean, unitsPerPx: number): boolean {
      const dir = ARROWS[key], s = getState();
      if (!dir || s.readonly || s.viewMode !== '2d' || s.activeTool !== 'select' || s.selectedIds.size === 0 || !s.document) return false;
      // Undone or selected something else meanwhile: a new move
      if (run && (run.of !== s.selectedIds || (run.shown && !s.preview))) run = null;
      if (run && s.preview) run.shown = true;
      if (!run) {
        if (s.preview) return false;
        // Multi-storey elements stay where they are, and say why
        if (!held.has(key) && [...s.selectedIds].some(isGlobalId)) showNotice('notice.globalElement');
        held.add(key);
        const ids = selectedHere(s.selectedIds, s.document.levelId);
        if (ids.length === 0) return false;
        const moving = expandSelectionForCoMove(s.document.elements, ids);
        run = { of: s.selectedIds, shown: false, act: { type: 'MOVE_ELEMENTS', ids: [...moving], dx: 0, dy: 0, preview: 'total', wallJoins: findWallJoins(s.document.elements, moving) } };
      }
      const step = roundSnapStep(unitsPerPx) * (tenfold ? 10 : 1);
      held.add(key);
      run.act = { ...run.act, dx: run.act.dx + dir[0] * step, dy: run.act.dy + dir[1] * step };
      dispatch(run.act);
      return true;
    },
    release(key: string) {
      if (held.delete(key) && held.size === 0) end();
    },
    end,
  };
}
