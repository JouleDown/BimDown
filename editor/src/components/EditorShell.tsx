import { useDisplayUnit } from '../utils/displayUnit.ts';
import { Suspense, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useEditorState, useEditorDispatch, unsavedMutationKeys, WhileSettled } from '../state/EditorContext.tsx';
import { settledDocument } from '../state/editorReducer.ts';
import { getProcessedLayers, getProcessedLayersFromDocument, getComputedViewBox, getLayerGroups, getSelectedElementData } from '../state/selectors.ts';
import { parseLevelLayers } from '../model/globalHosts.ts';
import { createDocument } from '../model/document.ts';
import { persistDocument, persistLevels, persistGrids, persistGlobalLayer, persistTypes, stampSpatialZMarker, removeLevelFiles, restoreLevelFiles, persistSections, persistSheets, persistMetadataFields, persistMepSystems } from '../utils/persist.ts';
import { csvHeadersForTable } from '../model/tableRegistry.ts';
import { gridsToElements, elementsToGrids } from '../utils/gridBridge.ts';
import { isLoadedLevels, loadTypeCatalog } from '../utils/loader.ts';
import { useDataSource } from '../utils/DataSourceContext.tsx';
import type { DataSource } from '../utils/dataSource.ts';
import { saveQueue } from '../utils/saveQueue.ts';
import SaveNotice from './SaveNotice.tsx';
import LeftPanel from './LeftPanel.tsx';
import type { PlanView } from '../hooks/useCanvasTransform.ts';
import Canvas from './Canvas.tsx';
import type { CanvasHandle } from './Canvas.tsx';
import FloatingToolbar from './FloatingToolbar.tsx';
import ViewToolbar from './ViewToolbar.tsx';
import SnapSettingsPanel, { isSnapInteraction } from './SnapSettingsPanel.tsx';
import TopBar from './TopBar.tsx';
import DrawingPropertiesBar from './DrawingPropertiesBar.tsx';
import RightPanel from './RightPanel.tsx';
import DrawingHints from './DrawingHints.tsx';
import MepOverlay from '../mep/MepOverlay.tsx';
import SelectionActions from './SelectionActions.tsx';
import EmptyStart from './EmptyStart.tsx';
import { retryableLazy } from './retryableLazy.tsx';
import { HostProjectName } from '../state/projectName.ts';
import ModifyHost from './ModifyHost.tsx';
import { useCompactLayout, usePhoneLayout, useShortLayout } from '../hooks/usePhoneLayout.ts';
import { useTouchInput } from '../hooks/useTouchInput.ts';
import { useKeyboardInset } from '../hooks/useKeyboardInset.ts';
import { cn } from '../lib/utils';
import { hasStarted } from '../tools/drawingControl.ts';
import TouchDrawBar, { isPlacingTool } from './TouchDrawBar.tsx';
import { UnderlayFileInput } from '../underlay/UnderlayFileInput.tsx';
import SchedulePanel, { SCHEDULE_TOGGLE_EVENT } from './SchedulePanel.tsx';
import WarningsPanel, { WARNINGS_TOGGLE_EVENT, useModelWarnings } from './WarningsPanel.tsx';
import { setAnnotationUnits, setAnnotationScale } from '../annotation/geometry.ts';
import { getProjectUnits } from '../utils/units.ts';
import ViewPane from '../views/ViewPane.tsx';
import View3DBoundary from '../three/View3DBoundary.tsx';
import { SHEETS_TOGGLE_EVENT } from '../sheets/events.ts';

const SheetsPanel = retryableLazy(() => import('../sheets/SheetsPanel.tsx'), p => p.onClose);
import { UnderlayProvider } from '../underlay/UnderlayContext.tsx';
import { UnderlayHint, CalibrateDialog } from '../underlay/UnderlayDialogs.tsx';


const Canvas3D = retryableLazy(() => import('../three/Canvas3D.tsx'));

/** Tools that hide the selection bar while they run. */
const MODIFY_TOOLS = new Set(['rotate', 'mirror', 'array', 'align', 'offset', 'paste']);

interface EditorShellProps {
  paddingRight?: number;
  /** Ways to begin, shown over the canvas while the project is empty */
  emptyStart?: ReactNode;
  /** The host's name for the project, for file names while its metadata has none */
  projectName?: string;
}

const NO_LEVELS: import('../types.ts').Level[] = [];

