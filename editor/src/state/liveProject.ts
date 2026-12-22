import type { EditorState } from './editorTypes.ts';
import type { FloorData, GridData, LayerData, ProjectData } from '../types.ts';
import { groupByLayer, serializeToGeoJson } from '../model/serialize.ts';
import { elementsToGrids } from '../utils/gridBridge.ts';

/** The level's content as a FloorData; for the open level, from the live document. */
export function currentFloor(state: EditorState, levelId: string): FloorData | null {
  const floor = state.project?.floors.get(levelId) ?? null;
  const doc = state.document;
  if (!doc || doc.levelId !== levelId) return floor;
  const levelName = state.project?.levels.find(l => l.id === levelId)?.name || levelId;
  const layers: LayerData[] = [];
  for (const [key, els] of groupByLayer([...doc.elements.values()].filter(e => e.tableName !== 'grid'))) {
    const [discipline, tableName] = key.split('/');
    layers.push({ tableName, discipline, geojsonContent: serializeToGeoJson(els), csvRows: new Map(els.map(e => [e.id, e.attrs])) });
  }
  return { levelId, levelName, layers };
}

/**
 * The project and grids with the open level's edits in them. `state.project`
 * alone misses what was drawn since the level was opened, so exports read this.
 */
export function liveProject(state: EditorState): { project: ProjectData; grids: GridData[] } | null {
  const { project, document: doc, grids } = state;
  if (!project) return null;
  const floor = doc && state.documentVersion > 0 ? currentFloor(state, doc.levelId) : null;
  if (!doc || !floor) return { project, grids };
  return {
    project: { ...project, floors: new Map(project.floors).set(doc.levelId, floor) },
    grids: elementsToGrids([...doc.elements.values()].filter(e => e.tableName === 'grid')),
  };
}
