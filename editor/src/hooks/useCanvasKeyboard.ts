import { useEffect, useMemo, useRef } from 'react';
import type { EditorState, EditorAction, Tool } from '../state/editorTypes.ts';
import { requestDelete, selectAllInView } from '../state/selectionOps.ts';
import { drawnBy } from '../components/FloatingToolbar.tsx';
import { placementTypeForTable } from '../model/elements.ts';
import { finishPolygon, isDrawingPolygon } from '../tools/drawPolygonTool.ts';
import { MODIFY_TOOL_SHORTCUTS, enterModifyTool } from '../tools/wallModifyTools.ts';
import { escapeTool } from '../tools/drawingControl.ts';
import { startDrawing } from '../tools/startDrawing.ts';
import { isTyping, planCovered, sectionLinesCovered, usesKey } from '../utils/typing.ts';
import { firstLetterWait, lastTwoLetter, pressedAt } from '../tools/shortcuts.ts';
import { flipSelectedDoor, rotatePlacement } from '../tools/placementRotate.ts';
import { createNudge, duplicateOffset } from '../tools/nudge.ts';

const PLACEMENT_TO_TOOL: Record<string, Tool> = {
  hosted: 'draw_hosted', free_line: 'draw_line', spatial_line: 'draw_line',
  free_point: 'draw_point', free_polygon: 'draw_polygon', grid: 'draw_grid', region: 'draw_region', pick: 'draw_pick',
};

/** A drawing tool about to open the plan, unless the user does something else first. */
let opening: ReturnType<typeof setTimeout> | undefined;

interface UseCanvasKeyboardOptions {
  globalDispatch: React.Dispatch<EditorAction>;
  stateRef: React.MutableRefObject<EditorState>;
  applyZoomBy: (delta: number) => void;
  applyZoomToFit: () => void;
  applyZoomToPercent: (pct: number) => void;
  zoomToSelection: () => void;
  /** Plan units per screen pixel now. */
  unitsPerPx: () => number;
  activeDiscipline: string | null;
  /** Active tool's key handler; runs first and may consume the key. */
  onToolKeyDown?: (e: KeyboardEvent) => boolean;
}

