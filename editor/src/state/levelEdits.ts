/**
 * Edits that span levels: copy to levels, paste aligned to selected levels,
 * duplicate level, level elevation changes, group edits propagated to every
 * level. One undo step each.
 *
 * The open level lives in `state.document`, every other level in
 * `project.floors` (layers of GeoJSON + CSV rows). An edit is a per-level
 * element patch (id → element | null) plus, optionally, the new level list;
 * the history keeps the per-level before/after patches, so undoing after
 * other levels were edited in between only reverts what this edit touched.
 *
 * Level elevation rule: elements belong to their level. Everything a level
 * holds moves with it (base offsets, level-relative spatial Z in the editor);
 * only the absolute Z the spec stores in spatial GeoJSON (beams, ducts,
 * pipes, stairs, equipment, …) is rewritten. Editing an elevation can also
 * shift every higher level by the same amount (storey heights above kept).
 * Global (multi-storey) elements keep their absolute coordinates.
 */
import { takenIds } from '../model/takenIds.ts';
import { insertCenter, isInsert, seatInsert, seatLoose, type Missed } from '../model/seatInsert.ts';
import type { EditorState } from './editorTypes.ts';
import type { CanonicalElement, LineElement } from '../model/elements.ts';
import { metre } from '../annotation/geometry.ts';
import { resolveHostedGeometry } from '../geometry/hosted.ts';
import type { FloorData, LayerData, Level } from '../types.ts';
import type { EditCommand } from '../model/history.ts';
import { isSameElement, isUntouched, near, rebaseList, rebaseStep, stepOn } from '../model/rebase.ts';
import { stripTypeAttrs } from '../model/types/catalog.ts';
import { attachTarget, wallStrip } from '../geometry/attach.ts';
import { buildCrossLevelIndex } from '../model/crossLevel.ts';
import { rebaseInserts } from '../model/rebaseInserts.ts';
import { withRenamed } from '../model/refs.ts';
import { withoutStacked } from '../model/stacked.ts';
import { parseLevelLayers, withGlobalHosts } from '../model/globalHosts.ts';
import { isRowThere, rowsLeft } from './projectParts.ts';
import { groupByLayer, serializeToGeoJson } from '../model/serialize.ts';
import { addNumbers, cloneElements, expandCopySet, levelNumberBase, retargetLevelAttrs, RENUMBER_TABLES, type NumberBlocked, type NumberPool } from '../model/copySet.ts';
import { isVerticalSpanTable } from '../model/tableRegistry.ts';
import { nearestPointOnSegment } from '../utils/snap.ts';
import type { ProjectData } from '../types.ts';
import type { DocumentState } from '../model/document.ts';
import { elementsToGrids } from '../utils/gridBridge.ts';
import { freeId } from '../model/freeId.ts';

export type ElementPatch = Map<string, CanonicalElement | null>;

/** Slabs whose function a copy to the top level may turn into roof. */
export const FLOOR_SLAB_TABLES = new Set(['slab', 'structure_slab']);
export type LevelPatches = Map<string, ElementPatch>;

export interface MultiLevelEdit {
  floors: Map<string, { before: ElementPatch; after: ElementPatch }>;
  levels?: { before: Level[]; after: Level[] };
}

/** Files to rewrite on levels other than the open one: an append-only log
 *  (EditorShell persists the entries newer than the last one it handled). */
export interface FloorWrites {
  seq: number;
  writes: { seq: number; levelId: string; keys: string[] }[];
}

/** Tables whose GeoJSON carries absolute Z (rewritten when the level elevation changes). */
export const SPATIAL_Z_TABLES = new Set([
  'stair', 'stair_run', 'ramp', 'railing', 'beam', 'brace',
  'duct', 'pipe', 'cable_tray', 'conduit',
  'equipment', 'terminal', 'mep_node',
]);

/** Ids of the levels there are, and of those an undo or redo can bring back. */
function levelIdsEver({ project, history }: Pick<EditorState, 'project' | 'history'>): Set<string> {
  const lists = [...history.undoStack, ...history.redoStack].flatMap(c => [c.level?.before.levels, c.level?.after.levels, c.multi?.levels?.before, c.multi?.levels?.after]);
  return new Set([project?.levels, ...lists].flatMap(ls => (ls ?? []).map(l => l.id)));
}

/**
 * For a new level: the lowest number no level has, and an id that no deleted
 * level had either. Undo would bring that one back under the same id, and its
 * files into the new level's folder.
 */
export function freeLevelId(state: Pick<EditorState, 'project' | 'history'>): { id: string; n: number } {
  const now = new Set((state.project?.levels ?? []).map(l => l.id)), had = levelIdsEver(state);
  let n = 1;
  // (`lv-3k4`: model/freeId.ts)
  const taken = new Set([...now].map(id => /^lv-(\d+)/.exec(id)?.[1]));
  while (taken.has(String(n))) n++;
  return { id: freeId('lv', had), n };
}

