/**
 * Multi-storey elements: the files of global/, their base and top (the one
 * thing edited on them here), and steps that move an element there or back.
 * One that no longer skips a level goes back to its base level with its id, so
 * what refers to it there still does.
 */
import { withHeight } from '../schedule/quantities.ts';
import { annotationPatches } from '../annotation/sync.ts';
import { isAnnotationTable } from '../annotation/model.ts';
import { spanTop, standsOnLevel } from '../geometry/verticalSpan.ts';
import type { CanonicalElement } from '../model/elements.ts';
import { pushCommand, type EditCommand } from '../model/history.ts';
import { generateId, toElementId, toSelectionId } from '../model/ids.ts';
import { parseLayer } from '../model/parse.ts';
import { isSameElement, isUntouched, rebaseStep } from '../model/rebase.ts';
import { REF_ATTRS, refsOf } from '../model/refs.ts';
import { serializeToGeoJson } from '../model/serialize.ts';
import { applyStairConsistency, stairsTouchedBy } from '../model/stairElements.ts';
import { takenAnywhere } from '../model/takenIds.ts';
import type { LayerData, Level, ProjectData } from '../types.ts';
import type { EditorState } from './editorTypes.ts';
import { applyLevelPatches, beforeOf, levelElements, multiLevelCommand, type ElementPatch, type LevelPatches } from './levelEdits.ts';

/** What can be edited on a multi-storey element. */
export const GLOBAL_SPAN_FIELDS: ReadonlySet<string> = new Set(['base_level_id', 'base_offset', 'top_level_id', 'top_offset', 'height']);

const byElevation = (levels: readonly Level[]) => [...levels].sort((a, b) => a.elevation - b.elevation);
const elevationsOf = (levels: readonly Level[]) => new Map(levels.map(l => [l.id, l.elevation]));

/** An element whose top skips a level (not the same or the next one up) stands on several: it belongs in global/. */
export function skipsLevels(el: CanonicalElement, baseId: string, levels: readonly Level[]): boolean {
  const sorted = byElevation(levels);
  const base = sorted.findIndex(l => l.id === baseId);
  return base >= 0 && sorted.findIndex(l => l.id === el.attrs.top_level_id) > base + 1;
}

/** The base level of a multi-storey element: the lowest one when it names none. */
export function globalBaseLevel(attrs: Record<string, string>, levels: readonly Level[]): Level | undefined {
  return levels.find(l => l.id === attrs.base_level_id) ?? byElevation(levels)[0];
}

export const globalElements = (project: ProjectData | null) => new Map((project?.globalLayers ?? []).flatMap(l => parseLayer(l)).map(el => [el.id, el]));

/** The project with an element put among the multi-storey ones of global/, or taken out (a layer left empty stays, to be saved as such). */
export function inGlobal(project: ProjectData, element: CanonicalElement, there: boolean): ProjectData {
  const globalLayers = [...project.globalLayers];
  const i = globalLayers.findIndex(l => l.tableName === element.tableName && l.discipline === element.discipline);
  const layer = globalLayers[i];
  const elements = (layer ? parseLayer(layer) : []).filter(el => el.id !== element.id);
  const csvRows = new Map(layer?.csvRows);
  if (there) { elements.push(element); csvRows.set(element.id, element.attrs); } else csvRows.delete(element.id);
  const next = { ...layer, tableName: element.tableName, discipline: element.discipline, geojsonContent: serializeToGeoJson(elements), csvRows } as LayerData;
  if (layer) globalLayers[i] = next; else globalLayers.push(next);
  return { ...project, globalLayers };
}

/** Elements taken out of global/ and put into it, to be saved. */
export function moveGlobal(state: EditorState, out: Iterable<CanonicalElement>, into: Iterable<CanonicalElement>): EditorState {
  if (!state.project) return state;
  const keys = new Set(state.lastMutation?.version === state.documentVersion ? state.lastMutation.keys : []);
  let project = state.project;
  for (const [elements, there] of [[out, false], [into, true]] as const) {
    for (const el of elements) { project = inGlobal(project, el, there); keys.add(`__global__/${el.tableName}`); }
  }
  const version = state.documentVersion + 1;
  return { ...state, project, documentVersion: version, lastMutation: { version, keys: [...keys] } };
}

/** What a step takes out of global/ and what it puts there; an element edited in place is on both sides. */
const sidesInGlobal = (cmd: EditCommand, undo: boolean) => (undo ? { from: cmd.toGlobal ?? [], to: cmd.fromGlobal ?? [] } : { from: cmd.fromGlobal ?? [], to: cmd.toGlobal ?? [] });

