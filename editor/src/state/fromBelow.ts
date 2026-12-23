/** The walls, columns, doors and windows of the storey below, for a level that is still empty. */
import type { Level } from '../types.ts';
import type { EditorState } from './editorTypes.ts';
import { copyToLevelsPatches, levelElements, projectNumbers, type LevelPatches } from './levelEdits.ts';

const TABLES = new Set(['wall', 'structure_wall', 'curtain_wall', 'column', 'structure_column']);

/** The next level down that has any, while the open level holds nothing. */
export function belowEmptyLevel(state: EditorState): { level: Level; ids: string[] } | null {
  const doc = state.document, levels = state.project?.levels ?? [];
  const open = levels.find(l => l.id === doc?.levelId);
  if (!doc || !open || doc.levelId !== state.currentLevel || [...doc.elements.values()].some(el => el.tableName !== 'grid')) return null;
  const below = levels.filter(l => l.elevation < open.elevation).sort((a, b) => b.elevation - a.elevation)[0];
  const ids = below ? [...levelElements(state, below.id).values()].filter(el => TABLES.has(el.tableName)).map(el => el.id) : [];
  return ids.length > 0 ? { level: below, ids } : null;
}

export function copyFromBelow(state: EditorState, { level, ids }: { level: Level; ids: string[] }): LevelPatches {
  return copyToLevelsPatches(state, levelElements(state, level.id), ids, level.id, [state.currentLevel], undefined, projectNumbers(state));
}