/** The same for several new levels at once; `used`: the numbers taken. */
export function freeLevelIds(state: Pick<EditorState, 'project' | 'history'>, count: number, used: ReadonlySet<string>): { ids: string[]; numbers: string[] } {
  const had = levelIdsEver(state);
  const ids: string[] = [], numbers: string[] = [];
  while (ids.length < count) { ids.push(freeId('lv', had)); had.add(ids.at(-1)!); }
  for (let n = 1; numbers.length < count; n++) if (!used.has(String(n))) numbers.push(String(n));
  return { ids, numbers };
}

/** Elements of a level (the open level from the live document; grids excluded). */
export function levelElements(state: EditorState, levelId: string): Map<string, CanonicalElement> {
  const doc = state.document;
  if (doc && doc.levelId === levelId) {
    const m = new Map<string, CanonicalElement>();
    for (const el of doc.elements.values()) if (el.tableName !== 'grid') m.set(el.id, el);
    return m;
  }
  const floor = state.project?.floors.get(levelId);
  const m = new Map<string, CanonicalElement>();
  if (floor) for (const el of parseLevelLayers(state.project, floor.layers)) m.set(el.id, el);
  return m;
}

/** A level's elements with the project's grids, which every open document holds. */
export function withGrids(state: EditorState, elements: Map<string, CanonicalElement>): Map<string, CanonicalElement> {
  for (const el of state.document?.elements.values() ?? []) if (el.tableName === 'grid') elements.set(el.id, el);
  return elements;
}

/** Grids belong to no level: their part of a patch goes to the open document, whichever level it holds. */
function gridsToDocument(state: EditorState, patches: LevelPatches): LevelPatches {
  const doc = state.document;
  if (!doc) return patches;
  const isGrid = (id: string, el: CanonicalElement | null) => (el ?? doc.elements.get(id))?.tableName === 'grid';
  let out: LevelPatches | null = null;
  for (const [levelId, patch] of patches) {
    if (levelId === doc.levelId) continue;
    const grids = [...patch].filter(([id, el]) => isGrid(id, el));
    if (grids.length === 0) continue;
    out ??= new Map(patches);
    out.set(levelId, new Map([...patch].filter(([id, el]) => !isGrid(id, el))));
    out.set(doc.levelId, new Map([...(out.get(doc.levelId) ?? []), ...grids]));
  }
  return out ?? patches;
}

/** Room, door and window numbers in use across the project (the open level from the live document). */
export function projectNumbers(s: { project: ProjectData | null; document: DocumentState | null }): NumberPool {
  const pool: NumberPool = new Map();
  const open = s.document?.levelId;
  if (s.document) addNumbers(pool, [...s.document.elements.values()].map(e => ({ tableName: e.tableName, number: e.attrs.number, door_numbers: e.attrs.door_numbers })));
  const layers = [...[...(s.project?.floors ?? [])].filter(([levelId]) => levelId !== open).flatMap(([, f]) => f.layers), ...(s.project?.globalLayers ?? [])];
  for (const layer of layers) {
    if (!RENUMBER_TABLES.has(layer.tableName) && layer.tableName !== 'curtain_wall') continue;
    addNumbers(pool, [...layer.csvRows.values()].map(r => ({ tableName: layer.tableName, number: r.number, door_numbers: r.door_numbers })));
  }
  return pool;
}

/** The level a door, window or room number is used on; undefined in global/ or nowhere. */
export function levelOfNumber(s: EditorState, { table, number }: NumberBlocked): Level | undefined {
  return s.project?.levels.find(l => [...levelElements(s, l.id).values()].some(e => (e.tableName === table && e.attrs.number?.trim() === number)
    || (table === 'door' && e.tableName === 'curtain_wall' && !!e.attrs.door_numbers?.split(';').some(n => n.trim() === number))));
}

export function floorFromElements(levelId: string, levelName: string, elements: Iterable<CanonicalElement>): FloorData {
  const layers: LayerData[] = [];
  for (const [key, els] of groupByLayer([...elements].filter(e => e.tableName !== 'grid'))) {
    const [discipline, tableName] = key.split('/');
    layers.push({ tableName, discipline, geojsonContent: serializeToGeoJson(els), csvRows: new Map(els.map(e => [e.id, e.attrs])) });
  }
  return { levelId, levelName, layers };
}

const layerKey = (el: CanonicalElement) => `${el.discipline}/${el.tableName}`;

/** Layer keys of a level whose GeoJSON holds absolute Z. */
function spatialKeys(state: EditorState, levelId: string): string[] {
  const keys = new Set<string>();
  const doc = state.document;
  if (doc && doc.levelId === levelId) {
    for (const el of doc.elements.values()) if (SPATIAL_Z_TABLES.has(el.tableName)) keys.add(layerKey(el));
  } else {
    for (const l of state.project?.floors.get(levelId)?.layers ?? []) {
      if (SPATIAL_Z_TABLES.has(l.tableName)) keys.add(`${l.discipline}/${l.tableName}`);
    }
  }
  return [...keys];
}

/**
 * Put patches (and a level list) into the state. Returns the new state; the
 * open level's changes bump the document version (auto-save), other levels'
 * changed layers are queued in `floorWrites`.
 */
