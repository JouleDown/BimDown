import { useCallback, useEffect, useRef } from 'react';
import { useEditorDispatch, useEditorState } from '../state/EditorContext.tsx';
import type { EditorAction, EditorState } from '../state/editorTypes.ts';
import { TABLE_TO_DISCIPLINE } from '../types.ts';
import { useDataSource } from '../utils/DataSourceContext.tsx';
import type { DataSource } from '../utils/dataSource.ts';
import { savesSettled } from '../utils/pendingSaves.ts';
import { loadProject, loadGrids, loadLayer, loadSections, drawingFileReload } from '../utils/loader.ts';
import { TYPE_FILE_PATHS } from '../model/types/catalog.ts';
import { VIEW_CSV_PATH } from '../views/sectionsIO.ts';
import { notifyUnderlayCsvChanged } from '../underlay/store.ts';
import { UNDERLAY_CSV } from '../underlay/types.ts';

/** Changes are gathered this long before a read: a burst of writes costs one, and an edit gets saved first (100 ms autosave). */
const GATHER_MS = 150;
const MAX_RETRIES = 4;

const GRID_CSV = 'global/grid.csv';

/** `level/table.csv` or `level/table.geojson` → table name ('' for anything else). */
export function changedTableName(fileName: string): string {
  if (fileName.endsWith('.csv')) return fileName.slice(0, -4);
  if (fileName.endsWith('.geojson')) return fileName.slice(0, -8);
  return '';
}

/** Files whose change can reach any element: levels, types, systems, multi-storey layers, metadata. */
function needsFullReload(path: string): boolean {
  if (!path.includes('/')) return true;
  if (TYPE_FILE_PATHS.includes(path) || path === 'global/level.csv' || path === 'global/mep_system.csv') return true;
  return path.startsWith('global/') && !!TABLE_TO_DISCIPLINE[changedTableName(path.slice('global/'.length))];
}

/** Read what the changed files hold now, as reducer actions. */
async function readChanges(ds: DataSource, paths: Set<string>, state: EditorState, model: string): Promise<EditorAction[]> {
  const separate = (p: string) => p === GRID_CSV || p === VIEW_CSV_PATH;
  const drawings = new Map<string, EditorAction>();
  const layers = new Map<string, [string, string]>();
  let all = !state.project;
  for (const path of paths) {
    if (all) break;
    if (separate(path)) continue;
    const drawing = await drawingFileReload(ds, path);
    if (drawing) { drawings.set(drawing.type, drawing); continue; }
    if (needsFullReload(path)) { all = true; continue; }
    const [levelId, ...rest] = path.split('/');
    const tableName = changedTableName(rest.join('/'));
    // A level not listed yet comes with its level.csv
    if (TABLE_TO_DISCIPLINE[tableName] && state.project!.levels.some(l => l.id === levelId)) layers.set(`${levelId}/${tableName}`, [levelId!, tableName]);
  }
  if (all) {
    const [project, grids] = await Promise.all([loadProject(ds), loadGrids(ds)]);
    return [{ type: 'SET_PROJECT', model, project, grids }];
  }
  const actions: EditorAction[] = [...drawings.values()];
  if (paths.has(GRID_CSV)) actions.push({ type: 'UPDATE_GRIDS', grids: await loadGrids(ds), external: true });
  if (paths.has(VIEW_CSV_PATH)) actions.push({ type: 'UPDATE_SECTIONS', sections: await loadSections(ds) });
  const { levels, types } = state.project!;
  actions.push(...await Promise.all([...layers.values()].map(async ([levelId, tableName]): Promise<EditorAction> => ({
    type: 'EXTERNAL_LAYER_UPDATE', levelId, tableName,
    layer: await loadLayer(ds, levelId, tableName, levels.find(l => l.id === levelId)?.elevation, types),
  }))));
  return actions;
}

/**
 * Load the project from the current DataSource and keep it in sync with
 * external writes reported by `ds.watchChanges` (an AI agent or a text editor
 * changing files on disk). Grids, sections and single layers update in place;
 * levels, types and multi-storey elements reload the whole project.
 *
 * Changes are read one batch at a time, so an older answer never lands on a
 * newer one, and a batch read while the user was editing is read again. A
 * failed read keeps what is shown (never a partial project) and is retried.
 *
 * Returns `reload`, for a host that knows a round of writes is over. Must be
 * used inside both DataSourceProvider and EditorProvider.
 */
export function useLiveProject(model: string): () => void {
  const dispatch = useEditorDispatch();
  const state = useEditorState();
  const ds = useDataSource();

  // Read the current state without re-subscribing on every change
  const stateRef = useRef(state);
  stateRef.current = state;
  const queueRef = useRef<(path: string) => void>(() => {});

  useEffect(() => {
    let active = true;
    let running = false;
    let loaded = false;
    let failures = 0;
    let waiting = new Set<string>();

    const run = async () => {
      if (running) return;
      running = true;
      while (active && waiting.size > 0) {
        const { project, lastMutation } = stateRef.current;
        const edited = () => stateRef.current.project !== project || stateRef.current.lastMutation !== lastMutation;
        if (loaded) {
          await new Promise(r => setTimeout(r, GATHER_MS));
          await savesSettled(ds);
          if (edited()) continue;
        }
        const batch = waiting;
        waiting = new Set();
        const again = () => { waiting = new Set([...batch, ...waiting]); };
        try {
          const actions = await readChanges(ds, batch, loaded ? stateRef.current : { ...stateRef.current, project: null }, model);
          if (!active) return;
          if (loaded && edited()) { again(); continue; }
          loaded = true;
          failures = 0;
          for (const action of actions) dispatch(action);
        } catch (err) {
          console.error('Project load failed:', err);
          again();
          if (failures >= MAX_RETRIES) { failures = 0; break; } // the next change tries again
          await new Promise(r => setTimeout(r, 1000 * 2 ** failures++));
        }
      }
      running = false;
    };

    const queue = (path: string) => { waiting.add(path); void run(); };
    queueRef.current = queue;
    queue('project_metadata.json');

    const disconnect = ds.watchChanges((path) => {
      // Ignore non-project files (e.g. .DS_Store)
      if (!path.endsWith('.csv') && !path.endsWith('.geojson') && !path.endsWith('.json')) return;
      if (path === UNDERLAY_CSV) { notifyUnderlayCsvChanged(); return; }
      queue(path);
    });

    return () => {
      active = false;
      disconnect();
    };
  }, [dispatch, ds, model]);

  return useCallback(() => queueRef.current('project_metadata.json'), []);
}