/** The part of a step that is in global/. */
export function stepGlobal(state: EditorState, cmd: EditCommand, undo: boolean): EditorState {
  const { from, to } = sidesInGlobal(cmd, undo);
  if (from.length + to.length === 0) return state;
  if (!cmd.external) return moveGlobal(state, from, to);
  const now = globalElements(state.project), map = (els: readonly CanonicalElement[]) => new Map(els.map(el => [el.id, el]));
  const out: CanonicalElement[] = [], into: CanonicalElement[] = [];
  for (const [id, el] of rebaseStep(now, map(from), map(to), isSameElement)) if (el) into.push(el); else out.push(now.get(id)!);
  return moveGlobal(state, out, into);
}

/** The levels where something sits on the element `id` of global/, other than those it stands on (`stays`). */
function heldOn(state: EditorState, id: string, stays: (levelId: string) => boolean): Level[] {
  return state.project!.levels.filter(l => {
    if (stays(l.id)) return false;
    const elements = levelElements(state, l.id);
    return !elements.has(id) && [...elements.values()].some(el => !isAnnotationTable(el.tableName) && (el.hostId === id || el.attrs.host_id === id));
  });
}

const standsOn = (el: CanonicalElement, levels: readonly Level[]) => {
  const elevations = elevationsOf(levels);
  return (levelId: string) => standsOnLevel(el.attrs, elevations.get(levelId) ?? 0, elevations);
};

/** A step without the moves to or from global/ of what others have replaced, moved or built on since: those stay as they are. */
export function withoutLost(state: EditorState, cmd: EditCommand, undo: boolean): EditCommand {
  // (a deleted level that comes back moves nothing)
  if (!cmd.external || !state.project || cmd.level || !(cmd.toGlobal || cmd.fromGlobal)) return cmd;
  const { from, to } = sidesInGlobal(cmd, undo);
  const now = globalElements(state.project);
  const floors = [...(cmd.multi?.floors ?? (cmd.levelId ? [[cmd.levelId, cmd] as const] : []))];
  /** Where a level holds the element on the side the step comes from or goes to. */
  const onLevel = (g: CanonicalElement, side: 'before' | 'after') => {
    const other = side === 'before' ? 'after' : 'before';
    for (const [levelId, s] of floors) for (const [id, el] of s[side]) if (el && !s[other].get(id) && isSameElement(el, g)) return { levelId, el };
    return null;
  };
  const lost = new Set<string>(), ids = new Set<string>();
  for (const g of from) {
    const cur = now.get(g.id), stays = to.find(el => el.id === g.id);
    const back = stays ? null : onLevel(g, undo ? 'before' : 'after');
    // (not onto a level that others have deleted: it would be gone)
    const kept = !!cur && (!back || state.project.levels.some(l => l.id === back.levelId)) && (stays ? true : isUntouched(cur, g, isSameElement))
      && heldOn(state, g.id, stays ? standsOn(stays, state.project.levels) : lv => lv === back?.levelId).length === 0;
    if (!kept) { lost.add(g.id); ids.add(g.id); if (back) ids.add(back.el.id); }
  }
  for (const g of to) {
    if (from.some(el => el.id === g.id)) continue;
    const was = onLevel(g, undo ? 'after' : 'before');
    const cur = was && levelElements(state, was.levelId).get(was.el.id);
    if (!cur || !isUntouched(cur, was.el, isSameElement)) { lost.add(g.id); ids.add(g.id); if (was) ids.add(was.el.id); }
  }
  if (lost.size === 0) return cmd;
  // Without them, and without what only follows them (their tags, a door's new host id)
  const refs = (el: CanonicalElement | null | undefined) => (el ? refsOf(el).filter(id => ids.has(id)).join() : '');
  const clean = (s: { before: ElementPatch; after: ElementPatch }) => {
    const keep = (id: string) => !ids.has(id) && refs(s.before.get(id)) === refs(s.after.get(id));
    return { before: new Map([...s.before].filter(([id]) => keep(id))), after: new Map([...s.after].filter(([id]) => keep(id))) };
  };
  const left = (els?: CanonicalElement[]) => els?.filter(el => !lost.has(el.id));
  const rest = { ...cmd, toGlobal: left(cmd.toGlobal), fromGlobal: left(cmd.fromGlobal) };
  return cmd.multi ? { ...rest, multi: { ...cmd.multi, floors: new Map(floors.map(([lv, s]) => [lv, clean(s)])) } } : { ...rest, ...clean(cmd) };
}

