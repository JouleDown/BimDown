/**
 * Multi-storey (global/) walls and the levels they stand on.
 *
 * A wall in global/ belongs to every level it stands on (vertical_span:
 * base at or below the level, top above it — `standsOnLevel`, shared with
 * the CLI's room derivation): its doors / windows / openings live in that
 * level's folder (`host_id` = the global wall's id, `base_offset` measured
 * from their own level), and it bounds that level's rooms.
 */
import type { CanonicalElement, LineElement } from './elements.ts';
import type { LayerData, ProjectData } from '../types.ts';
import { parseFloorLayers, parseLayer } from './parse.ts';
import { globalBaseElevation, standsOnLevel } from '../geometry/verticalSpan.ts';
import { MEP_LINE_TABLES } from './mepTopology.ts';
import { idOnLevel, toElementId } from './ids.ts';

/** Tables a door / window / wall opening can be hosted on. */
export const WALL_HOST_TABLES = new Set(['wall', 'structure_wall', 'curtain_wall']);
/** Global line tables that matter on a level: hosts and room bounds. */
const GLOBAL_LINE_TABLES = new Set([...WALL_HOST_TABLES, 'room_separator']);
export const isGlobalLineTable = (table: string) => GLOBAL_LINE_TABLES.has(table);
export const HOSTED_TABLES = new Set(['door', 'window', 'opening']);
const ABSOLUTE_Z = new Set<string>([...MEP_LINE_TABLES, 'beam', 'brace', 'mesh']);

const linesCache = new WeakMap<LayerData[], LineElement[]>();

/** Wall / curtain wall / room separator lines of global/ (raw ids). */
export function globalLines(project: Pick<ProjectData, 'globalLayers'> | null | undefined): LineElement[] {
  const layers = project?.globalLayers;
  if (!layers || layers.length === 0) return [];
  let out = linesCache.get(layers);
  if (!out) {
    out = [];
    for (const layer of layers) {
      if (!GLOBAL_LINE_TABLES.has(layer.tableName)) continue;
      try {
        for (const el of parseLayer(layer)) if (el.geometry === 'line') out.push(el as LineElement);
      } catch { /* unreadable layer */ }
    }
    linesCache.set(layers, out);
  }
  return out;
}

/** Global hosts (walls, curtain walls) — what a level's door may name in host_id. */
export function globalHosts(project: Pick<ProjectData, 'globalLayers'> | null | undefined): LineElement[] {
  return globalLines(project).filter(el => WALL_HOST_TABLES.has(el.tableName));
}

const NONE: LineElement[] = [];
const onLevelCache = new WeakMap<LineElement[], { levels: unknown; byLevel: Map<string, LineElement[]> }>();

/** Global lines standing on a level (they bound its rooms and host its doors). */
export function globalLinesOnLevel(
  project: Pick<ProjectData, 'globalLayers' | 'levels'> | null | undefined,
  levelId: string,
): LineElement[] {
  const all = globalLines(project);
  if (all.length === 0 || !project) return NONE;
  let hit = onLevelCache.get(all);
  if (!hit || hit.levels !== project.levels) onLevelCache.set(all, hit = { levels: project.levels, byLevel: new Map() });
  let out = hit.byLevel.get(levelId);
  if (!out) {
    const elevations = new Map(project.levels.map(l => [l.id, l.elevation] as const));
    const here = elevations.get(levelId);
    out = here === undefined ? [] : all.filter(el => standsOnLevel(el.attrs, here, elevations, 1e-6));
    hit.byLevel.set(levelId, out);
  }
  return out;
}

/** What a door / window can sit on at a level: its own elements and the global walls standing there. */
export function withGlobalHosts(
  project: Pick<ProjectData, 'globalLayers' | 'levels'> | null | undefined,
  levelId: string,
  elements: ReadonlyMap<string, CanonicalElement>,
): ReadonlyMap<string, CanonicalElement> {
  const hosts = globalLinesOnLevel(project, levelId).filter(el => WALL_HOST_TABLES.has(el.tableName) && !elements.has(el.id));
  if (hosts.length === 0) return elements;
  const out = new Map(elements);
  for (const el of hosts) out.set(el.id, el);
  return out;
}

const GLOBAL = 'global:';
const snapCache = new WeakMap<ReadonlyMap<string, CanonicalElement>, { on: LineElement[]; out: ReadonlyMap<string, CanonicalElement> }>();

/** What a pointer snaps to on the open level: its elements and the multi-storey walls shown with them. The same map until either changes. */
export function snapElements(state: { project: ProjectData | null; currentLevel: string | null; document: { elements: ReadonlyMap<string, CanonicalElement> } | null }): ReadonlyMap<string, CanonicalElement> | undefined {
  const elements = state.document?.elements;
  if (!elements || !state.currentLevel) return elements;
  const on = globalLinesOnLevel(state.project, state.currentLevel);
  if (on.length === 0) return elements;
  const had = snapCache.get(elements);
  if (had?.on === on) return had.out;
  // (an id of theirs may be one of the level's own too)
  const out = new Map(elements);
  for (const el of on) out.set(GLOBAL + el.id, { ...el, id: GLOBAL + el.id });
  snapCache.set(elements, { on, out });
  return out;
}

/** A selection id of a multi-storey element. */
export const isGlobalId = (selectionId: string) => selectionId.startsWith(GLOBAL);