export function applyLevelPatches(state: EditorState, patches: LevelPatches, levels?: Level[]): EditorState {
  if (!state.project) return state;
  const project = { ...state.project, floors: new Map(state.project.floors) };
  const writes = new Map<string, Set<string>>();
  const addWrite = (levelId: string, keys: Iterable<string>) => {
    const s = writes.get(levelId) ?? new Set<string>();
    for (const k of keys) s.add(k);
    writes.set(levelId, s);
  };
  let next: EditorState = state;
  let docKeys: Set<string> | null = null;
  let document = state.document;

  const prevLevels = state.project.levels;
  const nextLevels = levels ? [...levels].sort((a, b) => a.elevation - b.elevation) : prevLevels;
  const exists = new Set(nextLevels.map(l => l.id));

  for (const [levelId, patch] of gridsToDocument(state, patches)) {
    if (!exists.has(levelId) || patch.size === 0) continue;
    if (document && document.levelId === levelId) {
      const elements = new Map(document.elements);
      docKeys ??= new Set();
      for (const [id, el] of patch) {
        const old = elements.get(id);
        if (old) docKeys.add(layerKey(old));
        if (el) { elements.set(id, el); docKeys.add(layerKey(el)); } else elements.delete(id);
      }
      document = { ...document, elements };
      // The layer panel reads the level's layers: keep them in step
      const levelName = nextLevels.find(l => l.id === levelId)?.name || levelId;
      const floor = project.floors.get(levelId) ?? { levelId, levelName, layers: [] };
      const keys = docKeys;
      const rebuilt = floorFromElements(levelId, levelName, [...elements.values()].filter(el => keys.has(layerKey(el))));
      project.floors.set(levelId, {
        ...floor,
        layers: [...floor.layers.filter(l => !keys.has(`${l.discipline}/${l.tableName}`)), ...rebuilt.layers],
      });
      continue;
    }
    const levelName = nextLevels.find(l => l.id === levelId)?.name || levelId;
    const floor = project.floors.get(levelId) ?? { levelId, levelName, layers: [] };
    const elements = new Map<string, CanonicalElement>();
    for (const el of parseLevelLayers(project, floor.layers)) elements.set(el.id, el);
    const keys = new Set<string>();
    for (const [id, el] of patch) {
      const old = elements.get(id);
      if (old) keys.add(layerKey(old));
      if (el) { elements.set(id, el); keys.add(layerKey(el)); } else elements.delete(id);
    }
    // Layers this edit didn't touch keep their exact content.
    const rebuilt = floorFromElements(levelId, levelName, [...elements.values()].filter(el => keys.has(layerKey(el))));
    const untouched = floor.layers.filter(l => !keys.has(`${l.discipline}/${l.tableName}`));
    project.floors.set(levelId, { ...floor, levelName, layers: [...untouched, ...rebuilt.layers] });
    addWrite(levelId, keys);
  }

  // Elevation changes: absolute Z in spatial GeoJSON follows the level
  if (levels) {
    const before = new Map(prevLevels.map(l => [l.id, l.elevation]));
    for (const l of nextLevels) {
      const was = before.get(l.id);
      if (was === undefined || was === l.elevation) continue;
      const keys = spatialKeys({ ...state, document }, l.id);
      if (document && document.levelId === l.id) { docKeys ??= new Set(); keys.forEach(k => docKeys!.add(k)); }
      else if (keys.length) addWrite(l.id, keys);
    }
    for (const l of prevLevels) if (!exists.has(l.id)) project.floors.delete(l.id);
    project.levels = nextLevels;
    for (const l of nextLevels) {
      const f = project.floors.get(l.id);
      if (f && f.levelName !== l.name) project.floors.set(l.id, { ...f, levelName: l.name });
    }
  }

  next = { ...next, project, document };
  if (docKeys && document) {
    const version = state.documentVersion + 1;
    next = { ...next, documentVersion: version, lastMutation: { version, keys: [...docKeys] } };
  }
  if (writes.size > 0) {
    let seq = state.floorWrites?.seq ?? 0;
    const log = [...(state.floorWrites?.writes ?? []), ...[...writes].map(([levelId, keys]) => ({ seq: ++seq, levelId, keys: [...keys] }))];
    next = { ...next, floorWrites: { seq, writes: log.slice(-200) } };
  }
  return next;
}

/** Before-state of `patches`: the current element (or null) for every patched id. */
export function beforeOf(state: EditorState, patches: LevelPatches): LevelPatches {
  const out: LevelPatches = new Map();
  for (const [levelId, patch] of patches) {
    const current = withGrids(state, levelElements(state, levelId));
    const b: ElementPatch = new Map();
    for (const id of patch.keys()) b.set(id, current.get(id) ?? null);
    out.set(levelId, b);
  }
  return out;
}

