/**
 * The ids a new element must not take. Ids are counted per level, and a
 * reference is looked up on its own level first, then in global/: so an id of
 * global/ must not be used on a level, or that level's doors and tags would
 * move to the newcomer. Neither must an id something still refers to (a riser
 * to a node on the roof, a wall's top on any level to a slab).
 */
import type { CanonicalElement } from './elements.ts';
import type { GridData, LayerData, ProjectData } from '../types.ts';
import { parseLayer } from './parse.ts';
import { refsOf } from './refs.ts';
import type { TakenIds } from './ids.ts';

export interface IdSpace {
  document: { levelId: string; elements: ReadonlyMap<string, CanonicalElement> } | null;
  project: Pick<ProjectData, 'floors' | 'globalLayers'> | null;
  grids: readonly GridData[];
}

const layerIds = new WeakMap<LayerData, string[]>();
function idsOf(layer: LayerData): string[] {
  let ids = layerIds.get(layer);
  if (!ids) layerIds.set(layer, ids = [...new Set([...layer.csvRows.keys(), ...parseLayer(layer).flatMap(el => [el.id, ...refsOf(el)])])]);
  return ids;
}

const attachedIn = new WeakMap<LayerData, string[]>();
/** What wall tops are attached to, whatever level the wall and the roof or slab are on. */
function addAttached(taken: Set<string>, space: IdSpace) {
  const open = space.document?.levelId;
  for (const el of space.document?.elements.values() ?? []) if (el.attrs.top_attach_id) taken.add(el.attrs.top_attach_id);
  const layers = [...[...space.project?.floors ?? []].flatMap(([id, f]) => (id === open ? [] : f.layers)), ...space.project?.globalLayers ?? []];
  for (const layer of layers) {
    let ids = attachedIn.get(layer);
    if (!ids) attachedIn.set(layer, ids = [...layer.csvRows.values()].map(r => r.top_attach_id).filter(Boolean));
    for (const id of ids) taken.add(id);
  }
}

function add(taken: Set<string>, space: IdSpace, levelId: string | undefined) {
  if (space.document && space.document.levelId === levelId) {
    for (const el of space.document.elements.values()) { taken.add(el.id); for (const id of refsOf(el)) taken.add(id); }
  } else for (const layer of space.project?.floors.get(levelId ?? '')?.layers ?? []) for (const id of idsOf(layer)) taken.add(id);
}

/** For a new element on `levelId` (default: the open level). */
export function takenIds(space: IdSpace, levelId: string | undefined = space.document?.levelId): TakenIds {
  const taken = new Set<string>(space.grids.map(g => g.id));
  for (const layer of space.project?.globalLayers ?? []) for (const id of idsOf(layer)) taken.add(id);
  add(taken, space, levelId);
  addAttached(taken, space);
  return taken as TakenIds;
}

/** For an element that goes to global/: every level sees it there. `from`: the level it leaves. */
export function takenAnywhere(space: IdSpace, from?: string): TakenIds {
  const taken = new Set<string>(space.grids.map(g => g.id));
  for (const layer of space.project?.globalLayers ?? []) for (const id of idsOf(layer)) taken.add(id);
  for (const levelId of new Set([...(space.project?.floors.keys() ?? []), space.document?.levelId])) if (levelId !== from) add(taken, space, levelId);
  return taken as TakenIds;
}
