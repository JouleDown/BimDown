import { Info, ListChecks, Menu, X } from 'lucide-react';
import { StartView, viewReaders } from '../state/keptView.ts';
import { hasModelContent } from '../state/startViewMode.ts';
import { liveProject } from '../state/liveProject.ts';
import { setNamesSource } from '../model/displayNames.ts';
import { useDisplayUnit } from '../utils/displayUnit.ts';
import { Suspense, useCallback, useContext, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useEditorState, useEditorDispatch, WhileSettled } from '../state/EditorContext.tsx';
import { getProcessedLayers, getProcessedLayersFromDocument, getComputedViewBox, getLayerGroups, getSelectedElementData } from '../state/selectors.ts';
import { useProjectSaving } from '../hooks/useProjectSaving.ts';
import SaveNotice from './SaveNotice.tsx';
import LeftPanel from './LeftPanel.tsx';
import type { PlanView } from '../hooks/useCanvasTransform.ts';
import type { View3D } from '../three/SceneContent.tsx';
import Canvas from './Canvas.tsx';
import type { CanvasHandle } from './Canvas.tsx';
import FloatingToolbar from './FloatingToolbar.tsx';
import ViewToolbar from './ViewToolbar.tsx';
import SnapSettingsPanel, { isSnapInteraction } from './SnapSettingsPanel.tsx';
import TopBar from './TopBar.tsx';
import DrawingPropertiesBar from './DrawingPropertiesBar.tsx';
import RightPanel from './RightPanel.tsx';
import { toElementId } from '../model/ids.ts';
import { SelectSide } from './ui/select';
import SideColumn from './SideColumn.tsx';
import { COLUMN_GAP, layoutPane, paneShareOf } from '../utils/sideColumns.ts';
import { ROOM_3D_EVENT, roundScale } from '../utils/fitView.ts';
import { useSideColumns } from '../hooks/useSideColumns.ts';
import DrawingHints from './DrawingHints.tsx';
import MepOverlay from '../mep/MepOverlay.tsx';
import MepViewFrame from '../mep/MepViewFrame.tsx';
import { setMepView, useMepPage } from '../mep/mepView.ts';
import SelectionActions from './SelectionActions.tsx';
import EmptyLevel from './EmptyLevel.tsx';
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
import { PdfDialog } from '../underlay/PdfDialog.tsx';


const Canvas3D = retryableLazy(() => import('../three/Canvas3D.tsx'));

/** Tools that hide the selection bar while they run. */
const MODIFY_TOOLS = new Set(['rotate', 'mirror', 'array', 'align', 'offset', 'paste']);

interface EditorShellProps {
  /** The host's panel (the AI chat), in a column beside the properties */
  sidePanel?: ReactNode;
  /** Ways to begin, shown over the canvas while the project is empty */
  emptyStart?: ReactNode;
  /** The host's name for the project, for file names while its metadata has none */
  projectName?: string;
}

const NO_LEVELS: import('../types.ts').Level[] = [];

