/**
 * Space bar while placing (Revit): turns the element being placed — a point
 * element with a `rotation` (furniture, fixtures, equipment, columns) by 90°,
 * a door its hinge to the other jamb (it opens to the side the pointer is on).
 * With one door selected it does the same to that door. A held space still pans (useCanvasKeyboard
 * tells a tap from a hold).
 */
import type { EditorAction, EditorState } from '../state/editorTypes.ts';
import { idOnLevel } from '../model/ids.ts';
import { getElementModule } from '../elements/registry.ts';

const otherHinge = (a: Record<string, string>) => (a.hinge_position === 'end' ? 'start' : 'end');

/** Space with one door selected: hinge it on the other jamb. */
export function flipSelectedDoor(state: Pick<EditorState, 'activeTool' | 'selectedIds' | 'document'>, dispatch: (a: EditorAction) => void): boolean {
  if (state.activeTool !== 'select' || state.selectedIds.size !== 1 || !state.document) return false;
  const id = idOnLevel([...state.selectedIds][0], state.document.levelId);
  const el = state.document.elements.get(id);
  if (el?.tableName !== 'door') return false;
  dispatch({ type: 'UPDATE_ATTRS', id, attrs: { hinge_position: otherHinge(el.attrs) } });
  return true;
}

/** Rotate / flip the placement in progress; false when the active tool has nothing to turn. */
export function rotatePlacement(state: Pick<EditorState, 'activeTool' | 'drawingTarget' | 'drawingAttrs'>, dispatch: (a: EditorAction) => void, dir: 1 | -1 = 1): boolean {
  const target = state.drawingTarget;
  if (!target) return false;
  const a = state.drawingAttrs;
  if (state.activeTool === 'draw_point') {
    const mod = getElementModule(target.tableName);
    if (!mod?.csvHeaders.includes('rotation')) return false;
    const rot = (parseFloat(a.rotation || '0') || 0) + 90 * dir;
    dispatch({ type: 'SET_DRAWING_ATTRS', attrs: { ...a, rotation: String(((rot % 360) + 360) % 360) } });
    return true;
  }
  if (state.activeTool === 'draw_hosted' && target.tableName === 'door') {
    dispatch({ type: 'SET_DRAWING_ATTRS', attrs: { ...a, hinge_position: otherHinge(a) } });
    return true;
  }
  return false;
}
