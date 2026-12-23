/**
 * What a deleted level leaves behind: elements whose bottom or top was
 * measured from it (walls over several storeys, shafts, walls and columns of
 * the level below …) are measured from the level next to it from then on, and
 * stay where they are and as high as they are.
 */
import { globalBaseElevation, levelAbove, spanTop } from '../geometry/verticalSpan.ts';
import { isShaft } from '../model/crossLevel.ts';
import type { CanonicalElement } from '../model/elements.ts';
import { globalElementBase } from '../model/globalHosts.ts';
import type { EditCommand } from '../model/history.ts';
import { isVerticalSpanTable } from '../model/tableRegistry.ts';
import type { Level } from '../types.ts';
import type { EditorState } from './editorTypes.ts';
import { globalElements, moveGlobal, stepGlobal } from './globalElements.ts';
import { applyLevelPatches, levelElements, multiLevelCommand, stepPatch, type LevelPatches } from './levelEdits.ts';

const num = (v: string | undefined) => parseFloat(v ?? '') || 0;
const same = (a: number | undefined, b: number | undefined) => a === b || (a !== undefined && b !== undefined && Math.abs(a - b) < 1e-6);
const offset = (v: number) => (Math.abs(v) < 1e-6 ? '' : String(Math.round(v * 1e6) / 1e6));
const elevationsOf = (levels: readonly Level[]) => new Map(levels.map(l => [l.id, l.elevation]));

/** The level next to elevation `z`: the one above it (below `max`), else the one below. */
function nextTo(z: number, levels: readonly Level[], max = Infinity): Level | undefined {
  const above = levels.filter(l => l.elevation > z && l.elevation < max), below = levels.filter(l => l.elevation <= z);
  return above.length > 0 ? above.reduce((a, b) => (b.elevation < a.elevation ? b : a)) : below.length > 0 ? below.reduce((a, b) => (b.elevation > a.elevation ? b : a)) : undefined;
}

/** `el` in the same place without the level `gone`; `home`: its own level, null for one of global/. Itself when nothing changes. */
function without(el: CanonicalElement, home: Level | null, gone: Level, levels: readonly Level[], left: readonly Level[]): CanonicalElement {
  const was = elevationsOf(levels), now = elevationsOf(left);
  const span = isVerticalSpanTable(el.tableName);
  const attrs: Record<string, string> = {};
  const base = home?.elevation ?? globalBaseElevation(el.attrs, was) ?? 0;
  const top = span || (isShaft(el) && was.has(el.attrs.top_level_id!)) ? spanTop(el.attrs, base, was) : undefined;
  let newBase = base;
  if (!home && (el.attrs.base_level_id === gone.id || !same(base, globalBaseElevation(el.attrs, now)))) {
    const to = (nextTo(base, left, top) ?? nextTo(base, left))!;
    if (span) { attrs.base_level_id = to.id; newBase = to.elevation; attrs.base_offset = offset(num(el.attrs.base_offset) + base - newBase); }
    // (one that can't name a base level is measured from the lowest)
    else if (!same(globalElementBase(el, was), globalElementBase(el, now))) attrs.base_offset = offset(num(el.attrs.base_offset) + globalElementBase(el, was) - globalElementBase(el, now));
  }
  if (top !== undefined && (el.attrs.top_level_id === gone.id || !same(top, spanTop({ ...el.attrs, ...attrs }, newBase, now)))) {
    const to = nextTo(top - num(el.attrs.top_offset), left)!;
    attrs.top_level_id = to.id;
    attrs.top_offset = offset(top - to.elevation);
  }
  // A stair repeated on every storey up to here ends at the level below
  if (el.attrs.multistory_top_level_id === gone.id) {
    const to = left.filter(l => l.elevation < gone.elevation && l.elevation > base + 1e-6).sort((a, b) => b.elevation - a.elevation)[0];
    attrs.multistory_top_level_id = to && to.elevation > (levelAbove(base, now.values()) ?? Infinity) + 1e-6 ? to.id : '';
  }
  return Object.keys(attrs).length > 0 ? { ...el, attrs: { ...el.attrs, ...attrs } } as CanonicalElement : el;
}

interface Kept { before: LevelPatches; after: LevelPatches; fromGlobal: CanonicalElement[]; toGlobal: CanonicalElement[]; /** Elements measured from another level now. */ count: number; /** Repeated stairs that end lower. */ stairs: number }

/** Everything outside the level `id` that has to change for its deletion to move nothing. */
export function keptWithout(state: EditorState, id: string): Kept {
  const kept: Kept = { before: new Map(), after: new Map(), fromGlobal: [], toGlobal: [], count: 0, stairs: 0 };
  const levels = state.project?.levels ?? [], gone = levels.find(l => l.id === id), left = levels.filter(l => l.id !== id);
  if (!gone || left.length === 0) return kept;
  const changed = (el: CanonicalElement, home: Level | null) => {
    const next = without(el, home, gone, levels, left);
    if (next === el) return null;
    const shorter = el.attrs.multistory_top_level_id !== next.attrs.multistory_top_level_id;
    if (shorter) kept.stairs++;
    if (['base_level_id', 'base_offset', 'top_level_id', 'top_offset'].some(k => el.attrs[k] !== next.attrs[k])) kept.count++;
    return next;
  };
  for (const el of globalElements(state.project).values()) {
    const next = changed(el, null);
    if (next) { kept.fromGlobal.push(el); kept.toGlobal.push(next); }
  }
  for (const home of left) {
    for (const el of levelElements(state, home.id).values()) {
      const next = changed(el, home);
      if (!next) continue;
      for (const [side, value] of [[kept.before, el], [kept.after, next]] as const) side.set(home.id, new Map(side.get(home.id)).set(el.id, value));
    }
  }
  return kept;
}

/** A level's deletion with what it changes elsewhere; `next`: the state with the level gone. */
export function withKept(next: EditorState, cmd: EditCommand, kept: Kept): { next: EditorState; cmd: EditCommand } {
  const { multi: _m, toGlobal: _t, fromGlobal: _f, ...rest } = cmd;
  let out = next, step: EditCommand = rest;
  if (kept.after.size > 0) { out = applyLevelPatches(out, kept.after); step = { ...step, multi: multiLevelCommand('', kept.before, kept.after).multi }; }
  if (kept.toGlobal.length > 0) { out = moveGlobal(out, kept.fromGlobal, kept.toGlobal); step = { ...step, fromGlobal: kept.fromGlobal, toGlobal: kept.toGlobal }; }
  return { next: out, cmd: step };
}

/** The level is back: so is what was measured from it. */
export function undoKept(state: EditorState, cmd: EditCommand): EditorState {
  const patches: LevelPatches = new Map([...cmd.multi?.floors ?? []].map(([lv, p]) => [lv, stepPatch(state, cmd, lv, p.after, p.before)]));
  return stepGlobal(patches.size > 0 ? applyLevelPatches(state, patches) : state, cmd, true);
}

/** Whether something outside the level names it as its base or top. */
export function isNamed(state: EditorState, id: string): boolean {
  const names = (el: CanonicalElement) => [el.attrs.base_level_id, el.attrs.top_level_id, el.attrs.multistory_top_level_id].includes(id);
  return [...globalElements(state.project).values()].some(names)
    || !!state.project?.levels.some(l => l.id !== id && [...levelElements(state, l.id).values()].some(names));
}