/** Build the history command of a multi-level edit. */
export function multiLevelCommand(description: string, before: LevelPatches, after: LevelPatches, levels?: { before: Level[]; after: Level[] }): EditCommand {
  const floors = new Map<string, { before: ElementPatch; after: ElementPatch }>();
  for (const [levelId, a] of after) floors.set(levelId, { before: before.get(levelId) ?? new Map(), after: a });
  return { description, before: new Map(), after: new Map(), multi: { floors, ...(levels ? { levels } : {}) } };
}

/** Whether a value of an element is its type's. */
const followsType = (state: EditorState) => (el: CanonicalElement, key: string) => !!el.attrs[key] && !stripTypeAttrs(el.tableName, el.attrs, state.project?.types)[key];

/** The step from one side of `cmd` to the other as a patch on the elements of a level as they are now. */
export function stepPatch(state: EditorState, cmd: EditCommand, levelId: string, from: ElementPatch, to: ElementPatch): ElementPatch {
  if (!cmd.external) return to;
  const now = withGrids(state, levelElements(state, levelId));
  const patch = rebaseStep(now, from, to, isSameElement, { follows: followsType(state) });
  keepJoined(patch, now, from, to);
  rebaseInserts(patch, withGlobalHosts(state.project, levelId, now), from, to, cmd.hosts);
  const moved = [...cmd.toGlobal ?? [], ...cmd.fromGlobal ?? []];
  if (moved.length > 0) {
    // A wall goes to global/ or comes back, maybe under another id: what others put on it since goes with it
    const renamed = new Map<string, string>();
    for (const g of moved) {
      for (const el of [...from.values(), ...to.values()]) {
        if (el && el.id !== g.id && !(from.get(el.id) && to.get(el.id)) && isSameElement(el, g)) renamed.set(...(to.get(el.id) ? [g.id, el.id] : [el.id, g.id]) as [string, string]);
      }
    }
    for (const el of now.values()) {
      const cur = patch.get(el.id) === undefined ? el : patch.get(el.id)!;
      const next = cur && withRenamed(cur, renamed);
      if (next !== cur && !renamed.has(el.id)) patch.set(el.id, next);
    }
  } else {
    // A wall that someone else's door stands on stays with it
    for (let held = true; held;) {
      held = false;
      for (const el of now.values()) if (el.hostId && patch.get(el.id) !== null && patch.get(el.hostId) === null) held = patch.delete(el.hostId);
    }
  }
  // A door that comes back: on its wall, when that is still where it was, else on the wall there now
  const back = [...patch.values()].filter((el): el is LineElement => isInsert(el) && !now.has(el.id));
  if (back.length === 0) return patch;
  const there = new Map(now);
  for (const [id, el] of patch) if (el && !(isInsert(el) && !now.has(id))) there.set(id, el); else there.delete(id);
  const gone = new Set<string>();
  for (const el of back) {
    const hosts = withGlobalHosts(state.project, levelId, there);
    const wall = hosts.get(el.hostId ?? '');
    const at = wall?.geometry === 'line' && resolveHostedGeometry(wall, el.locationParam ?? 0, parseFloat(el.attrs.width ?? '') || 0.9 * metre());
    if (!at || Math.hypot(at.start.x - el.start.x, at.start.y - el.start.y) + Math.hypot(at.end.x - el.end.x, at.end.y - el.end.y) > 0.01 * metre()) {
      const seat = seatInsert(el, insertCenter(el), hosts, 0);
      if ('missed' in seat) { patch.delete(el.id); gone.add(el.id); continue; }
      patch.set(el.id, seat.el);
    }
    there.set(el.id, patch.get(el.id)!);
  }
  for (const [id, el] of patch) if (el && !now.has(id) && gone.has(el.attrs.host_id ?? '')) patch.delete(id);
  return patch;
}

/**
 * Walls stay joined: one that `patch` would take off the end or the side of
 * another of the step, which stays where others have put it, stays with it,
 * and so does the floor along them.
 */
function keepJoined(patch: ElementPatch, now: ReadonlyMap<string, CanonicalElement>, from: ElementPatch, to: ElementPatch): void {
  const line = (el: CanonicalElement | null | undefined) => (el?.geometry === 'line' && !el.hostId ? el : undefined);
  const walls = [...from.keys()].flatMap(id => { const [a, b, cur] = [line(from.get(id)), line(to.get(id)), line(now.get(id))]; return a && b && cur ? [{ id, b, cur }] : []; });
  const is = (w: { id: string; cur: LineElement }) => line(patch.get(w.id)) ?? w.cur;
  const atEnd = (p: LineElement['start'], w: LineElement) => near(p, w.start) || near(p, w.end);
  const on = (p: LineElement['start'], { start: a, end: b }: LineElement) => p.x > Math.min(a.x, b.x) - 0.01 && p.x < Math.max(a.x, b.x) + 0.01 && p.y > Math.min(a.y, b.y) - 0.01 && p.y < Math.max(a.y, b.y) + 0.01 && near(p, nearestPointOnSegment(p, a, b));
  // (each end with the walls it is on, before and after)
  const joints = new Map(walls.filter(w => patch.get(w.id)).map(w => [w.id, (['start', 'end'] as const).flatMap(e => walls.flatMap(o => (o === w || !on(w.cur[e], o.cur) || !on(w.b[e], o.b) ? [] : [{ e, o, at: atEnd(w.cur[e], o.cur) && atEnd(w.b[e], o.b) ? atEnd : on }])))]));
  const held = new Set<string>();
  for (let again = true; again;) {
    again = false;
    for (const w of walls) {
      const next = is(w);
      if (near([next.start, next.end], [w.cur.start, w.cur.end])) continue;
      if (!joints.get(w.id)?.some(({ e, o, at }) => !at(next[e], is(o)))) continue;
      const stays: LineElement = { ...next, start: w.cur.start, end: w.cur.end, arc: w.cur.arc };
      if (near(stays, w.cur)) patch.delete(w.id); else patch.set(w.id, stays);
      held.add(w.id);
      again = true;
    }
  }
  for (const [id, el] of patch) if (el?.attrs.boundary_walls?.split(';').some(w => held.has(w)) && from.get(id) && near(from.get(id)!.attrs, to.get(id)?.attrs)) patch.delete(id);
}

