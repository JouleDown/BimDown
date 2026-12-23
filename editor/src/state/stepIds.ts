/**
 * Undo / redo after someone else changed the model: an element that comes back
 * while another one has taken its id gets a new id, and so do the references
 * to it, in this step and in those still to be taken before the one that made it.
 */
import type { EditCommand } from '../model/history.ts';
import { generateId, type TakenIds } from '../model/ids.ts';
import { parseLayer } from '../model/parse.ts';
import { isSameElement } from '../model/rebase.ts';
import { withRenamed } from '../model/refs.ts';
import { takenAnywhere, takenIds } from '../model/takenIds.ts';
import type { EditorState } from './editorTypes.ts';
import { levelElements, type ElementPatch } from './levelEdits.ts';

type Sides = { before: ElementPatch; after: ElementPatch };

/** The element changes of a step, per level. */
const sidesOf = (cmd: EditCommand): Map<string, Sides> => cmd.multi?.floors ?? new Map(cmd.levelId ? [[cmd.levelId, cmd]] : []);
const withSides = (cmd: EditCommand, levelId: string, sides: Sides): EditCommand =>
  (cmd.multi ? { ...cmd, multi: { ...cmd.multi, floors: new Map(cmd.multi.floors).set(levelId, sides) } } : { ...cmd, ...sides });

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
      for (const el of [...c.toGlobal ?? [], ...c.fromGlobal ?? []]) taken.add(el.id);
    }
    return generateId(table, taken);
  };
  const leaving = new Set((undo ? cmd.toGlobal : cmd.fromGlobal)?.map(el => el.id));
  const inGlobal = new Set(state.project.globalLayers.flatMap(l => parseLayer(l).map(el => el.id)).filter(id => !leaving.has(id)));

  // Back on a level
  for (const [levelId, sides] of sidesOf(cmd)) {
    const [from, to] = undo ? [sides.after, sides.before] : [sides.before, sides.after];
    const now = levelElements(state, levelId);
    const renamed = new Map<string, string>();
    for (const [id, el] of to) {
      if (!el || from.get(id) || el.tableName === 'grid') continue;
      const there = now.get(id);
      if (there ? isSameElement(there, el) : !inGlobal.has(id)) continue;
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
  const [was, is] = undo ? ['after', 'before'] as const : ['before', 'after'] as const;
  for (const el of (undo ? cmd.fromGlobal : cmd.toGlobal) ?? []) {
    if (leaving.has(el.id)) continue; // (edited there)
    const from = [...sidesOf(cmd)].find(([, s]) => s[was].get(el.id) && !s[is].get(el.id))?.[0];
    if (!takenAnywhere(state, from).has(el.id)) continue;
    const renamed = new Map([[el.id, free(el.tableName, takenAnywhere(state))]]);
    out[n] = undo ? { ...out[n]!, fromGlobal: out[n]!.fromGlobal!.map(g => withRenamed(g, renamed)) } : { ...out[n]!, toGlobal: out[n]!.toGlobal!.map(g => withRenamed(g, renamed)) };
    for (const [levelId, s] of sidesOf(out[n]!)) {
      const sides = { before: new Map(s.before), after: new Map(s.after) };
      for (const [id, now] of new Map([...levelElements(state, levelId), ...s[is]])) {
        const follows = now && id !== el.id && withRenamed(now, renamed);
        if (!follows || follows === now) continue;
        if (!sides[was].has(id)) sides[was].set(id, now);
        sides[is].set(id, follows);
      }
      out[n] = withSides(out[n]!, levelId, sides);
    }
    for (let i = n - 1; i >= 0; i--) {
      const { toGlobal, fromGlobal } = out[i]!;
      if (toGlobal || fromGlobal) out[i] = { ...out[i]!, toGlobal: toGlobal?.map(g => withRenamed(g, renamed)), fromGlobal: fromGlobal?.map(g => withRenamed(g, renamed)) };
      for (const [levelId, s] of sidesOf(out[i]!)) out[i] = withSides(out[i]!, levelId, { before: renameSide(s.before, renamed), after: renameSide(s.after, renamed) });
    }
  }
  return out;
}
