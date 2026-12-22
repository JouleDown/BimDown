import type { Dispatch } from 'react';
import type { EditorAction, EditorState, Tool } from '../state/editorTypes.ts';

/** Pick a drawing tool: nothing placed yet. */
export function startDrawing(dispatch: Dispatch<EditorAction>, tool: Tool, target: NonNullable<EditorState['drawingTarget']>): void {
  dispatch({ type: 'SET_TOOL', tool });
  dispatch({ type: 'SET_DRAWING_TARGET', target });
  dispatch({ type: 'SET_DRAWING_STATE', state: { points: [], cursor: null } });
}

/** The Wall tool, for a host app's "draw a wall" button. */
export function startWallTool(dispatch: Dispatch<EditorAction>): void {
  dispatch({ type: 'SET_DISCIPLINE', discipline: 'architecture' });
  startDrawing(dispatch, 'draw_line', { tableName: 'wall', discipline: 'architecture' });
}