/** The wall a step moved whose corner with `a` it took along, when that end is all it changed of `a`. */
function joinedTo(a: CanonicalElement, b: CanonicalElement, from: ElementPatch, to: ElementPatch): CanonicalElement | undefined {
  if (a.geometry !== 'line' || b.geometry !== 'line' || a.hostId || !near(a.attrs, b.attrs)) return undefined;
  const ends = (['start', 'end'] as const).filter(e => !near(a[e], b[e]));
  const old = ends.length === 1 ? a[ends[0]] : null;
  return old ? [...from.values()].find(w => {
    const v = w && w !== a && to.get(w.id);
    return !!v && !w.hostId && w.geometry === 'line' && v.geometry === 'line' && !near(w.start, v.start) && !near(w.end, v.end) && near(old, nearestPointOnSegment(old, w.start, w.end));
  }) ?? undefined : undefined;
}

/** Whether a step `a` → `b` changed an element only because of another it changed: what is on a wall, a floor along it, a wall joined to it. */
function goesAlong(a: CanonicalElement, b: CanonicalElement, from: ElementPatch, to: ElementPatch): boolean {
  const moved = (id: string | undefined) => { const [x, y] = [from.get(id ?? ''), to.get(id ?? '')]; return !!x && !!y && JSON.stringify(x) !== JSON.stringify(y); };
  const fields = Object.keys({ ...a.attrs, ...b.attrs }).filter(k => (a.attrs[k] ?? '') !== (b.attrs[k] ?? ''));
  if (moved(a.hostId ?? a.attrs.host_id)) return fields.every(k => k === 'position' || k === 'x' || k === 'y');
  if (fields.length > 0) return false;
  if (a.attrs.boundary_walls) return a.attrs.boundary_walls.split(';').some(moved);
  return joinedTo(a, b, from, to) !== undefined;
}

/** Whether a wall the step moved is still where it was (it stayed for a corner). */
function heldBack(had: CanonicalElement, now: CanonicalElement | undefined, a: CanonicalElement, b: CanonicalElement): boolean {
  const ends = (el: CanonicalElement | undefined) => (el?.geometry === 'line' && !el.hostId ? [el.start, el.end] : []);
  return !near(ends(a), ends(b)) && near(ends(had), ends(now));
}

/** Whether what a step `a` → `b` changed of an element is now as in `b`, something on a wall by its place there. */
function isAsIn(now: CanonicalElement | undefined, a: CanonicalElement, b: CanonicalElement): boolean {
  const drawn = ({ attrs: _, ...rest }: CanonicalElement) => rest;
  return !!now && Object.keys({ ...a.attrs, ...b.attrs }).every(k => near(a.attrs[k], b.attrs[k]) || near(now.attrs[k], b.attrs[k]))
    && (now.hostId ? now.hostId === b.hostId : near(drawn(now), drawn(b)));
}

/** Whether what a key of `leftOut` names is still in the model. */
function isLeft(state: EditorState, key: string): boolean {
  const [kind, id] = [key.slice(0, key.indexOf('/')), key.slice(key.indexOf('/') + 1)], project = state.project;
  if (kind === 'type') return !!project?.types?.types.some(t => t.id === id);
  if (kind === 'level') return !!project?.levels.some(l => l.id === id);
  if (kind === 'global') return !!project?.globalLayers.some(l => l.csvRows.has(id));
  if (kind === 'part') return isRowThere(state, id);
  return withGrids(state, levelElements(state, kind)).has(id);
}

/**
 * After a step on a model others have changed (`before` it): what of it was
 * left, by key (`lv-1/w-1`), and why, for the notice. An undo says so each
 * time, also of what an earlier one left (`cmd.left`) and is still there.
 */