/** Raw ids of what is selected on the open level (not of other levels, nor of several). */
export const selectedHere = (selectedIds: Iterable<string>, levelId: string | undefined): string[] =>
  Array.from(selectedIds, id => idOnLevel(id, levelId)).filter(id => id !== '');

/** The element a selection id names: on the open level, or of several levels (global/). */
export function elementOf(sid: string, document: { elements: ReadonlyMap<string, CanonicalElement> } | null | undefined, project: Pick<ProjectData, 'globalLayers'> | null | undefined): CanonicalElement | undefined {
  if (!isGlobalId(sid) || !project) return document?.elements.get(toElementId(sid));
  const rawId = sid.slice(GLOBAL.length);
  for (const layer of project.globalLayers) {
    const el = parsedHosted(layer).find(e => e.id === rawId);
    if (el) return el;
  }
  return undefined;
}

/** A level's elements, doors on global walls resolved against them. */
export function parseLevelLayers(project: Pick<ProjectData, 'globalLayers'> | null | undefined, layers: LayerData[]): CanonicalElement[] {
  return parseFloorLayers(layers, globalHosts(project));
}

/**
 * Elevation a global element's level-relative values measure from: its base
 * level (base_level_id, else the lowest level), or 0 for geometry with
 * absolute Z (spatial lines, MEP runs, framing, meshes).
 */
export function globalElementBase(el: CanonicalElement, elevations: Map<string, number>): number {
  if (el.geometry === 'spatial_line' || ABSOLUTE_Z.has(el.tableName)) return 0;
  return globalBaseElevation(el.attrs, elevations) ?? 0;
}

/** A door / window / opening of a level hosted on a global wall. */
export interface ForeignHosted {
  el: CanonicalElement;
  levelId: string;
  /** Elevation of the hosted element's level (its base_offset measures from it). */
  elevation: number;
}

export type ForeignHostedIndex = (rawHostId: string) => ForeignHosted[];

const hostedParse = new WeakMap<LayerData, CanonicalElement[]>();
function parsedHosted(layer: LayerData): CanonicalElement[] {
  let els = hostedParse.get(layer);
  if (!els) {
    try { els = parseLayer(layer); } catch { els = []; }
    hostedParse.set(layer, els);
  }
  return els;
}

const indexCache = new WeakMap<object, { sources: unknown[]; index: ForeignHostedIndex }>();

/**
 * Doors / windows / openings of every level whose host is a global wall
 * (not a wall of their own level with the same id), by host id. `live`:
 * the edited level's elements in place of its stored floor.
 */
export function foreignHostedIndex(
  project: ProjectData | null | undefined,
  live?: { levelId: string; elements: ReadonlyMap<string, CanonicalElement> } | null,
): ForeignHostedIndex | undefined {
  if (!project) return undefined;
  const hosts = new Set(globalHosts(project).map(el => el.id));
  if (hosts.size === 0) return undefined;
  const relevant = (t: string) => HOSTED_TABLES.has(t) || WALL_HOST_TABLES.has(t);
  const sources: unknown[] = [project.levels, project.globalLayers];
  for (const [levelId, floor] of project.floors) {
    if (live && levelId === live.levelId) continue;
    for (const layer of floor.layers) if (relevant(layer.tableName)) sources.push(layer);
  }
  // The edited level by its relevant elements (unchanged across unrelated edits)
  if (live) {
    sources.push(live.levelId);
    for (const el of live.elements.values()) if (relevant(el.tableName)) sources.push(el);
  }
  const hit = indexCache.get(project);
  if (hit && hit.sources.length === sources.length && hit.sources.every((s, i) => s === sources[i])) return hit.index;

  const byLevel = new Map<string, Iterable<CanonicalElement>>();
  for (const [levelId, floor] of project.floors) {
    if (live && levelId === live.levelId) continue;
    byLevel.set(levelId, floor.layers.filter(l => relevant(l.tableName)).flatMap(parsedHosted));
  }
  if (live) byLevel.set(live.levelId, live.elements.values());
  const index = buildForeignHosted(project, byLevel);
  indexCache.set(project, { sources, index });
  return index;
}

/** The index over elements already at hand, by level. */
export function buildForeignHosted(
  project: Pick<ProjectData, 'globalLayers' | 'levels'>, byLevel: ReadonlyMap<string, Iterable<CanonicalElement>>,
): ForeignHostedIndex {
  const hosts = new Set(globalHosts(project).map(el => el.id));
  const elevations = new Map(project.levels.map(l => [l.id, l.elevation] as const));
  const byHost = new Map<string, ForeignHosted[]>();
  for (const [levelId, elements] of byLevel) {
    const list = [...elements];
    const local = new Set(list.filter(e => WALL_HOST_TABLES.has(e.tableName)).map(e => e.id));
    const elevation = elevations.get(levelId) ?? 0;
    for (const el of list) {
      if (!HOSTED_TABLES.has(el.tableName) || (el.geometry !== 'line' && el.geometry !== 'spatial_line')) continue;
      const host = el.attrs.host_id || el.hostId || '';
      if (!host || local.has(host) || !hosts.has(host)) continue;
      let arr = byHost.get(host);
      if (!arr) byHost.set(host, arr = []);
      arr.push({ el, levelId, elevation });
    }
  }
  return id => {
    const i = id.indexOf(':');
    return byHost.get(i >= 0 ? id.slice(i + 1) : id) ?? [];
  };
}
