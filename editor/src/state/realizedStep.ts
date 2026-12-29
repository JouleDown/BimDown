/**
 * A step taken back (or done again) on a model others have changed leaves what
 * is theirs. What goes on the other stack is what it did do, from the model
 * before it to the model after it: the way back puts back that and no more.
 */
import { withGlobalHosts } from '../model/globalHosts.ts';
import type { EditCommand } from '../model/history.ts';
import { hostsOf } from '../model/rebaseInserts.ts';
import { isInsert } from '../model/seatInsert.ts';
import type { EditorState } from './editorTypes.ts';
import { globalElements } from './globalElements.ts';
import { levelElements, withGrids, type ElementPatch } from './levelEdits.ts';
import { realizedParts } from './projectParts.ts';
import { alike } from './sameValue.ts';

/** `cmd` with only what changed from `was` to `now`, the states around taking it; null when nothing did. */
export function realizedStep(cmd: EditCommand, was: EditorState, now: EditorState, undo: boolean): EditCommand | null {
  /** The two states as the sides of the command. */
  const [old, made] = undo ? [now, was] : [was, now];
  const levels = { before: old.project?.levels ?? [], after: made.project?.levels ?? [] };
  const sameLevels = alike(levels.before, levels.after);

  if (cmd.level) {
    const { before, after } = cmd.level, { levelId } = before;
    const came = levels.before.some(l => l.id === levelId) !== levels.after.some(l => l.id === levelId);
    if (came) return { ...cmd, level: { before: { ...before, levels: levels.before }, after: { ...after, levels: levels.after } } };
    if (sameLevels) return null;
    return { ...cmd, multi: undefined, toGlobal: undefined, fromGlobal: undefined, also: undefined, level: { before: { levels: levels.before, levelId }, after: { levels: levels.after, levelId } } };
  }

  const sides = (levelId: string, step: { before: ElementPatch; after: ElementPatch }) => {
    const a = withGrids(old, levelElements(old, levelId)), b = withGrids(made, levelElements(made, levelId));
    const before: ElementPatch = new Map(), after: ElementPatch = new Map();
    // (with the doors of others on its walls: turning a wall back does not by itself put one where it was)
    const theirs = [...a.values()].filter(el => isInsert(el) && el.hostId && (step.after.has(el.hostId) || step.before.has(el.hostId)) && b.has(el.id));
    for (const id of new Set([...step.after.keys(), ...step.before.keys(), ...theirs.map(el => el.id)])) {
      let x = a.get(id) ?? null, y = b.get(id) ?? null;
      // (grids are in the open document: with none open, as the step has them)
      if ((x ?? y)?.tableName === 'grid' && !(old.document && made.document)) [x, y] = [step.before.get(id) ?? null, step.after.get(id) ?? null];
      if (!alike(x, y)) { before.set(id, x); after.set(id, y); }
    }
    return { before, after };
  };
  const floors = cmd.multi && new Map([...cmd.multi.floors].map(([id, s]) => [id, sides(id, s)] as const).filter(([, s]) => s.after.size > 0));
  const own = cmd.levelId ? sides(cmd.levelId, cmd) : cmd;

  const ids = new Set([...cmd.toGlobal ?? [], ...cmd.fromGlobal ?? []].map(el => el.id));
  const [g, h] = ids.size > 0 ? [globalElements(old.project), globalElements(made.project)] : [new Map(), new Map()];
  const moved = [...ids].filter(id => !alike(g.get(id), h.get(id)));
  const fromGlobal = moved.flatMap(id => g.get(id) ?? []), toGlobal = moved.flatMap(id => h.get(id) ?? []);

  const { part, also } = realizedParts(cmd, old, made);
  const catalogs = cmd.types && { before: old.project?.types ?? cmd.types.before, after: made.project?.types ?? cmd.types.after };
  const types = catalogs && !alike(catalogs.before.types, catalogs.after.types) ? catalogs : undefined;
  const list = cmd.multi?.levels && !sameLevels ? levels : undefined;
  if (own.after.size === 0 && !floors?.size && moved.length === 0 && !part && !types && !list) return null;

  const hosts = cmd.levelId ? hostsOf(own, withGlobalHosts(was.project, cmd.levelId, levelElements(was, cmd.levelId))) : undefined;
  return {
    ...cmd, before: own.before, after: own.after, types, part, also,
    multi: floors && { floors, ...(list ? { levels: list } : {}) },
    toGlobal: toGlobal.length > 0 ? toGlobal : undefined, fromGlobal: fromGlobal.length > 0 ? fromGlobal : undefined,
    hosts: hosts?.size ? hosts : undefined,
  };
}
