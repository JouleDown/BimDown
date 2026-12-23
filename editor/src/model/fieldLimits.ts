/** What a length field of the selected elements takes: its usual sizes, and for doors, windows and openings their own wall. */
import type { EditorState } from '../state/editorTypes.ts';
import type { ProjectUnit } from '../types.ts';
import type { CanonicalElement, LineElement } from './elements.ts';
import { wallLength } from '../geometry/wallJoins.ts';
import { spanHeight } from '../schedule/quantities.ts';
import { insertSill } from '../tools/insertFit.ts';
import { lengthLimitOf, type LengthLimit } from '../utils/lengthText.ts';

export function fieldLimit(key: string, tables: string[], elements: CanonicalElement[], state: Pick<EditorState, 'document' | 'project'>, unit: ProjectUnit): LengthLimit {
  // Piles only: any other foundation among them is as thick as it looks
  const foundationKind = elements.length > 0 && elements.every(el => el.attrs.kind === 'pile') ? 'pile' : undefined;
  let limit = tables.map(t => lengthLimitOf(t, key, unit, foundationKind)).reduce((a, b) => ((b.max ?? Infinity) < (a.max ?? Infinity) ? b : a));
  // (past an end of its wall it stops at the end: state/editorReducer.ts)
  if (key !== 'width' && key !== 'height') return key === 'position' ? {} : limit;
  const levels = state.project?.levels ?? [];
  const here = levels.find(l => l.id === state.document?.levelId);
  for (const el of elements) {
    const wall = el.hostId ? state.document?.elements.get(el.hostId) : undefined;
    if (!wall || (wall.geometry !== 'line' && wall.geometry !== 'spatial_line')) continue;
    const high = key === 'height' && here ? spanHeight(wall, here, levels) : undefined;
    const room = key !== 'height' ? wallLength(wall as LineElement)
      : high !== undefined && high > 0 ? high - Math.max(0, insertSill(el.tableName, el.attrs).sill) : Infinity;
    if (room > 0 && room < (limit.max ?? Infinity)) {
      limit = { ...limit, max: room, tooLarge: key === 'height' ? 'input.tooHighForWall' : 'input.tooLongForWall' };
    }
  }
  return limit;
}