export function leftOut(before: EditorState, state: EditorState, cmd: EditCommand, undo: boolean): { left: string[]; notice: Missed | null } {
  if (!cmd.external) return { left: [], notice: null };
  const kept = new Set(rowsLeft(before, state, cmd, undo).map(k => `part/${k}`)), floors: string[] = [], held: string[] = [];
  let missing = false;
  for (const [levelId, p] of cmd.multi?.floors ?? (cmd.levelId ? [[cmd.levelId, cmd] as const] : [])) {
    if (!state.project?.levels.some(l => l.id === levelId)) continue;
    const [from, to] = undo ? [p.after, p.before] : [p.before, p.after];
    const now = withGrids(state, levelElements(state, levelId)), had = withGrids(before, levelElements(before, levelId));
    for (const id of new Set([...from.keys(), ...to.keys()])) {
      const a = from.get(id), b = to.get(id), cur = had.get(id);
      if (a && b && JSON.stringify(a) !== JSON.stringify(b) && !goesAlong(a, b, from, to) && !(cmd.types && a.attrs.type_id && a.attrs.type_id === b.attrs.type_id)
        && (cur ? (stepOn(cur, a, b, followsType(before)).left || heldBack(cur, now.get(id), a, b)) && !isAsIn(now.get(id), a, b) : !cmd.toGlobal && !cmd.fromGlobal)) kept.add(`${levelId}/${id}`);
      if (a?.attrs.boundary_walls && b && cur && stepOn(cur, a, b).left && !isAsIn(now.get(id), a, b)) floors.push(`${levelId}/${id}`);
      if (from.get(id) && !to.get(id) && now.has(id)) kept.add(`${levelId}/${id}`);
      const back = to.get(id);
      // (a wall that others changed in global/ stays there)
      if (back && !from.get(id) && !now.has(id)) { if (isVerticalSpanTable(back.tableName) && (cmd.toGlobal || cmd.fromGlobal)) kept.add(`global/${id}`); else missing = true; }
    }
  }
  // (a floor that kept its outline while its walls all went back)
  if (kept.size === 0) for (const k of floors) kept.add(k);
  const lists: ['type' | 'level', readonly { id: string }[] | undefined, { before: readonly { id: string }[]; after: readonly { id: string }[] } | undefined][] = [
    ['type', before.project?.types?.types, cmd.types && { before: cmd.types.before.types, after: cmd.types.after.types }],
    ['level', before.project?.levels, cmd.multi?.levels ?? (cmd.level && { before: cmd.level.before.levels, after: cmd.level.after.levels })],
  ];
  for (const [kind, had, step] of lists) {
    const [from, to] = undo ? [step?.after, step?.before] : [step?.before, step?.after];
    for (const a of from ?? []) {
      const b = to!.find(x => x.id === a.id), cur = had?.find(x => x.id === a.id);
      if (cur && (b ? !near(a, b) && stepOn(cur, a, b).left : !isUntouched(cur, a))) kept.add(`${kind}/${a.id}`);
      else if (!b && isLeft(state, `${kind}/${a.id}`)) held.push(`${kind}/${a.id}`);
    }
  }
  // Edited in global/, but others have built on it there since
  const [was, is] = undo ? [cmd.toGlobal, cmd.fromGlobal] : [cmd.fromGlobal, cmd.toGlobal];
  for (const el of is ?? []) {
    const old = was?.find(e => e.id === el.id), now = state.project?.globalLayers.find(l => l.tableName === el.tableName)?.csvRows.get(el.id);
    if (old && now && kept.size === 0 && Object.keys(el.attrs).some(k => (el.attrs[k] ?? '') !== (old.attrs[k] ?? '') && (now[k] ?? '') === (old.attrs[k] ?? ''))) kept.add(`global/${el.id}`);
  }
  // (a level or type that stays only because others use it)
  if (kept.size === 0) for (const k of held) kept.add(k);
  if (undo) for (const k of cmd.left ?? []) if (isLeft(state, k)) kept.add(k);
  if (kept.size === 0) return { left: [], notice: missing ? { key: 'notice.insertsLeftOut' } : null };
  const here = `${state.currentLevel}/`, ids = [...kept].filter(k => k.startsWith(here) && isLeft(state, k)).map(k => k.slice(here.length));
  return { left: [...kept], notice: { key: 'notice.othersKept', values: { count: kept.size, ...(ids.length === kept.size && { ids }) } } };
}

/** Per-level patches that take `cmd` from one side to the other. */
function patchesOf(state: EditorState, cmd: EditCommand, from: 'before' | 'after', to: 'before' | 'after'): LevelPatches {
  const out: LevelPatches = new Map();
  for (const [levelId, p] of cmd.multi!.floors) {
    out.set(levelId, new Map(stepPatch(state, cmd, levelId, p[from], p[to])));
  }
  return out;
}

/**
 * The level list with a step's own change taken back (or done again); levels
 * others added or changed meanwhile stay. Once others have changed the model
 * a level that holds something is not removed: its folder would go with it.
 */
export function stepLevels(state: EditorState, cmd: EditCommand, from: Level[], to: Level[]): Level[] {
  const keep = (id: string) => !!cmd.external && levelElements(state, id).size > 0;
  return rebaseList(state.project!.levels, from, to, keep).sort((a, b) => a.elevation - b.elevation);
}

