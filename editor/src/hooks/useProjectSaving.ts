/**
 * Opens the document of the current level and writes every edit to the
 * project's files. The one place that saves: EditorShell runs it, and so do the
 * tests of the undo history (test/projectShell.ts).
 */
import { useEffect, useMemo, useRef } from 'react';
import { useEditorState, useEditorDispatch, unsavedMutationKeys } from '../state/EditorContext.tsx';
import { settledDocument } from '../state/editorReducer.ts';
import { parseLevelLayers } from '../model/globalHosts.ts';
import { createDocument } from '../model/document.ts';
import { persistDocument, persistLevels, persistGrids, persistGlobalLayer, persistTypes, stampSpatialZMarker, removeLevelFiles, restoreLevelFiles, persistSections, persistSheets, persistMetadata, persistMepSystems } from '../utils/persist.ts';
import { csvHeadersForTable } from '../model/tableRegistry.ts';
import { gridsToElements, elementsToGrids } from '../utils/gridBridge.ts';
import { isLoadedLevels, loadTypeCatalog } from '../utils/loader.ts';
import { useDataSource } from '../utils/DataSourceContext.tsx';
import type { DataSource } from '../utils/dataSource.ts';
import { saveQueue, savingShown } from '../utils/saveQueue.ts';
import { savedForm } from '../utils/savedForm.ts';
import { noticeOfClash } from './clashNotice.ts';

