/**
 * Undo / redo after someone else changed the model: an element that comes back
 * while another one has taken its id gets a new id, and so do the references
 * to it, in this step and in those still to be taken before the one that made it.
 */
import type { CanonicalElement } from '../model/elements.ts';
import type { EditCommand } from '../model/history.ts';
import { generateId, type TakenIds } from '../model/ids.ts';
import { parseLayer } from '../model/parse.ts';
import { withRenamed } from '../model/refs.ts';
import { takenAnywhere, takenIds } from '../model/takenIds.ts';
import type { EditorState } from './editorTypes.ts';
import { levelElements, type ElementPatch } from './levelEdits.ts';

type Sides = { before: ElementPatch; after: ElementPatch };

/** The element changes of a step, per level. */
const sidesOf = (cmd: EditCommand): Map<string, Sides> => cmd.multi?.floors ?? new Map(cmd.levelId ? [[cmd.levelId, cmd]] : []);
const withSides = (cmd: EditCommand, levelId: string, sides: Sides): EditCommand =>
  (cmd.multi ? { ...cmd, multi: { ...cmd.multi, floors: new Map(cmd.multi.floors).set(levelId, sides) } } : { ...cmd, ...sides });

const ROWS = new Set(['model_group', 'circuit']);
/** The one that is there is the one that would come back: someone else restored it. */
function isSame(a: CanonicalElement, b: CanonicalElement): boolean {
  const place = (el: CanonicalElement) => {
    const { start, end, position, vertices } = el as unknown as Record<string, unknown>;
    return JSON.stringify([el.tableName, start, end, position, vertices, ROWS.has(el.tableName) && Object.entries(el.attrs).filter(([, v]) => v).sort()]);
  };
  return place(a) === place(b);
}

const renameSide = (side: ElementPatch, renamed: ReadonlyMap<string, string>): ElementPatch =>
  new Map([...side].map(([id, el]) => [renamed.get(id) ?? id, el && withRenamed(el, renamed)]));

/** `stack` with free ids for what its step `n` brings back. */
export function withFreeIds(state: EditorState, stack: EditCommand[], n: number, undo: boolean): EditCommand[] {
  const cmd = stack[n]!;
  if (!cmd.external || cmd.level || !state.project) return stack;
  const out = [...stack];
  // Not an id that any step still has in hand either
  const free = (table: string, taken: TakenIds, levelId?: string) => {
    for (const c of [...state.history.undoStack, ...state.history.redoStack]) {
      for (const [lv, { before }] of sidesOf(c)) if (!levelId || lv === levelId) for (const id of before.keys()) taken.add(id);
      for (const el of c.toGlobal ?? []) taken.add(el.id);
    }
    return generateId(table, taken);
  };
  const leaving = new Set(undo ? cmd.toGlobal?.map(el => el.id) : []);
  const inGlobal = new Set(state.project.globalLayers.flatMap(l => parseLayer(l).map(el => el.id)).filter(id => !leaving.has(id)));

  // Back on a level
  for (const [levelId, sides] of sidesOf(cmd)) {
    const [from, to] = undo ? [sides.after, sides.before] : [sides.before, sides.after];
    const now = levelElements(state, levelId);
    const renamed = new Map<string, string>();
    for (const [id, el] of to) {
      if (!el || from.get(id) || el.tableName === 'grid') continue;
      const there = now.get(id);
      if (there ? isSame(there, el) : !inGlobal.has(id)) continue;
      const taken = takenIds(state, levelId);
      for (const other of renamed.values()) taken.add(other);
      renamed.set(id, free(el.tableName, taken, levelId));
    }
    // (up to the step where each one appears or goes)
    for (let i = n; i >= 0 && renamed.size > 0; i--) {
      const s = sidesOf(out[i]!).get(levelId);
      if (!s) continue;
      out[i] = withSides(out[i]!, levelId, { before: renameSide(s.before, renamed), after: renameSide(s.after, renamed) });
      if (i < n) for (const id of [...renamed.keys()]) if (s.before.has(id) && !(undo ? s.before : s.after).get(id)) renamed.delete(id);
    }
  }

  // Back in global/
  for (const el of (undo ? undefined : cmd.toGlobal) ?? []) {
    const from = [...sidesOf(cmd)].find(([, s]) => s.before.get(el.id) && s.after.get(el.id) === null)?.[0];
    if (!takenAnywhere(state, from).has(el.id)) continue;
    const renamed = new Map([[el.id, free(el.tableName, takenAnywhere(state))]]);
    out[n] = { ...out[n]!, toGlobal: out[n]!.toGlobal!.map(g => withRenamed(g, renamed)) };
    for (const [levelId, s] of sidesOf(out[n]!)) {
      const before = new Map(s.before), after = new Map(s.after);
      for (const [id, now] of new Map([...levelElements(state, levelId), ...s.after])) {
        const follows = now && id !== el.id && withRenamed(now, renamed);
        if (!follows || follows === now) continue;
        if (!before.has(id)) before.set(id, now);
        after.set(id, follows);
      }
      out[n] = withSides(out[n]!, levelId, { before, after });
    }
    for (let i = n - 1; i >= 0; i--) {
      for (const [levelId, s] of sidesOf(out[i]!)) out[i] = withSides(out[i]!, levelId, { before: renameSide(s.before, renamed), after: renameSide(s.after, renamed) });
    }
  }
  return out;
}