export function useCanvasKeyboard({
  globalDispatch, stateRef, applyZoomBy, applyZoomToFit, applyZoomToPercent, zoomToSelection, unitsPerPx, activeDiscipline, onToolKeyDown,
}: UseCanvasKeyboardOptions) {
  // Apart from the other keys: held down, it lasts through the renders its own moves cause
  const nudge = useMemo(() => createNudge(() => stateRef.current, globalDispatch), [stateRef, globalDispatch]);
  useEffect(() => {
    const up = (e: KeyboardEvent) => nudge.release(e.key);
    window.addEventListener('keyup', up);
    window.addEventListener('blur', nudge.end);
    window.addEventListener('pointerdown', nudge.end, true);
    return () => {
      window.removeEventListener('keyup', up);
      window.removeEventListener('blur', nudge.end);
      window.removeEventListener('pointerdown', nudge.end, true);
      nudge.end();
    };
  }, [nudge]);
  /** The focus is where Tab took it (until the next press). */
  const tabbed = useRef(false);
  useEffect(() => {
    // Space: held = pan; a quick tap while placing turns the element (tools/placementRotate.ts)
    let spaceTap: { at: number; tool: Tool; panned: boolean } | null = null;
    const onPointerDown = () => { tabbed.current = false; clearTimeout(opening); if (spaceTap) spaceTap.panned = true; };
    const handleKeyDown = (e: KeyboardEvent) => {
      // A length being typed at the cursor keeps its Tab, whatever was clicked before
      const measuring = e.key === 'Tab' && !!stateRef.current.drawingState?.typed;
      if (isTyping(e.target) || (!measuring && usesKey(e.target, e.key, tabbed.current))) {
        if (e.key === 'Tab') tabbed.current = true;
        return;
      }
      if (!e.repeat && !['Shift', 'Control', 'Alt', 'Meta'].includes(e.key)) clearTimeout(opening);
      if (planCovered() && e.key !== 'Escape' && !((e.ctrlKey || e.metaKey) && /^[zy]$/i.test(e.key))) {
        // Only undo and redo reach a plan nobody sees (and Ctrl+D is still no bookmark)
        if ((e.ctrlKey || e.metaKey) && /^[da]$/i.test(e.key)) e.preventDefault();
        return;
      }
      if (!stateRef.current.readonly && onToolKeyDown?.(e)) return;
      if (e.key === 'Tab') tabbed.current = true;

      if (e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey && (e.code === 'Digit1' || e.code === 'Digit2')) {
        if (e.code === 'Digit1') applyZoomToFit(); else zoomToSelection();
        return;
      }
      if (e.key.startsWith('Arrow') && !e.ctrlKey && !e.metaKey && !e.altKey) {
        if (nudge.press(e.key, e.shiftKey, unitsPerPx())) e.preventDefault();
        return;
      }

      switch (e.key) {
        case 'd': case 'D':
          // (the browser's bookmark dialog)
          if (e.ctrlKey || e.metaKey) {
            e.preventDefault();
            const { readonly, selectedIds } = stateRef.current;
            if (!readonly && !e.repeat && selectedIds.size > 0) globalDispatch({ type: 'DUPLICATE_ELEMENTS', ids: [...selectedIds], offset: duplicateOffset() });
          }
          break;
        case 'v': case 'V':
          if (!e.ctrlKey && !e.metaKey) globalDispatch({ type: 'SET_TOOL', tool: 'select' });
          break;
        case 'h': case 'H':
          if (!e.ctrlKey && !e.metaKey) globalDispatch({ type: 'SET_TOOL', tool: 'pan' });
          break;
        case 'o': case 'O':
          if (!e.ctrlKey && !e.metaKey && stateRef.current.viewMode === '3d') globalDispatch({ type: 'SET_TOOL', tool: 'orbit' });
          break;
        case 'z': case 'Z':
          if (e.ctrlKey || e.metaKey) {
            if (stateRef.current.readonly) break;
            e.preventDefault();
            if (e.shiftKey) {
              globalDispatch({ type: 'REDO' });
            } else {
              globalDispatch({ type: 'UNDO' });
            }
          } else if (stateRef.current.viewMode === '2d') {
            globalDispatch({ type: 'SET_TOOL', tool: 'zoom' });
          }
          break;
        case 'y': case 'Y':
          if (e.ctrlKey || e.metaKey) {
            if (stateRef.current.readonly) break;
            e.preventDefault();
            globalDispatch({ type: 'REDO' });
          }
          break;
        case 'Delete': case 'Backspace':
          if (stateRef.current.readonly) break;
          if (stateRef.current.selectedIds.size > 0) requestDelete(stateRef.current, globalDispatch);
          else if (stateRef.current.views.section && !sectionLinesCovered()) globalDispatch({ type: 'REMOVE_SECTION', id: stateRef.current.views.section });
          break;
        case ' ':
          e.preventDefault();
          if (!e.repeat && !stateRef.current.spaceHeld) spaceTap = { at: performance.now(), tool: stateRef.current.activeTool, panned: false };
          globalDispatch({ type: 'SET_SPACE_HELD', held: true });
          break;
        case 'Escape':
          if (!escapeTool(stateRef.current, globalDispatch)) globalDispatch({ type: 'CLEAR_SELECTION' });
          break;
        case 'Enter':
          // Polygon tools: Enter closes the outline (3+ vertices).
          if (!stateRef.current.readonly && isDrawingPolygon(stateRef.current)) {
            if (finishPolygon(stateRef.current, globalDispatch)) e.preventDefault();
          }
          break;
        case '=': case '+':
          applyZoomBy(1.2);
          break;
        case '-': case '_':
          applyZoomBy(1 / 1.2);
          break;
        case '0':
          if (e.ctrlKey || e.metaKey) {
            e.preventDefault();
            applyZoomToFit();
          }
          break;
        case '1':
          if (e.ctrlKey || e.metaKey) {
            e.preventDefault();
            applyZoomToPercent(100);
          }
          break;
        case 'a': case 'A':
          if (e.ctrlKey || e.metaKey) {
            e.preventDefault();
            // Only what this view lets you pick (not MEP's walls, nor hidden layers)
            globalDispatch({ type: 'SELECT', ids: selectAllInView(stateRef.current), exact: true });
          }
          break;
      }

      // Wall modify tools (J trim/extend to corner, E to reference, K split) — 2D only; X is Text
      if (!stateRef.current.readonly && !e.ctrlKey && !e.metaKey && !e.altKey && stateRef.current.viewMode === '2d'
          && (activeDiscipline === 'architecture' || activeDiscipline === 'structure')) {
        const modifyTool = MODIFY_TOOL_SHORTCUTS[e.key.toUpperCase()];
        if (modifyTool) enterModifyTool(globalDispatch, modifyTool);
      }

      // Drawing tool shortcuts: grids (G) in every discipline, the rest in their own
      if (!stateRef.current.readonly && !e.ctrlKey && !e.metaKey && !e.altKey) {
        const tableName = e.key.toUpperCase() === 'G' ? 'grid' : drawnBy(e.key, activeDiscipline);
        const tool = tableName && PLACEMENT_TO_TOOL[placementTypeForTable(tableName)];
        if (tool) {
          const start = () => startDrawing(globalDispatch, tool, tableName === 'grid' ? null : { tableName, discipline: activeDiscipline! });
          // In 3D it takes the view to the plan: not for the first letter of a two-letter shortcut
          if (stateRef.current.viewMode === '3d') {
            const at = pressedAt(e);
            if (!e.repeat) opening = setTimeout(() => { if (lastTwoLetter.at < at) start(); }, firstLetterWait(e.key, stateRef.current));
          } else start();
        }
      }
    };

    const handleKeyUp = (e: KeyboardEvent) => {
      if (e.key === ' ') {
        globalDispatch({ type: 'SET_SPACE_HELD', held: false });
        const tap = spaceTap;
        spaceTap = null;
        if (tap && !tap.panned && performance.now() - tap.at < 300 && !planCovered() && !stateRef.current.readonly) {
          const s = { ...stateRef.current, activeTool: tap.tool };
          if (!rotatePlacement(s, globalDispatch, e.shiftKey ? -1 : 1)) flipSelectedDoor(s, globalDispatch);
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keyup', handleKeyUp);
    window.addEventListener('pointerdown', onPointerDown, true);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
      window.removeEventListener('pointerdown', onPointerDown, true);
    };
  }, [globalDispatch, applyZoomBy, applyZoomToFit, applyZoomToPercent, zoomToSelection, unitsPerPx, activeDiscipline, stateRef, onToolKeyDown, nudge]);
}