export interface Refusal { key: string; values?: Record<string, unknown> }

/** The base or top of multi-storey elements set, in one undo step; what cannot be done is left with a reason. */
export function editGlobalSpan(state: EditorState, selection: readonly string[], change: Record<string, string>): { next: EditorState; refused?: Refusal } {
  const levels = state.project!.levels, elevations = elevationsOf(levels);
  const patches: LevelPatches = new Map(), fromGlobal: CanonicalElement[] = [], toGlobal: CanonicalElement[] = [];
  const selectedIds = new Set(state.selectedIds);
  let next = state, refused: Refusal | undefined;
  for (const sid of selection) {
    const id = toElementId(sid), el = globalElements(next.project).get(id);
    if (!el) continue;
    const attrs = withHeight(el, change, globalBaseLevel(el.attrs, levels) ?? levels[0], levels);
    if (Object.keys(attrs).every(k => (el.attrs[k] ?? '') === attrs[k])) continue;
    const base = globalBaseLevel({ ...el.attrs, ...attrs }, levels);
    if (!base) continue;
    const edited = { ...el, attrs: { ...el.attrs, ...attrs, base_level_id: base.id } } as CanonicalElement;
    const top = spanTop(edited.attrs, base.elevation, elevations);
    if (top !== undefined && top <= base.elevation + (parseFloat(edited.attrs.base_offset ?? '') || 0) + 1e-6) { refused = { key: 'notice.topBelowBase' }; continue; }
    const stays = skipsLevels(edited, base.id, levels);
    const here = stays ? standsOn(edited, levels) : (levelId: string) => levelId === base.id;
    const held = heldOn(next, id, here);
    if (held.length > 0) { refused = { key: 'notice.spanHeld', values: { levels: held } }; continue; }

    const step: LevelPatches = new Map();
    // On the levels it leaves, tags go and what else refers to it lets go of it
    for (const l of levels) {
      if (here(l.id)) continue;
      const elements = levelElements(next, l.id);
      if (elements.has(id)) continue;
      const without = new Map([...elements].map(([k, e]) => [k, (e.attrs.boundary_walls ?? '').split(';').includes(id) ? { ...e, attrs: { ...e.attrs, boundary_walls: '' } } : e]));
      const patch: ElementPatch = annotationPatches(without, new Map([[id, el]]), new Map([[id, null]]), new Map(elements).set(id, el));
      for (const [k, e] of without) if (e !== elements.get(k)) patch.set(k, e);
      if (patch.size > 0) step.set(l.id, patch);
    }
    if (stays) toGlobal.push(edited);
    else {
      const there = levelElements(next, base.id);
      const own = { ...edited, id: there.has(id) ? generateId(el.tableName, takenAnywhere(next)) : id, attrs: { ...edited.attrs } } as CanonicalElement;
      delete own.attrs.base_level_id;
      if ('id' in own.attrs) own.attrs.id = own.id;
      // (what it belonged to or was attached to on another level is not there)
      const known = globalElements(next.project);
      for (const k of REF_ATTRS) if (own.attrs[k] && refsOf({ attrs: { [k]: own.attrs[k] } }).some(ref => !there.has(ref) && !known.has(ref))) own.attrs[k] = '';
      const all = new Map(there).set(own.id, own), patch: ElementPatch = new Map([[own.id, own]]);
      for (const k of applyStairConsistency(all, stairsTouchedBy([own]), levels, base.id)) patch.set(k, all.get(k) ?? null);
      step.set(base.id, patch);
      if (selectedIds.delete(`global:${id}`)) selectedIds.add(toSelectionId(base.id, own.id));
    }
    fromGlobal.push(el);
    next = moveGlobal(applyLevelPatches(next, step), [el], stays ? [edited] : []);
    for (const [lv, p] of step) patches.set(lv, new Map([...(patches.get(lv) ?? []), ...p]));
  }
  if (fromGlobal.length === 0) return { next: state, refused };
  const cmd: EditCommand = { ...multiLevelCommand('Update properties', beforeOf(state, patches), patches), fromGlobal, toGlobal };
  const visibleLayers = new Set(next.visibleLayers);
  for (const el of fromGlobal) visibleLayers.add(`${el.discipline}/${el.tableName}`);
  return { next: { ...next, selectedIds, visibleLayers, history: pushCommand(state.history, cmd) }, refused };
}