/** The open document without the preview of a drag in progress: what is saved. */
export function settledDocument(state: Pick<EditorState, 'document' | 'preview'>): DocumentState | null {
  if (!state.document || !state.preview) return state.document;
  const elements = new Map(state.document.elements);
  for (const [id, el] of state.preview) if (el) elements.set(id, el); else elements.delete(id);
  return { ...state.document, elements };
}

/**
 * The current level is gone, and its document with it (nothing may save it back
 * into the removed folder); its grids stay, they are the project's. Before the
 * document follows a level switch it is still another level's: that one stays.
 */
export function closeLevel(state: EditorState): EditorState {
  const doc = settledDocument(state);
  if (doc && state.project?.levels.some(l => l.id === doc.levelId)) return { ...state, currentLevel: '' };
  const grids = doc && state.documentVersion > 0 ? elementsToGrids([...doc.elements.values()]) : state.grids;
  return { ...state, document: null, currentLevel: '', grids };
}

/** The open level is gone after a level-list change: open another one. */
export function ensureOpenLevel(state: EditorState, openLevel: (s: EditorState, levelId: string) => EditorState): EditorState {
  const levels = state.project?.levels ?? [];
  if (!state.currentLevel || levels.some(l => l.id === state.currentLevel)) return state;
  const s = closeLevel(state);
  return levels[0] ? openLevel(s, levels[0].id) : s;
}

export function undoMulti(state: EditorState, cmd: EditCommand, openLevel: (s: EditorState, id: string) => EditorState): EditorState {
  const m = cmd.multi!;
  // Restore elements first (on the levels that exist now), then the level list.
  let next = applyLevelPatches(state, patchesOf(state, cmd, 'after', 'before'));
  if (m.levels && next.project) next = applyLevelPatches(next, new Map(), stepLevels(next, cmd, m.levels.after, m.levels.before));
  return ensureOpenLevel(next, openLevel);
}

export function redoMulti(state: EditorState, cmd: EditCommand, openLevel: (s: EditorState, id: string) => EditorState): EditorState {
  const m = cmd.multi!;
  let next = m.levels && state.project ? applyLevelPatches(state, new Map(), stepLevels(state, cmd, m.levels.before, m.levels.after)) : state;
  next = applyLevelPatches(next, patchesOf(next, cmd, 'before', 'after'));
  return ensureOpenLevel(next, openLevel);
}

// ─── Edit builders ───────────────────────────────────────────────────────────

/**
 * Copies of `ids` (raw ids on `fromLevel`, children included) placed on each
 * target level at the same plan position. Returns the per-level patches.
 */
/** Rooms and their boundaries: another discipline's copy must not cut the target level's rooms. */
const ROOM_TABLES = new Set(['space', 'room_separator']);

/**
 * The ids a Copy to Levels takes: rooms, room separators (and tags on them)
 * only when copied from the architecture (or all-disciplines) view.
 */
export function levelCopyIds(state: EditorState, ids: readonly string[]): string[] {
  const els = state.document?.elements;
  const d = state.activeDiscipline;
  if (!els || !d || d === 'architecture' || d === 'all') return [...ids];
  const isRoom = (id: string | undefined) => !!id && ROOM_TABLES.has(els.get(id)?.tableName ?? '');
  return ids.filter(id => {
    const el = els.get(id);
    return !isRoom(id) && !(el?.tableName === 'tag' && isRoom(el.attrs.host_id));
  });
}

export function copyToLevelsPatches(
  state: EditorState,
  source: ReadonlyMap<string, CanonicalElement>,
  ids: Iterable<string>,
  fromLevel: string,
  targets: readonly string[],
  sourceLevels?: readonly Level[],
  numbers?: NumberPool,
  roofOnTop = false,
  /** Filled with why doors / windows copied without their wall were left out. */
  missed: Missed[] = [],
  /** Filled with the copies left out because the target level has them already. */
  stacked: string[] = [],
): LevelPatches {
  const levels = state.project?.levels ?? [];
  const set = expandCopySet(source, ids);
  for (const id of [...set]) if (source.get(id)?.tableName === 'grid') set.delete(id);
  const out: LevelPatches = new Map();
  const top = [...levels].sort((a, b) => b.elevation - a.elevation)[0]?.id;
  for (const to of targets) {
    const taken = takenIds(state, to);
    const levelBases = { from: levelNumberBase(levels.find(l => l.id === fromLevel)), to: levelNumberBase(levels.find(l => l.id === to)) };
    const { clones } = cloneElements(source, set, { taken, numbers, levelBases });
    const patch: ElementPatch = new Map();
    for (const [id, el] of clones) {
      let attrs = retargetLevelAttrs(el.attrs, fromLevel, to, sourceLevels ?? levels);
      // Floor slabs copied to the top level close the building: roof slabs (IFC ROOF)
      if (roofOnTop && to === top && FLOOR_SLAB_TABLES.has(el.tableName) && (attrs.function || 'floor') === 'floor') attrs = { ...attrs, function: 'roof' };
      patch.set(id, attrs === el.attrs ? el : { ...el, attrs });
    }
    // Doors and windows copied without their wall go on the one below / above it
    const there = levelElements(state, to);
    const fresh = withoutStacked([...patch.values()].filter(el => el !== null), there.values());
    stacked.push(...fresh.same.keys());
    const seated = seatLoose(fresh.elements, withGlobalHosts(state.project, to, there));
    missed.push(...seated.missed);
    out.set(to, new Map(seated.elements.map(el => [el.id, el])));
  }
  return out;
}