export default function EditorShell({ paddingRight = 0, emptyStart, projectName }: EditorShellProps) {
  const { t } = useTranslation();
  const state = useEditorState();
  const dispatch = useEditorDispatch();
  const ds = useDataSource();

  const phone = usePhoneLayout();
  const short = useShortLayout();
  const touch = useTouchInput();
  const compact = useCompactLayout();
  // Bars over the tool bar stack up instead of having their own places
  const docked = compact || touch;
  useKeyboardInset();
  // Phone: the side panels are drawers. One closes when a tool starts or its selection is gone.
  // Tablet: only the properties are, beside the canvas, and stay open or closed as left.
  const [drawer, setDrawer] = useState<'left' | 'right' | null>(null);
  const hasSelection = state.selectedIds.size > 0;
  useEffect(() => { if (phone) setDrawer(null); }, [phone, state.activeTool]);
  useEffect(() => { if (phone && !hasSelection) setDrawer(d => (d === 'right' ? null : d)); }, [phone, hasSelection]);

  // Drawing by touch: buttons for what the keyboard does; the snap switches open from there
  const placing = !state.readonly && isPlacingTool(state.activeTool);
  const drawBar = touch && placing;
  // A phone held sideways has no room to spare: the tool's options open on demand, the hint goes with the first point
  const tight = short && drawBar;
  const [optionsOpen, setOptionsOpen] = useState(false);
  useEffect(() => { setOptionsOpen(false); }, [state.activeTool, state.drawingTarget]);
  const [snapOpen, setSnapOpen] = useState(false);
  useEffect(() => { if (!placing) setSnapOpen(false); }, [placing]);
  const snapping = !state.readonly && isSnapInteraction(state.activeTool, state.drawingState);

  // Schedule view: toggled from the top bar or by the host app (window event)
  const [showSchedule, setShowSchedule] = useState(false);
  useEffect(() => {
    const toggle = (e: Event) => {
      const open = (e as CustomEvent<{ open?: boolean }>).detail?.open;
      setShowSchedule(v => (typeof open === 'boolean' ? open : !v));
    };
    window.addEventListener(SCHEDULE_TOGGLE_EVENT, toggle);
    return () => window.removeEventListener(SCHEDULE_TOGGLE_EVENT, toggle);
  }, []);

  // Warnings panel (Review Warnings): toggled from the top bar badge or by the host app
  const [showWarnings, setShowWarnings] = useState(false);
  const warnings = useModelWarnings(state);
  useEffect(() => {
    const toggle = (e: Event) => {
      const open = (e as CustomEvent<{ open?: boolean }>).detail?.open;
      setShowWarnings(v => (typeof open === 'boolean' ? open : !v));
    };
    window.addEventListener(WARNINGS_TOGGLE_EVENT, toggle);
    return () => window.removeEventListener(WARNINGS_TOGGLE_EVENT, toggle);
  }, []);

  // Sheets view: toggled from the top bar or by the host app (window event)
  const [showSheets, setShowSheets] = useState(false);
  // Sheets draw from project.floors: bring the open level's edits in first, and an undo made while they are open
  useEffect(() => { if (showSheets) dispatch({ type: 'SYNC_DOCUMENT' }); }, [showSheets, state.historyStep, state.document?.levelId, dispatch]);
  useEffect(() => {
    const toggle = (e: Event) => {
      const open = (e as CustomEvent<{ open?: boolean }>).detail?.open;
      setShowSheets(v => (typeof open === 'boolean' ? open : !v));
    };
    window.addEventListener(SHEETS_TOGGLE_EVENT, toggle);
    return () => window.removeEventListener(SHEETS_TOGGLE_EVENT, toggle);
  }, []);

  // Dimension text / annotation sizes follow the project's units and the
  // plan's view scale (they are paper sizes)
  const projectUnit = getProjectUnits(state);
  // Everything below reads the display unit while rendering
  useDisplayUnit(projectUnit);
  setAnnotationUnits(projectUnit);
  setAnnotationScale(state.views.planScale);

  const stateRef = useRef(state);
  stateRef.current = state;
  const dsRef = useRef(ds);
  dsRef.current = ds;

  // Auto-persist: every document mutation is written to disk
  const persistTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const pendingKeys = useRef(new Set<string>());
  const lastProcessedVersion = useRef(0);
  const spatialZStamped = useRef(false);

  // Accumulate the keys of every mutation not seen yet (several can land
  // between two runs of the autosave; only reading the last one lost edits).
  const collectKeys = useRef(() => {
    const unsaved = unsavedMutationKeys(stateRef.current, lastProcessedVersion.current);
    for (const key of unsaved.keys) pendingKeys.current.add(key);
    lastProcessedVersion.current = unsaved.version;
  });

  /** Layers saved on a level while the files of its undone removal are not back yet: they are newer. */
  const writtenSinceRemoval = useRef(new Map<string, string[]>());

  // Hand every unsaved edit to the save queue, all at once: from here on
  // whatever is read from outside has them in it (utils/saveQueue.ts).
  const saveEdits = useRef((to: DataSource) => {
    clearTimeout(persistTimer.current);
    const { documentVersion, project, readonly } = stateRef.current;
    const doc = settledDocument(stateRef.current);
    if (doc && documentVersion > 0 && !readonly) collectKeys.current();
    const keys = new Set(pendingKeys.current);
    pendingKeys.current.clear();
    // No document: its level was just removed, nothing of it may be written.
    if (!doc || keys.size === 0) return;
    writtenSinceRemoval.current.get(doc.levelId)?.push(...keys);
    // Spatial Z goes back to absolute using the level elevation
    const elevation = project?.levels.find(l => l.id === doc.levelId)?.elevation ?? 0;
    const writes = [persistDocument(doc, to, keys, elevation, project?.types)];
    if (keys.has('reference/grid')) {
      const grids = elementsToGrids(Array.from(doc.elements.values()));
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
    return () => { save(); queue.flushEdits = () => {}; };
  }, [ds]);

  // A drag nobody ended when the pointer went up (its handle was gone, the
  // browser took the pointer) never happened: its preview must not stay behind.
  useEffect(() => {
    const release = () => {
      // After the tool had its chance to commit
      setTimeout(() => { if (stateRef.current.preview) dispatch({ type: 'CANCEL_PREVIEW' }); }, 50);
    };
    window.addEventListener('pointerup', release, true);
    window.addEventListener('pointercancel', release, true);
    return () => {
      window.removeEventListener('pointerup', release, true);
      window.removeEventListener('pointercancel', release, true);
    };
  }, [dispatch]);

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
  const prevLevelRef = useRef('');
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

    // Only re-initialize document on level change or first project load.
    // Ignore state.project reference changes from UPDATE_LAYER.
    if (!isLevelChange && !isInitialLoad) return;
    if (isInitialLoad) projectLoadedRef.current = true;

    if (!state.currentLevel) return;
    const floor = state.project?.floors.get(state.currentLevel);
    const elements = floor ? parseLevelLayers(state.project, floor.layers) : [];
    // The grids as the level left behind has them (the sync above has not reached `state` yet)
    const left = state.documentVersion > 0 ? settledDocument(state) : null;
    const gridElements = gridsToElements(left ? elementsToGrids([...left.elements.values()]) : state.grids);
    const doc = createDocument(state.currentLevel, [...elements, ...gridElements]);
    // The new document counts versions from 0 again: forget the old level's
    // last version, or its first edits here would be skipped and never saved.
    lastProcessedVersion.current = 0;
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
          const files = await removeLevelFiles(ds, id);
          // (run again after a failure: what the first try deleted is not there any more)
          removedLevelFiles.current.set(id, { ...removedLevelFiles.current.get(id), ...files });
        }));
    }
    if (levels.length === 0) levelFileOps.current = levelFileOps.current.then(saveLevels);
    for (const { id } of levels) {
      if (was.has(id)) continue;
      writtenSinceRemoval.current.set(id, []);
      levelFileOps.current = levelFileOps.current
        .then(async () => {
          const files = removedLevelFiles.current.get(id);
          removedLevelFiles.current.delete(id);
          const newer = new Set(writtenSinceRemoval.current.get(id));
          writtenSinceRemoval.current.delete(id);
          if (!files) return;
          await restoreLevelFiles(ds, files);
          if (newer.size > 0) saveLevelLayers.current(id, newer);
        });
    }
  }, [state.project?.levels, state.readonly, ds]);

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
  const metadataSaveSeq = state.views.metadataSaveSeq;
  useEffect(() => {
    const meta = stateRef.current.project?.metadata;
    if (metadataSaveSeq === 0 || stateRef.current.readonly || !meta) return;
    const { project_name = '', project_number = '', client = '', address = '' } = meta;
    persistMetadataFields({ project_name, project_number, client, address }, ds, meta.numbering ?? {}).catch(err => console.error('Persist metadata failed:', err));
  }, [metadataSaveSeq, ds]);
  const mepSystemsSaveSeq = state.views.mepSystemsSaveSeq;
  useEffect(() => {
    if (mepSystemsSaveSeq === 0 || stateRef.current.readonly) return;
    persistMepSystems(stateRef.current.project?.mepSystems ?? [], ds).catch(err => console.error('Persist MEP systems failed:', err));
  }, [mepSystemsSaveSeq, ds]);

  // Use document model for rendering when available
  const processedLayers = useMemo(
    () => state.document ? getProcessedLayersFromDocument(state) : getProcessedLayers(state),
    [state.document, state.documentVersion, state.project, state.currentLevel, state.visibleLayers, state.activeDiscipline, state.showArchContext, state.viewOptions.showStructureInArch],
  );
  // viewBox only recomputes on level change / project load — not on every edit.
  // This keeps the canvas coordinate space stable during drawing; SVG overflow:visible
  // ensures elements beyond the viewBox are still rendered.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const viewBox = useMemo(() => getComputedViewBox(state), [state.project, state.currentLevel]);
  // Counts and names in the layer list wait for a drag to end
  const settledRef = useRef(state);
  if (!state.preview) settledRef.current = state;
  const settled = settledRef.current;
  const layerGroups = useMemo(
    () => getLayerGroups(settled),
    // documentVersion bumps on every CREATE / DELETE / UPDATE_ATTRS / MOVE /
    // RESIZE — needed so the panel's counts + element list track live edits
    // instead of waiting for a project reload.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [settled.project, settled.currentLevel, settled.visibleLayers, settled.activeDiscipline, settled.document, settled.documentVersion],
  );
  const selectedData = useMemo(() => getSelectedElementData(state), [state.selectedIds, state.project, state.currentLevel, state.document, state.documentVersion]);
  const activeDiscipline = state.activeDiscipline;

  // Overlay items for selection action bar
  const showSelectionActions = state.selectedIds.size > 0 && !state.readonly && !state.activeTool.startsWith('relocate') && !MODIFY_TOOLS.has(state.activeTool);
  const selectionContent = showSelectionActions ? <SelectionActions /> : null;

  // Current level elevation for 3D overlay projection
  const currentElevation = useMemo(() => {
    if (!state.project) return 0;
    for (const l of state.project.levels) {
      if (l.id === state.currentLevel) return l.elevation;
    }
    return 0;
  }, [state.project, state.currentLevel]);

  // Canvas ref for view toolbar integration
  const canvasRef = useRef<CanvasHandle>(null);
  const planViewRef = useRef<PlanView | null>(null);
  const [canvasScale, setCanvasScale] = useState(1);
  const handleZoomToFit2D = useCallback(() => canvasRef.current?.zoomToFit(), []);
  const handleZoomToFit3D = useCallback(() => window.dispatchEvent(new Event('zoom-to-fit-3d')), []);
  const handleZoomToFit = state.viewMode === '3d' ? handleZoomToFit3D : handleZoomToFit2D;

  // Poll scale from canvas (updates on re-render triggered by state changes)
  useEffect(() => {
    const id = setInterval(() => {
      const s = canvasRef.current?.getScale();
      if (s != null) setCanvasScale(s);
    }, 200);
    return () => clearInterval(id);
  }, []);

  return (
    <HostProjectName.Provider value={projectName}>
    <UnderlayProvider>
    <div className="relative h-full w-full">
      <div className="relative h-full overflow-hidden">
        {/* Buttons that open the side panels as drawers */}
        {compact && !drawer && (
          <div className="absolute left-[var(--bars-left)] top-[var(--bars-top)] z-30 flex flex-col gap-1">
            {phone && <DrawerButton label={t('panel.floorsLayers')} testId="open-floors" onClick={() => setDrawer('left')}>☰</DrawerButton>}
            {hasSelection && <DrawerButton label={t('panel.properties')} testId="open-properties" onClick={() => setDrawer('right')}>ⓘ</DrawerButton>}
          </div>
        )}
        {phone && drawer && (
          <div className="absolute inset-0 z-[45] bg-black/30" onClick={() => setDrawer(null)} data-testid="drawer-backdrop">
            {drawer === 'left' && (
              <div className="absolute left-[calc(var(--spacing)*72+20px)] top-3">
                <DrawerButton label={t('panel.close')} testId="close-drawer" onClick={() => setDrawer(null)}>✕</DrawerButton>
              </div>
            )}
          </div>
        )}

        {(!phone || drawer === 'left') && (
          <WhileSettled><LeftPanel
            levels={state.project?.levels ?? NO_LEVELS}
            currentLevel={state.currentLevel}
            layerGroups={layerGroups}
            visibleLayers={state.visibleLayers}
          /></WhileSettled>
        )}
        {state.viewMode === '3d' ? (
          <Suspense fallback={<div className="flex h-full items-center justify-center"><div className="text-center"><div className="mx-auto mb-3 size-8 animate-spin rounded-full border-2 border-border border-t-[var(--color-accent)]" /><p className="text-xs text-muted-foreground">{t('view.loading3d')}</p></div></div>}>
            <View3DBoundary onUse2D={() => dispatch({ type: 'SET_VIEW_MODE', mode: '2d', explicit: true })}>
              <Canvas3D elevation={currentElevation} />
            </View3DBoundary>
          </Suspense>
        ) : (
          <Canvas
            ref={canvasRef}
            layers={processedLayers}
            viewBox={viewBox}
            activeFilter={state.activeFilter}
            activeDiscipline={activeDiscipline}
            viewMemory={planViewRef}
          />
        )}
        {emptyStart && <EmptyStart>{emptyStart}</EmptyStart>}
        {/* Elevation / section pane docked over the right of the canvas */}
        <ViewPane />
        {/* Hide the top discipline bar while the snap panel occupies the same slot. */}
        {!(snapping && !docked) && <WhileSettled><TopBar warningCount={warnings.length} /></WhileSettled>}
        {/* Selection actions dock under the view bar, away from the model, so
            they never cover the element next to the selection (a shift-click
            there used to hit Copy) */}
        {selectionContent && !snapping && (
          <div className="pointer-events-none absolute inset-x-[444px] top-[60px] z-30 flex justify-center pointer-fine:md:max-[1279px]:right-3 compact:contents">
          <div data-testid="selection-bar" data-bar data-canvas-overlay="top" className={cn('pointer-events-auto',
            'compact:absolute compact:z-30 compact:top-[var(--bars-top)] compact:left-[calc(var(--bars-left)+52px)] compact:max-w-[calc(100%-var(--bars-left)-64px)] compact:overflow-x-auto compact:rounded-lg compact:[scrollbar-width:none]')}>{selectionContent}</div>
          </div>
        )}
        <div className={docked ? (drawBar ? 'dock' : 'dock dock-over-view-bar') : 'contents'}>
          {!(tight && hasStarted(state)) && <DrawingHints />}
          <UnderlayHint />
          <ModifyHost covered={showSheets} />
          {!state.readonly && <MepOverlay />}
          {!state.readonly && (!drawBar || snapOpen) && <SnapSettingsPanel />}
          {!state.readonly && (!tight || optionsOpen) && <DrawingPropertiesBar />}
          {drawBar && !short && <TouchDrawBar snapOpen={snapOpen} onToggleSnap={() => setSnapOpen(o => !o)} />}
        </div>
        <div className="contents short:absolute short:inset-x-3 short:bottom-[max(12px,calc(var(--keyboard,0px)+8px))] short:z-30 short:flex short:items-center short:gap-2">
          {!drawBar && (
            <WhileSettled><ViewToolbar
              onZoomToFit={handleZoomToFit}
              scale={state.viewMode === '2d' ? canvasScale : undefined}
            /></WhileSettled>
          )}
          {tight && (
            <TouchDrawBar snapOpen={snapOpen} onToggleSnap={() => setSnapOpen(o => !o)}
              optionsOpen={optionsOpen} onToggleOptions={state.drawingTarget ? () => setOptionsOpen(o => !o) : undefined} />
          )}
          {!state.readonly && <WhileSettled><FloatingToolbar activeDiscipline={activeDiscipline} /></WhileSettled>}
        </div>
        {!state.readonly && <SaveNotice />}
        {!state.readonly && <UnderlayFileInput />}
        {(!compact || drawer === 'right') && (
          <RightPanel
            selectedData={selectedData}
            levels={state.project?.levels ?? []}
            offsetRight={paddingRight}
            readonly={state.readonly}
            onClose={compact ? () => setDrawer(null) : undefined}
          />
        )}
        {showSchedule && <SchedulePanel onClose={() => setShowSchedule(false)} />}
        {showWarnings && <WarningsPanel warnings={warnings} onClose={() => setShowWarnings(false)} />}
        {showSheets && (
          <Suspense fallback={null}>
            <SheetsPanel onClose={() => setShowSheets(false)} />
          </Suspense>
        )}
        <CalibrateDialog />
      </div>
    </div>
    </UnderlayProvider>
    </HostProjectName.Provider>
  );
}

function DrawerButton({ label, testId, onClick, children }: { label: string; testId: string; onClick: () => void; children: string }) {
  return (
    <button type="button" title={label} aria-label={label} data-testid={testId} data-tour={testId} onClick={onClick}
      className="glass-panel flex size-9 items-center justify-center rounded-lg border border-[var(--panel-border)] text-[14px] text-muted-foreground shadow-sm hover:text-foreground pointer-coarse:size-11">
      {children}
    </button>
  );
}