export default function EditorShell({ sidePanel, emptyStart, projectName }: EditorShellProps) {
  const { t } = useTranslation();
  const state = useEditorState();
  const dispatch = useEditorDispatch();

  const phone = usePhoneLayout();
  const short = useShortLayout();
  const touch = useTouchInput();
  const compact = useCompactLayout();
  // Bars over the tool bar stack up instead of having their own places
  const docked = compact || touch;
  useKeyboardInset();
  // Phone: the side panels are drawers. One closes when a tool starts or its selection is gone.
  const [drawer, setDrawer] = useState<'left' | 'right' | null>(null);
  const hasSelection = state.selectedIds.size > 0;
  // The MEP lists (check, circuits, clashes) stay in the properties column whatever is selected
  const mep = state.activeDiscipline === 'mep', mepList = useMepPage() !== 'properties' && mep;
  useEffect(() => { if (phone) setDrawer(null); }, [phone, state.activeTool, state.views.open]);
  useEffect(() => { if (phone && !hasSelection && !mepList) setDrawer(d => (d === 'right' ? null : d)); }, [phone, hasSelection, mepList]);

  // The columns on the right (utils/sideColumns.ts). In a wide window the properties keep their
  // place while nothing is selected: selecting something then covers no part of the drawing.
  const shellRef = useRef<HTMLDivElement>(null);
  const side = !!sidePanel;
  // An open elevation or section takes its share of what the panels leave, the plan has the rest
  const paneOpen = !phone && !!state.views.open && !state.views.paneMaximized;
  const columns = useSideColumns(shellRef, { narrow: compact, hasSelection: hasSelection || mepList, persistent: !compact && (!state.readonly || mep), closable: !state.readonly, side, pane: paneOpen });
  const [paneShare, setPaneShare] = useState(0.5);
  const pane = layoutPane(columns.width, columns, paneShare);
  const folded = !phone && (paneOpen ? pane.foldLeft : columns.foldLeft);
  // Folded away for want of room, the levels and layers open over the canvas, until something is picked there
  const [leftOver, setLeftOver] = useState(false);
  useEffect(() => { setLeftOver(false); }, [folded, state.views.open]);
  const free = {
    '--free-left': `${phone || (folded && !leftOver) ? 12 : 232}px`,
    // The button of the folded levels lies in the corner of that room
    '--fold': folded ? '44px' : '0px',
    '--free-right': `${phone ? 12 : columns.right + (paneOpen ? pane.width + COLUMN_GAP : 0)}px`,
    '--columns-right': `${phone ? 12 : columns.right}px`,
  } as CSSProperties;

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
  setNamesSource(state.project?.metadata.source);
  setAnnotationScale(state.views.planScale);

  const stateRef = useRef(state);
  stateRef.current = state;

  // A drag nobody ended when the pointer went up (its handle was gone, the
  // browser took the pointer) never happened: its preview must not stay behind.
  useEffect(() => {
    const release = () => {
      // After the tool had its chance to commit
      setTimeout(() => { if (stateRef.current.preview || stateRef.current.drag) dispatch({ type: 'CANCEL_PREVIEW' }); }, 50);
    };
    window.addEventListener('pointerup', release, true);
    window.addEventListener('pointercancel', release, true);
    return () => {
      window.removeEventListener('pointerup', release, true);
      window.removeEventListener('pointercancel', release, true);
    };
  }, [dispatch]);

  useProjectSaving();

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
  const startView = useContext(StartView);
  const planViewRef = useRef<PlanView | null>(startView?.plan ?? null);
  const view3DRef = useRef<View3D | null>(startView?.camera ?? null);
  useEffect(() => {
    const read = () => {
      const { viewMode: mode, currentLevel: level, activeDiscipline: discipline } = stateRef.current;
      return hasModelContent(liveProject(stateRef.current)?.project) ? { mode, level, discipline } : null;
    };
    viewReaders.shell = read;
    return () => { if (viewReaders.shell === read) viewReaders.shell = undefined; };
  }, []);
  const [canvasScale, setCanvasScale] = useState<number>();
  const handleZoomToFit2D = useCallback(() => canvasRef.current?.zoomToFit(), []);
  const handleScale = useCallback((n: number) => canvasRef.current?.setScale(n), []);
  const handleZoomToFit3D = useCallback(() => window.dispatchEvent(new Event('zoom-to-fit-3d')), []);
  const handleZoomToFit = state.viewMode === '3d' ? handleZoomToFit3D : handleZoomToFit2D;

  // The plan moves over for an elevation, and back
  const freeLeft = phone || folded ? 12 : 232;
  const freeRight = columns.right + (paneOpen ? pane.width + COLUMN_GAP : 0);
  const roomRef = useRef({ paneOpen: false, freeLeft, freeRight });
  useEffect(() => {
    const was = roomRef.current;
    roomRef.current = { paneOpen, freeLeft, freeRight };
    // A column alone moves nothing
    if (!paneOpen && !was.paneOpen) return;
    const dx = (freeLeft - was.freeLeft - freeRight + was.freeRight) / 2;
    if (was.paneOpen === paneOpen) { if (dx) canvasRef.current?.room(dx, false); return; }
    // Once the panels have made room (the levels may fold)
    requestAnimationFrame(() => {
      canvasRef.current?.room(dx, true);
      window.dispatchEvent(new Event(ROOM_3D_EVENT));
    });
  }, [paneOpen, freeLeft, freeRight]);

  // A phone's properties cover the lower half: what is selected moves up from under them
  useEffect(() => {
    if (!phone || drawer !== 'right') return;
    const shell = shellRef.current?.getBoundingClientRect();
    const sheet = document.querySelector('[data-testid="properties-card"]')?.getBoundingClientRect();
    const boxes = [...stateRef.current.selectedIds].flatMap(id => [...document.querySelectorAll(`.canvas-svg [data-id="${CSS.escape(toElementId(id))}"]`)].map(el => el.getBoundingClientRect()).filter(r => r.width || r.height));
    if (!shell || !sheet || !boxes.length) return;
    const top = Math.min(...boxes.map(b => b.top)), bottom = Math.max(...boxes.map(b => b.bottom));
    if (bottom <= sheet.top - 12) return;
    const bars = Math.max(shell.top, ...[...document.querySelectorAll('[data-canvas-overlay="top"]')].map(el => el.getBoundingClientRect().bottom));
    canvasRef.current?.panBy(0, (bars + sheet.top) / 2 - (top + bottom) / 2);
  }, [phone, drawer]);

  // What lies over the canvas takes the pointer: nothing under it stays highlighted
  useEffect(() => { if (showSchedule || showSheets || state.views.open) dispatch({ type: 'SET_HOVER', id: null }); }, [showSchedule, showSheets, state.views.open, dispatch]);

  // Poll scale from canvas (updates on re-render triggered by state changes)
  useEffect(() => {
    const id = setInterval(() => {
      const s = canvasRef.current?.getScale();
      if (s != null && Number.isFinite(s)) setCanvasScale(roundScale(s));
    }, 200);
    return () => clearInterval(id);
  }, []);

  const schedule = showSchedule && !showSheets && <SchedulePanel onClose={() => setShowSchedule(false)} />;

  return (
    <HostProjectName.Provider value={projectName}>
    <UnderlayProvider>
    <div ref={shellRef} className="relative flex h-full w-full flex-col" style={free}>
      <div className="relative min-h-0 flex-1 overflow-hidden">
        {/* Buttons that open the side panels as drawers */}
        {phone && !drawer && (
          <div className="absolute left-[var(--bars-left)] top-[var(--bars-top)] z-30 flex flex-col gap-1">
            <DrawerButton label={t('panel.floorsLayers')} testId="open-floors" onClick={() => setDrawer('left')}><Menu size={16} aria-hidden /></DrawerButton>
            {hasSelection && <DrawerButton label={t('panel.properties')} testId="open-properties" onClick={() => setDrawer('right')}><Info size={16} aria-hidden /></DrawerButton>}
            {!hasSelection && mep && <MepListsButton onOpen={() => setDrawer('right')} />}
          </div>
        )}
        {folded && (
          <div className="absolute left-3 top-[var(--bars-top)] z-40" style={leftOver ? { left: 'calc(var(--spacing) * 52 + 20px)' } : undefined}>
            <DrawerButton label={t(leftOver ? 'panel.close' : 'panel.floorsLayers')} testId="open-floors" onClick={() => setLeftOver(o => !o)}>{leftOver ? <X size={16} aria-hidden /> : <Menu size={16} aria-hidden />}</DrawerButton>
          </div>
        )}
        {/* A narrow window has the properties only of what is selected: the MEP lists open from here */}
        {!phone && compact && mep && !hasSelection && !columns.open.properties && (
          <div className="absolute right-[var(--free-right)] top-[var(--bars-top)] z-30"><MepListsButton onOpen={() => columns.setPropertiesOpen(true)} /></div>
        )}
        {/* Closed, the properties leave a button where they were */}
        {!phone && !columns.wanted && (hasSelection || !compact) && !state.readonly && (
          <div className="absolute right-[var(--free-right)] top-[var(--bars-top)] z-30">
            <DrawerButton label={t('panel.properties')} testId="open-properties" onClick={() => columns.setPropertiesOpen(true)}><Info size={16} aria-hidden /></DrawerButton>
          </div>
        )}
        {phone && drawer === 'left' && (
          <div className="absolute inset-0 z-[45] bg-black/30" onClick={() => setDrawer(null)} data-testid="drawer-backdrop">
            <div className="absolute left-[calc(var(--spacing)*72+20px)] top-3">
              <DrawerButton label={t('panel.close')} testId="close-drawer" onClick={() => setDrawer(null)}><X size={16} aria-hidden /></DrawerButton>
            </div>
          </div>
        )}

        {(phone ? drawer === 'left' : !folded || leftOver) && (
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
              <Canvas3D elevation={currentElevation} view={view3DRef} />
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
        <MepViewFrame />
        {emptyStart && <EmptyStart>{emptyStart}</EmptyStart>}
        {/* Elevation / section pane docked over the right of the canvas */}
        <ViewPane width={pane.width} onResize={w => setPaneShare(paneShareOf(columns.width, columns, w))} />
        <WhileSettled><TopBar warningCount={warnings.length} /></WhileSettled>
        {/* Selection actions dock under the view bar, away from the model, so
            they never cover the element next to the selection (a shift-click
            there used to hit Copy) */}
        {selectionContent && !snapping && (
          <div className="pointer-events-none absolute left-[var(--free-left)] right-[var(--free-right)] top-[60px] z-30 flex justify-center compact:top-[var(--bars-top)] phone:contents">
          <div data-testid="selection-bar" data-bar data-canvas-overlay="top" className={cn('pointer-events-auto',
            'max-w-full overflow-x-auto rounded-md [scrollbar-width:none] phone:absolute phone:z-30 phone:top-[var(--bars-top)] phone:left-[calc(var(--bars-left)+52px)] phone:max-w-[calc(100%-var(--bars-left)-64px)]')}>{selectionContent}</div>
          </div>
        )}
        <SelectSide.Provider value="top">
        <div className={docked ? (drawBar ? 'dock' : 'dock dock-over-view-bar') : 'contents'}>
          {!(tight && hasStarted(state)) && <DrawingHints />}
          <EmptyLevel />
          <UnderlayHint />
          <ModifyHost covered={showSheets} />
          {!state.readonly && <MepOverlay />}
          {drawBar && snapOpen && <SnapSettingsPanel />}
          {!state.readonly && (!tight || optionsOpen) && <DrawingPropertiesBar />}
          {drawBar && !short && <TouchDrawBar snapOpen={snapOpen} onToggleSnap={() => setSnapOpen(o => !o)} />}
        </div>
        </SelectSide.Provider>
        <div className="contents short:absolute short:inset-x-3 short:bottom-[max(12px,calc(var(--keyboard,0px)+8px))] short:z-30 short:flex short:items-center short:gap-2">
          {!drawBar && (
            <WhileSettled><ViewToolbar
              onZoomToFit={handleZoomToFit}
              scale={state.viewMode === '2d' ? canvasScale : undefined}
              onScale={handleScale}
            /></WhileSettled>
          )}
          {tight && (
            <TouchDrawBar snapOpen={snapOpen} onToggleSnap={() => setSnapOpen(o => !o)}
              optionsOpen={optionsOpen} onToggleOptions={state.drawingTarget ? () => setOptionsOpen(o => !o) : undefined} />
          )}
          {!state.readonly && <WhileSettled><FloatingToolbar activeDiscipline={activeDiscipline} /></WhileSettled>}
        </div>
        {!state.readonly && <SaveNotice />}
        {/* Room zoom-to-fit keeps for a tool's options, so that starting one covers nothing */}
        {!state.readonly && !docked && <div data-canvas-overlay="bottom" aria-hidden className="pointer-events-none invisible absolute bottom-[80px] left-1/2 h-10 w-px" />}
        {!state.readonly && <UnderlayFileInput />}
        {phone && drawer === 'right' && (
          <RightPanel selectedData={selectedData} levels={state.project?.levels ?? []} readonly={state.readonly} onClose={() => { setDrawer(null); if (mepList) setMepView({ page: 'properties' }); }} />
        )}
        {/* One tree for every window size: the chat keeps its text and its run when the window changes */}
        {(side || (!phone && columns.open.properties)) && (
          <div data-canvas-overlay={phone ? undefined : 'right'} data-testid="side-columns"
            className={phone ? 'contents' : cn('pointer-events-none absolute right-3 top-[var(--bars-top)] bottom-[78px] z-30 flex gap-2 compact:bottom-[var(--bars-bottom)]', columns.stacked && 'flex-col-reverse justify-end')}>
            {side && (
              <SideColumn key="side" id="side" width={phone ? undefined : columns.widths.side} onResize={columns.resize}
                className={phone ? 'absolute inset-x-3 top-16 bottom-16 z-[45] short:top-3 short:bottom-3' : columns.stacked ? 'relative flex-1' : 'relative'}>
                {sidePanel}
              </SideColumn>
            )}
            {!phone && columns.open.properties && (
              <SideColumn key="properties" id="properties" width={columns.widths.properties} onResize={columns.resize}
                className={columns.stacked ? (side ? 'relative max-h-1/2' : 'relative max-h-full') : 'relative'}>
                <RightPanel selectedData={selectedData} levels={state.project?.levels ?? []} readonly={state.readonly}
                  onClose={state.readonly ? undefined : () => {
                    // In a narrow window a list closes; the next selection still shows its properties
                    if (compact && mepList && !hasSelection) setMepView({ page: 'properties' });
                    else columns.setPropertiesOpen(false);
                  }} />
              </SideColumn>
            )}
          </div>
        )}
        {phone && schedule}
        {showWarnings && <WarningsPanel warnings={warnings} onClose={() => setShowWarnings(false)} />}
        {showSheets && (
          <Suspense fallback={null}>
            <SheetsPanel onClose={() => setShowSheets(false)} />
          </Suspense>
        )}
        <CalibrateDialog />
        <PdfDialog />
      </div>
      {/* Under the canvas, which keeps its bars and panels above it */}
      {!phone && schedule}
    </div>
    </UnderlayProvider>
    </HostProjectName.Provider>
  );
}

function MepListsButton({ onOpen }: { onOpen: () => void }) {
  const { t } = useTranslation();
  return <DrawerButton label={t('mep.lists')} testId="open-mep-lists" onClick={() => { setMepView({ page: 'check' }); onOpen(); }}><ListChecks size={16} aria-hidden /></DrawerButton>;
}

function DrawerButton({ label, testId, onClick, children }: { label: string; testId: string; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" title={label} aria-label={label} data-testid={testId} data-tour={testId} onClick={onClick}
      className="glass-panel flex size-9 items-center justify-center rounded-xl border border-[var(--panel-border)] text-sm text-muted-foreground shadow-sm hover:text-foreground pointer-coarse:size-11">
      {children}
    </button>
  );
}