/**
 * Everything on `levelId`, copied to the new levels `copies`; `levels`: all of
 * them as they will be. When the first copy takes the place of the level above,
 * what stands on `levelId` ends at the copy from then on, as high as it was.
 */
export function duplicateLevelPatches(state: EditorState, levelId: string, copies: readonly Level[], levels: readonly Level[], missed: Missed[] = [], blocked: NumberBlocked[] = []): LevelPatches {
  const above = (list: readonly Level[], id: string) => { const z = list.find(l => l.id === id)!.elevation; return list.filter(l => l.elevation > z).sort((a, b) => a.elevation - b.elevation)[0]; };
  const source = levelElements(state, levelId);
  const was = above(state.project!.levels, levelId), now = above(levels, levelId);
  const out: LevelPatches = new Map();
  if (was && now && was.id !== now.id && Math.abs(was.elevation - now.elevation) < 1e-6) {
    const patch: ElementPatch = new Map();
    for (const el of source.values()) {
      const ends = (['top_level_id', 'multistory_top_level_id'] as const).filter(k => el.attrs[k] === was.id);
      if (ends.length > 0) patch.set(el.id, { ...el, attrs: { ...el.attrs, ...Object.fromEntries(ends.map(k => [k, now.id])) } } as CanonicalElement);
    }
    for (const [id, el] of patch) source.set(id, el!);
    if (patch.size > 0) out.set(levelId, patch);
  }
  const numbers = projectNumbers(state);
  for (const copy of copies) out.set(copy.id, levelCopy(state, source, levelId, copy, levels, numbers, missed, blocked));
  if (was && now && was.id !== now.id && out.has(now.id)) keepAttached(state, levelId, source, was.id, now, levels, out);
  return out;
}

/** Walls whose top was attached to the level above, which has moved up: to the same slab or roof of the copy there now, or to none. */
function keepAttached(state: EditorState, levelId: string, source: ReadonlyMap<string, CanonicalElement>, wasId: string, now: Level, levels: readonly Level[], out: LevelPatches): void {
  const attached = [...source.values()].filter((el): el is LineElement => !!el.attrs.top_attach_id && el.geometry === 'line');
  if (attached.length === 0) return;
  const level = levels.find(l => l.id === levelId)!, at = (ls: readonly Level[]) => new Map(ls.map(l => [l.id, l.elevation])), elevations = at(levels), before = at(state.project!.levels);
  const old = levelElements(state, levelId);
  const index = buildCrossLevelIndex(state.project!, state.document ?? undefined);
  const above = [...out.get(now.id)!.values()].filter(el => el !== null).map(el => ({ el, levelId: now.id, elevation: now.elevation }));
  const patch: ElementPatch = new Map(out.get(levelId));
  for (const el of attached) {
    if (attachTarget(old.get(el.id)!, wallStrip(el), index.named(el.attrs.top_attach_id), level, before)?.levelId !== wasId) continue;
    const next = above.map(e => attachTarget(el, wallStrip(el), [e], level, elevations)).filter(e => !!e);
    const target = next.length > 0 ? attachTarget(el, wallStrip(el), next, level, elevations) : undefined;
    patch.set(el.id, { ...el, attrs: { ...el.attrs, top_attach_id: target?.el.id ?? '' } });
  }
  out.set(levelId, patch);
}

function levelCopy(state: EditorState, source: ReadonlyMap<string, CanonicalElement>, levelId: string, target: Level, levels: readonly Level[], numbers: NumberPool, missed: Missed[], blocked: NumberBlocked[]): ElementPatch {
  const taken = takenIds(state, target.id);
  // Rooms, doors and windows of the new level take its numbers (D101 → D201), never ones in use
  const levelBases = { from: levelNumberBase(levels.find(l => l.id === levelId)), to: levelNumberBase(target), whole: true };
  const { clones } = cloneElements(source, source.keys(), { taken, numbers, levelBases, blocked });
  const patch: ElementPatch = new Map();
  for (const [id, el] of clones) {
    const attrs = retargetLevelAttrs(el.attrs, levelId, target.id, levels);
    patch.set(id, attrs === el.attrs ? el : { ...el, attrs });
  }
  // Doors and windows on a multi-storey wall that also stands on the new level stay on it; without a wall they are left out
  const hosts = withGlobalHosts({ globalLayers: state.project?.globalLayers ?? [], levels: [...levels] }, target.id, new Map());
  const seated = seatLoose([...patch.values()].filter(el => el !== null), hosts);
  missed.push(...seated.missed);
  for (const el of seated.elements) patch.set(el.id, el);
  for (const id of seated.dropped) patch.delete(id);
  return patch;
}