export function useProjectSaving(): void {
  const state = useEditorState();
  const dispatch = useEditorDispatch();
  const source = useDataSource();
  // What an AI run or another tab wrote meanwhile stays: a save goes into it (utils/saveQueue.ts)
  const ds = useMemo(() => savingShown(source), [source]);
  const stateRef = useRef(state);
  stateRef.current = state;
  const dsRef = useRef(ds);
  dsRef.current = ds;

  // Auto-persist: every document mutation is written to disk
  const persistTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const pendingKeys = useRef(new Set<string>());
  const savedSeq = useRef(0);
  const spatialZStamped = useRef(false);

  // Accumulate the keys of every mutation not seen yet (several can land
  // between two runs of the autosave; only reading the last one lost edits).
  const collectKeys = useRef(() => {
    const unsaved = unsavedMutationKeys(stateRef.current, savedSeq.current);
    for (const key of unsaved.keys) pendingKeys.current.add(key);
    savedSeq.current = unsaved.seq;
  });

  /** Layers saved on a level while the files of its undone removal are not back yet: they are newer. */
  const writtenSinceRemoval = useRef(new Map<string, string[]>());
  /** Layers of a removed level whose last edits had not reached its files: an undone removal writes them. */
  const unsavedAtRemoval = useRef(new Map<string, string[]>());
  const prevLevelRef = useRef('');

  // Hand every unsaved edit to the save queue, all at once: from here on
  // whatever is read from outside has them in it (utils/saveQueue.ts).
  const saveEdits = useRef((to: DataSource) => {
    clearTimeout(persistTimer.current);
    const { project, readonly } = stateRef.current;
    const doc = settledDocument(stateRef.current);
    if (!readonly) collectKeys.current();
    const keys = new Set(pendingKeys.current);
    pendingKeys.current.clear();
    if (keys.size === 0) return;
    const writes: Promise<unknown>[] = [];
    if (doc) {
      writtenSinceRemoval.current.get(doc.levelId)?.push(...keys);
      // Spatial Z goes back to absolute using the level elevation
      const elevation = project?.levels.find(l => l.id === doc.levelId)?.elevation ?? 0;
      writes.push(persistDocument(doc, to, keys, elevation, project?.types));
    } else {
      // Its level was just removed: nothing may be written into that folder,
      // only what belongs to the whole project.
      const level = prevLevelRef.current;
      unsavedAtRemoval.current.set(level, [...(unsavedAtRemoval.current.get(level) ?? []), ...keys]);
    }
    if (keys.has('reference/grid')) {
      const grids = doc ? elementsToGrids(Array.from(doc.elements.values())) : stateRef.current.grids;
      writes.push(persistGrids(grids, to));
      // Sync grids back to state for cross-level consistency
      dispatch({ type: 'UPDATE_GRIDS', grids });
    }
    // Persist migrated global layers
    for (const key of keys) {
      if (!key.startsWith('__global__/')) continue;
      const gl = project?.globalLayers.find(l => l.tableName === key.slice('__global__/'.length));
      if (gl) writes.push(persistGlobalLayer(gl, to, project?.types));
    }
    // The first save of a project that is safe to mark also stamps
    // `spatial_z: "absolute"` (see ProjectData.spatialZMarkable).
    if (project?.spatialZMarkable && !spatialZStamped.current) {
      spatialZStamped.current = true;
      writes.push(stampSpatialZMarker(to));
    }
    Promise.all(writes).catch(err => console.error('Auto-persist failed:', err));
  });
  useEffect(() => {
    const queue = saveQueue(ds);
    const save = () => saveEdits.current(ds);
    queue.flushEdits = save;
    queue.savedForm = savedForm;
    queue.onClash = (table, clashes) => noticeOfClash(stateRef.current, table, clashes);
    return () => { save(); queue.flushEdits = () => {}; };
  }, [ds]);

  // Sync document to project when switching to 3D (so 3D sees latest edits)
  const prevViewModeRef = useRef(state.viewMode);
  useEffect(() => {
    if (state.viewMode === '3d' && prevViewModeRef.current === '2d') {
      dispatch({ type: 'SYNC_DOCUMENT' });
    }
    prevViewModeRef.current = state.viewMode;
  }, [state.viewMode, dispatch]);

  // Initialize document model when level changes or project first loads.
  // We must NOT re-init when state.project changes due to UPDATE_LAYER from
  // our own auto-persist cycle, as that would wipe undo history.
  const projectLoadedRef = useRef(false);
  useEffect(() => {
    const isLevelChange = state.currentLevel !== prevLevelRef.current;
    const isInitialLoad = !projectLoadedRef.current && state.project;

    if (isLevelChange) {
      // Sync previous document back to project before switching
      dispatch({ type: 'SYNC_DOCUMENT' });
      saveEdits.current(ds);
      prevLevelRef.current = state.currentLevel;
    }

    // Only re-initialize document on level change or first project load, or when
    // the open level went and came back at once. Ignore state.project
    // reference changes from UPDATE_LAYER.
    if (!isLevelChange && !isInitialLoad && state.document) return;
    if (isInitialLoad) projectLoadedRef.current = true;

    if (!state.currentLevel) return;
    const floor = state.project?.floors.get(state.currentLevel);
    const elements = floor ? parseLevelLayers(state.project, floor.layers) : [];
    // The grids as the level left behind has them (the sync above has not reached `state` yet)
    const left = state.documentVersion > 0 ? settledDocument(state) : null;
    const gridElements = gridsToElements(left ? elementsToGrids([...left.elements.values()]) : state.grids);
    const doc = createDocument(state.currentLevel, [...elements, ...gridElements]);
    dispatch({ type: 'INIT_DOCUMENT', document: doc });
  }, [state.project, state.currentLevel, dispatch]);

  useEffect(() => {
    if (!state.document || state.documentVersion === 0 || state.readonly) return;

    collectKeys.current();
    clearTimeout(persistTimer.current);
    persistTimer.current = setTimeout(() => saveEdits.current(dsRef.current), 100);
    return () => clearTimeout(persistTimer.current);
  }, [state.documentVersion, state.lastMutation]);

  // Persist levels when the user changes them (add, remove, rename). A removed
  // level's folder is deleted (contents kept here so undo can write them back).
  // A list just read from disk (project load, reload after an AI write) is not
  // an edit: echoing it back would turn a failed read into an empty
  // global/level.csv and deleted level folders.
  const prevLevelsRef = useRef(state.project?.levels);
  const removedLevelFiles = useRef(new Map<string, Record<string, string>>());
  const levelFileOps = useRef<Promise<void>>(Promise.resolve());
  useEffect(() => {
    const levels = state.project?.levels;
    const prev = prevLevelsRef.current;
    if (!levels || levels === prev) return;
    prevLevelsRef.current = levels;
    if (!prev || isLoadedLevels(levels) || state.readonly) return;
    const saveLevels = () => persistLevels(levels, ds).catch(err => console.error('Persist levels failed:', err));
    // An empty table is written after the folders are gone: the server refuses
    // a header-only level.csv while level folders exist.
    if (levels.length > 0) void saveLevels();
    const now = new Set(levels.map(l => l.id));
    const was = new Set(prev.map(l => l.id));
    for (const { id } of prev) {
      if (now.has(id)) continue;
      levelFileOps.current = levelFileOps.current
        .then(() => saveQueue(ds).run(async () => {
          const files = await removeLevelFiles(source, id);
          // (run again after a failure: what the first try deleted is not there any more)
          removedLevelFiles.current.set(id, { ...removedLevelFiles.current.get(id), ...files });
        }));
    }
    if (levels.length === 0) levelFileOps.current = levelFileOps.current.then(saveLevels);
    for (const { id } of levels) {
      if (was.has(id)) continue;
      writtenSinceRemoval.current.set(id, unsavedAtRemoval.current.get(id) ?? []);
      unsavedAtRemoval.current.delete(id);
      levelFileOps.current = levelFileOps.current
        .then(async () => {
          const files = removedLevelFiles.current.get(id);
          removedLevelFiles.current.delete(id);
          const newer = new Set(writtenSinceRemoval.current.get(id));
          writtenSinceRemoval.current.delete(id);
          // (someone else deleted its folder: there is nothing to put back but what the level holds)
          if (!files) for (const l of stateRef.current.project?.floors.get(id)?.layers ?? []) newer.add(`${l.discipline}/${l.tableName}`);
          else await restoreLevelFiles(source, files);
          if (newer.size > 0) saveLevelLayers.current(id, newer);
        });
    }
  }, [state.project?.levels, state.readonly, ds, source]);

  // Write layers of any level as they are now
  const saveLevelLayers = useRef((levelId: string, keys: Set<string>) => {
    const s = stateRef.current;
    const level = s.project?.levels.find(l => l.id === levelId);
    if (!level) return; // removed: it has no folder
    const floor = s.project?.floors.get(levelId);
    const doc = s.document?.levelId === levelId ? settledDocument(s)! : createDocument(levelId, floor ? parseLevelLayers(s.project, floor.layers) : []);
    persistDocument(doc, dsRef.current, keys, level.elevation, s.project?.types)
      .catch(err => console.error('Persist levels\' layers failed:', err));
  });

  // Layers of other levels changed by a multi-level edit (copy to levels,
  // duplicate level, elevation change, group edit) or an undo on another level.
  const floorWritesSeen = useRef(state.floorWrites?.seq ?? 0);
  useEffect(() => {
    const fw = state.floorWrites;
    if (!fw || fw.seq <= floorWritesSeen.current || state.readonly) return;
    const pending = fw.writes.filter(w => w.seq > floorWritesSeen.current);
    floorWritesSeen.current = fw.seq;
    const byLevel = new Map<string, Set<string>>();
    for (const w of pending) {
      const s = byLevel.get(w.levelId) ?? new Set<string>();
      w.keys.forEach(k => s.add(k));
      byLevel.set(w.levelId, s);
    }
    for (const [levelId, keys] of byLevel) {
      // The open level saves through its document
      if (stateRef.current.document?.levelId === levelId) continue;
      if (!stateRef.current.project?.levels.some(l => l.id === levelId)) {
        unsavedAtRemoval.current.set(levelId, [...(unsavedAtRemoval.current.get(levelId) ?? []), ...keys]);
        continue;
      }
      writtenSinceRemoval.current.get(levelId)?.push(...keys);
      saveLevelLayers.current(levelId, keys);
    }
  }, [state.floorWrites, state.readonly]);

  // Persist element types (global/*_type.csv + type_layer.csv) when the
  // catalog changes — type edits, undo/redo of them, first use of a starter
  // type. Neither an unsaved starter catalog nor one just read from disk is written.
  const prevTypesRef = useRef(state.project?.types);
  useEffect(() => {
    const types = state.project?.types;
    if (types === prevTypesRef.current) return;
    const before = prevTypesRef.current;
    prevTypesRef.current = types;
    if (!types || !before || !types.saved || types.fromDisk || state.readonly) return;
    const save = async () => {
      // The starter catalog's first save: type files written meanwhile (an AI
      // run) win, the starter types they lack are added.
      const disk = await loadTypeCatalog(ds);
      if (!disk.fromDisk) return persistTypes(types, ds);
      const ids = new Set(disk.types.map(t => t.id));
      const merged = { types: [...disk.types, ...types.types.filter(t => !ids.has(t.id))], saved: true, fromDisk: true };
      dispatch({ type: 'SET_TYPES', types: merged });
      await persistTypes(merged, ds, disk);
    };
    if (before.saved) persistTypes(types, ds, before).catch(err => console.error('Persist types failed:', err));
    else void saveQueue(ds).run(save);
  }, [state.project?.types, state.readonly, ds, dispatch]);

  // Persist saved section views after a user edit (UPDATE_SECTIONS with persist).
  const sectionsSaveSeq = state.views.sectionsSaveSeq;
  useEffect(() => {
    if (sectionsSaveSeq === 0 || stateRef.current.readonly) return;
    persistSections(stateRef.current.project?.sections ?? [], ds).catch(err => console.error('Persist sections failed:', err));
  }, [sectionsSaveSeq, ds]);

  // Sheets, section / elevation annotations and title-block fields after a user edit
  const sheetsSaveSeq = state.views.sheetsSaveSeq;
  useEffect(() => {
    const sheets = stateRef.current.project?.sheets;
    if (sheetsSaveSeq === 0 || stateRef.current.readonly || !sheets) return;
    persistSheets(sheets, ds).catch(err => console.error('Persist sheets failed:', err));
  }, [sheetsSaveSeq, ds]);
  const viewAnnotationsSaveSeq = state.views.viewAnnotationsSaveSeq;
  useEffect(() => {
    if (viewAnnotationsSaveSeq === 0 || stateRef.current.readonly) return;
    for (const layer of stateRef.current.project?.viewAnnotations ?? []) {
      // An emptied table is removed (or left header-only when the source can't delete)
      const save = layer.csvRows.size > 0 ? persistGlobalLayer(layer, ds)
        : ds.deleteFile ? ds.deleteFile(`global/${layer.tableName}.csv`)
        : ds.saveFile(`global/${layer.tableName}.csv`, ['id', ...csvHeadersForTable(layer.tableName)].join(',') + '\n');
      save.catch(err => console.error('Persist view annotations failed:', err));
    }
  }, [viewAnnotationsSaveSeq, ds]);
  // Only what the edit changed: another window or the AI may have written the rest
  const metadataSaveSeq = state.views.metadataSaveSeq;
  const metadata = state.project?.metadata;
  const metadataBefore = useRef({ metadata, seq: metadataSaveSeq });
  useEffect(() => {
    const { metadata: before, seq } = metadataBefore.current;
    metadataBefore.current = { metadata, seq: metadataSaveSeq };
    if (seq === metadataSaveSeq || stateRef.current.readonly || !metadata) return;
    persistMetadata(before, metadata, ds).catch(err => console.error('Persist metadata failed:', err));
  }, [metadata, metadataSaveSeq, ds]);
  const mepSystemsSaveSeq = state.views.mepSystemsSaveSeq;
  useEffect(() => {
    if (mepSystemsSaveSeq === 0 || stateRef.current.readonly) return;
    persistMepSystems(stateRef.current.project?.mepSystems ?? [], ds).catch(err => console.error('Persist MEP systems failed:', err));
  }, [mepSystemsSaveSeq, ds]);
}
