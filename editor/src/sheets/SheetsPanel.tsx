/**
 * Sheet editor: the sheet list (create, number, name, paper, revision), the
 * sheet itself at true paper proportions with its title block, and a palette
 * of views to drag onto it — plans per level, sections, elevations, schedules
 * and the legend. A placed viewport can be moved by dragging, given a scale,
 * a title (and a discipline for plans) or removed. Edits are written to
 * global/sheet.csv + sheet_viewport.csv; title-block project fields to
 * project_metadata.json. Export: the set as one PDF, or one DXF per sheet.
 */
import { topFirst } from '../model/levelOrder.ts';
import { Plus, X } from 'lucide-react';
import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useEditorState, useEditorDispatch } from '../state/EditorContext.tsx';
import { PROJECT_FIELDS, useProjectName, useProjectTitle } from '../state/projectName.ts';
import { SCHEDULES } from '../schedule/schedules.ts';
import { drawingLang, planTitle } from '../export/drawing/labels.ts';
import { composeSheet, extentOf, placePoint, placeViewport, SheetDrawings, viewPlacements, type PlacedViewport, type PlaceTransform, type Rect } from '../export/drawing/sheetCompose.ts';
import { exportSheetSetPdf, exportSheetSetDxf } from '../export/exportSheets.ts';
import type { DrawingDiscipline } from '../export/drawing/types.ts';
import { levelNameIn } from '../model/displayNames.ts';
import type { ScaledDrawing } from '../export/drawing/types.ts';
import { hasPlan, roofsBelow } from '../export/drawing/plan.ts';
import { openDialog } from '../state/modifyUi.ts';
import { isTyping } from '../utils/typing.ts';
import { TextInput } from '../components/TextInput.tsx';
import { Select, SelectContent, SelectItem, SelectTrigger } from '../components/ui/select';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '../components/ui/dropdown-menu';
import { Button } from '../components/ui/button';
import ConfirmDialog from '../components/ConfirmDialog.tsx';
import { cn } from '../lib/utils';
import { usePhoneLayout } from '../hooks/usePhoneLayout.ts';
import { useTouchInput } from '../hooks/useTouchInput.ts';
import { useTouchText } from '../hooks/useTouchText.ts';
import { moveCamera, useWheel } from '../hooks/useWheel.ts';
import { useTouchGesture } from '../hooks/useTouchGesture.ts';
import { DrawingItemsSvg } from './DrawingSvg.tsx';
import { isDay, newSheet } from './sheetsIO.ts';
import { startSheets, viewportOf, type ViewSpec } from './startSheet.ts';
import { CROP_HANDLES, cropped, dragCrop, type CropBox, type CropHandle } from './cropDrag.ts';
import {
  SHEET_PAPERS, type SheetDef, type SheetPaper, type SheetSet, type ViewportDef, type ViewportType,
} from './sheetTypes.ts';

const DRAG_MIME = 'application/x-bimdown-view';
const SCALES = [20, 50, 100, 150, 200, 300, 500, 1000];
const DISCIPLINES: DrawingDiscipline[] = ['architecture', 'structure', 'mep', 'all'];
const ELEVATIONS = ['north', 'south', 'east', 'west'] as const;

const BTN = 'flex h-7 cursor-pointer items-center gap-1 rounded-md border-none bg-transparent px-2 text-2xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:cursor-default disabled:opacity-40';
/** A side column on a phone */
const DRAWER = 'phone:absolute phone:inset-y-0 phone:z-10 phone:w-[min(300px,85%)] phone:bg-[var(--bg-canvas)] phone:shadow-[var(--shadow-panel)]';
const INPUT = 'h-7 w-full rounded-md border border-border bg-card px-1.5 text-2xs text-foreground disabled:bg-transparent disabled:opacity-60';

function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return (
    <label className="flex flex-col gap-0.5 text-2xs text-muted-foreground" title={hint}>
      <span>{label}</span>
      {children}
    </label>
  );
}

/** Handed over on Enter or when it is left; Esc takes the text back. */
function TextField({ label, value, onCommit, disabled, hint, testId, placeholder }: {
  label: string; value: string; onCommit: (v: string) => void; disabled?: boolean; hint?: string; testId?: string; placeholder?: string;
}) {
  return (
    <Field label={label} hint={hint}>
      <TextInput className={cn(INPUT, 'md:text-2xs')} value={value} onCommit={onCommit} disabled={disabled} data-testid={testId} placeholder={placeholder} />
    </Field>
  );
}

/** A list to pick from, in the look of the fields beside it. */
function Choice({ value, options, onPick, disabled, testId }: { value: string; options: [value: string, label: string][]; onPick: (v: string) => void; disabled?: boolean; testId: string }) {
  return (
    <Select value={value} disabled={disabled} onValueChange={v => { if (v && v !== value) onPick(v); }}>
      <SelectTrigger size="sm" className={INPUT} data-testid={testId}>
        <span className="truncate">{options.find(o => o[0] === value)?.[1] ?? value}</span>
      </SelectTrigger>
      <SelectContent>{options.map(([v, label]) => <SelectItem key={v} value={v}>{label}</SelectItem>)}</SelectContent>
    </Select>
  );
}

export default function SheetsPanel({ onClose }: { onClose: () => void }) {
  const { t, i18n } = useTranslation();
  const tt = useTouchText();
  const touchInput = useTouchInput();
  // Phone: the side columns are drawers over the sheet.
  const phone = usePhoneLayout();
  const state = useEditorState();
  const projectName = useProjectName();
  const projectTitle = useProjectTitle();
  const dispatch = useEditorDispatch();
  const project = state.project;
  const readonly = state.readonly;
  const lang = drawingLang(i18n.language);
  const set: SheetSet = useMemo(() => project?.sheets ?? { sheets: [], viewports: [] }, [project?.sheets]);
  const [currentId, setCurrentId] = useState<string | null>(set.sheets[0]?.id ?? null);
  const sheet = set.sheets.find(s => s.id === currentId) ?? set.sheets[0] ?? null;
  const [selectedVp, setSelectedVp] = useState<string | null>(null);
  const [drawer, setDrawer] = useState<'list' | 'views' | null>(null);
  const toggleDrawer = (d: 'list' | 'views') => setDrawer(cur => (cur === d ? null : d));
  const [confirmDelete, setConfirmDelete] = useState<SheetDef | null>(null);
  const [busy, setBusy] = useState<'pdf' | 'dxf' | null>(null);
  const [error, setError] = useState('');
  const [exported, setExported] = useState('');

  // Model drawings are cached per model state, not per sheet edit: moving a viewport never re-renders it
  const drawings = useMemo(() => project && new SheetDrawings({ project, grids: state.grids, lang, date: new Date(), projectName: projectTitle }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [project?.floors, project?.globalLayers, project?.levels, project?.sections, project?.viewAnnotations, project?.types, project?.metadata, state.grids, lang, projectTitle]);
  const composed = useMemo(() => (sheet && drawings ? composeSheet(sheet, set, drawings) : null), [sheet, set, drawings]);

  // A sheet without a name of its own goes by its views
  const nameOf = (s: SheetDef) => s.name || (s.id === sheet?.id ? composed?.name : drawings && composeSheet(s, set, drawings).name) || '';

  const update = useCallback((next: SheetSet) => dispatch({ type: 'UPDATE_SHEETS', sheets: next, persist: true }), [dispatch]);
  const updateSheet = (patch: Partial<SheetDef>) => {
    if (!sheet) return;
    update({ ...set, sheets: set.sheets.map(s => (s.id === sheet.id ? { ...s, ...patch } : s)) });
  };
  const setDay = (key: 'issueDate' | 'revisionDate') => (text: string) => {
    const day = text.trim(), ok = !day || isDay(day);
    setError(ok ? '' : t('sheets.badDay', { text: day }));
    if (ok) updateSheet({ [key]: day });
  };
  const updateVp = (id: string, patch: Partial<ViewportDef>) =>
    update({ ...set, viewports: set.viewports.map(v => (v.id === id ? { ...v, ...patch } : v)) });
  /** Back to the whole view; what was showing stays where it is on the paper. */
  const uncrop = (v: ViewportDef) => {
    const t = composed?.viewports.find(p => p.vp.id === v.id)?.transform, full = wholeView(v)?.bounds;
    updateVp(v.id, t && full ? cropped(full, full, t) : { crop: undefined });
  };
  const removeVp = (id: string) => {
    update({ ...set, viewports: set.viewports.filter(v => v.id !== id) });
    setSelectedVp(null);
  };
  const show = (next: SheetSet, id: string) => {
    update(next);
    setCurrentId(id);
    setSelectedVp(null);
  };
  /** An empty sheet, for the views that are dragged onto it. */
  const blankSheet = () => {
    // Structural / MEP views number their sheets S-101 / M-101
    const s = newSheet(set, set.sheets.at(-1)?.paper, state.activeDiscipline);
    show({ ...set, sheets: [...set.sheets, s] }, s.id);
    setDrawer('views');
  };
  /** A sheet for each view, ready to print. */
  const sheetsFor = (specs: ViewSpec[]) => {
    if (!drawings) return;
    const { set: next, ids } = startSheets(set, specs, drawings);
    show(next, ids[0]);
    setDrawer(null);
  };
  const deleteSheet = (s: SheetDef) => {
    update({ sheets: set.sheets.filter(x => x.id !== s.id), viewports: set.viewports.filter(v => v.sheetId !== s.id) });
    if (currentId === s.id) setCurrentId(set.sheets.find(x => x.id !== s.id)?.id ?? null);
  };

  /** Place a view near a point of the sheet, or wherever there is space. */
  const place = (spec: ViewSpec, at: { x: number; y: number } | null) => {
    if (!sheet || !drawings || readonly) return;
    const vp = placeViewport(viewportOf(set, sheet.id, spec), at, set, drawings);
    update({ ...set, viewports: [...set.viewports, vp] });
    setSelectedVp(vp.id);
    setDrawer(null);
  };

  // The view being dragged from the list: its frame on the sheet shows where it lands, and how big
  const dragged = useRef<ViewSpec | null>(null);
  const landing = (x: number, y: number) => {
    if (!dragged.current || !sheet || !drawings) return null;
    const vp = placeViewport(viewportOf(set, sheet.id, dragged.current), { x, y }, set, drawings);
    return { rect: extentOf(composeSheet(sheet, { ...set, viewports: [vp] }, drawings).viewports[0]), scale: vp.type === 'schedule' || vp.type === 'legend' ? '' : `1:${vp.scale}` };
  };
  const wholeView = (v: ViewportDef) => drawings?.drawing(v, v.scale, viewPlacements(set)) ?? null;

  // Delete removes the selected viewport
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      if (isTyping(target) || target.closest('input, select')) return;
      if (e.key === 'Escape') { if (selectedVp) setSelectedVp(null); else onClose(); e.stopPropagation(); }
      if ((e.key === 'Delete' || e.key === 'Backspace') && selectedVp && !readonly) { e.preventDefault(); e.stopPropagation(); removeVp(selectedVp); }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  });

  const runExport = async (kind: 'pdf' | 'dxf') => {
    if (!project || !drawings) return;
    setBusy(kind);
    setError('');
    setExported('');
    try {
      const opts = { grids: state.grids, lang, drawings };
      const file = kind === 'pdf' ? await exportSheetSetPdf(project, projectName, opts) : await exportSheetSetDxf(project, projectName, opts);
      if (file) setExported(file);
    } catch (err) {
      console.error('Sheet export failed:', err);
      setError(`${t('sheets.exportFailed')}: ${(err as Error)?.message || String(err)}`);
    } finally {
      setBusy(null);
    }
  };

  const vp = set.viewports.find(v => v.id === selectedVp) ?? null;
  const placedOn = (spec: ViewSpec) => set.viewports
    .filter(v => v.type === spec.type && (spec.type === 'plan' ? v.levelId === spec.levelId : spec.type === 'schedule' ? v.schedule === spec.schedule : v.viewId === spec.viewId))
    .map(v => set.sheets.find(s => s.id === v.sheetId)?.number).filter(Boolean) as string[];

  if (!project) return null;
  const sections = project.sections ?? [];
  const levels = [...project.levels].sort((a, b) => a.elevation - b.elevation).filter(l => hasPlan(project, l.id));
  const planOf = (l: { id: string }): ViewSpec => ({ type: 'plan', levelId: l.id, viewId: '', schedule: '', discipline: (state.activeDiscipline ?? 'architecture') as DrawingDiscipline });
  const planName = (l: typeof levels[number]) => planTitle(lang, planOf(l).discipline, levelNameIn(l, lang));
  // Levels with something on them; those without a sheet come first in question
  const built = levels.filter(l => project.floors.get(l.id)?.layers.some(x => x.csvRows.size > 0) || roofsBelow(project, l.id).length > 0);
  const missing = built.filter(l => !set.viewports.some(v => v.type === 'plan' && v.levelId === l.id && v.discipline === planOf(l).discipline));
  const here = built.find(l => l.id === state.currentLevel) ?? built[0];
  const allLabel = t(missing.length < built.length ? 'sheets.newRest' : 'sheets.newAll', { count: missing.length });
  const palette: { group: string; items: { spec: ViewSpec; label: string; testId: string }[] }[] = [
    { group: t('sheets.plans'), items: topFirst(levels).map(l => ({
      spec: { type: 'plan', levelId: l.id, viewId: '', schedule: '', discipline: 'architecture' },
      label: planTitle(lang, 'architecture', levelNameIn(l, lang)), testId: `palette-plan-${l.id}`,
    })) },
    { group: t('sheets.sectionsElevations'), items: [
      ...sections.map(s => ({ spec: { type: 'section' as ViewportType, levelId: '', viewId: s.id, schedule: '', discipline: 'architecture' as DrawingDiscipline }, label: t('views.sectionOf', { name: s.name || s.id }), testId: `palette-section-${s.id}` })),
      ...ELEVATIONS.map(d => ({ spec: { type: 'elevation' as ViewportType, levelId: '', viewId: d, schedule: '', discipline: 'architecture' as DrawingDiscipline }, label: t('views.elevationOf', { dir: t(`views.dir.${d}`) }), testId: `palette-elevation-${d}` })),
    ] },
    { group: t('sheets.schedules'), items: SCHEDULES.map(c => ({
      spec: { type: 'schedule' as ViewportType, levelId: '', viewId: '', schedule: c.key, discipline: 'architecture' as DrawingDiscipline },
      label: t(c.label), testId: `palette-schedule-${c.key}`,
    })) },
    { group: t('sheets.other'), items: [{ spec: { type: 'legend', levelId: '', viewId: '', schedule: '', discipline: 'architecture' }, label: t('sheets.legendView'), testId: 'palette-legend' }] },
  ];

  return (
    <div data-testid="sheets-panel" data-covers="editor"
      className="absolute inset-3 z-40 flex flex-col overflow-hidden rounded-xl border border-border bg-[var(--bg-canvas)] shadow-[var(--shadow-panel)] animate-in fade-in duration-150">
      {/* Header */}
      <div className="glass-panel flex shrink-0 items-center gap-1 border-b border-border/60 px-2 py-1.5">
        <span className="mr-2 text-xs font-semibold phone:hidden">{t('sheets.title')}</span>
        {phone && (
          <>
            <button className={cn(BTN, drawer === 'list' && 'bg-[var(--accent-dim)] text-primary')} aria-pressed={drawer === 'list'} onClick={() => toggleDrawer('list')} data-testid="sheets-list-toggle">{t('sheets.title')}</button>
            <button className={cn(BTN, drawer === 'views' && 'bg-[var(--accent-dim)] text-primary')} aria-pressed={drawer === 'views'} onClick={() => toggleDrawer('views')} data-testid="sheets-views-toggle">{t(vp ? 'sheets.viewport' : 'sheets.views')}</button>
          </>
        )}
        {readonly && <span className="text-2xs text-muted-foreground">{t('sheets.readonly')}</span>}
        <div className="ml-auto flex items-center gap-1">
          {exported && <span className="text-2xs text-muted-foreground phone:max-w-24 phone:truncate" role="status" data-testid="sheets-exported">{t('sheets.exported', { file: exported })}</span>}
          {error && <span className="text-2xs text-destructive">{error}</span>}
          <button className={BTN} disabled={!set.sheets.length || !!busy} onClick={() => runExport('dxf')} aria-label={t('sheets.exportDxf')} data-testid="sheets-export-dxf">
            {busy === 'dxf' ? t('sheets.exporting') : phone ? 'DXF' : t('sheets.exportDxf')}
          </button>
          <Button size="sm" disabled={!set.sheets.length || !!busy} onClick={() => runExport('pdf')} aria-label={t('sheets.exportPdf')} data-testid="sheets-export-pdf">
            {busy === 'pdf' ? t('sheets.exporting') : phone ? 'PDF' : t('sheets.exportPdf')}
          </Button>
          <button className={BTN} onClick={onClose} title={t('sheets.close')} data-testid="sheets-close">
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round"><path d="M4 4l8 8M12 4l-8 8" /></svg>
          </button>
        </div>
      </div>

      <div className="relative flex min-h-0 flex-1">
        {/* Sheet list + project info */}
        <div className={cn('flex w-56 shrink-0 flex-col gap-2 overflow-y-auto border-r border-border/60 p-2', DRAWER, 'phone:left-0', drawer !== 'list' && 'phone:hidden')}>
          <div className="flex items-center justify-between">
            <span className="text-2xs font-semibold text-muted-foreground">{t('sheets.title')}</span>
            {!readonly && (
              <DropdownMenu>
                <DropdownMenuTrigger className={cn(BTN, 'data-popup-open:bg-accent data-popup-open:text-foreground')} data-testid="sheets-new"><Plus size={13} aria-hidden />{t('sheets.new')}</DropdownMenuTrigger>
                <DropdownMenuContent side="bottom" align="start" className="w-max min-w-44" data-testid="sheets-new-menu">
                  {missing.length > 1 && <DropdownMenuItem data-testid="new-sheet-all" onClick={() => sheetsFor(missing.map(planOf))}>{allLabel}</DropdownMenuItem>}
                  {missing.length > 1 && <DropdownMenuSeparator />}
                  {built.map(l => <DropdownMenuItem key={l.id} data-testid={`new-sheet-${l.id}`} onClick={() => sheetsFor([planOf(l)])}>{planName(l)}</DropdownMenuItem>)}
                  {built.length > 0 && <DropdownMenuSeparator />}
                  <DropdownMenuItem data-testid="new-sheet-blank" onClick={blankSheet}>{t('sheets.newBlank')}</DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </div>
          <div className="flex flex-col gap-0.5" data-testid="sheet-list">
            {set.sheets.map(s => (
              <div key={s.id} className="group flex items-center">
                <button
                  className={cn('flex min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-md border-none px-2 h-7 text-left text-2xs',
                    s.id === sheet?.id ? 'bg-[var(--accent-dim)] text-primary' : 'bg-transparent hover:bg-accent')}
                  onClick={() => { setCurrentId(s.id); setSelectedVp(null); setDrawer(null); }} data-testid={`sheet-${s.number}`}>
                  <span className="shrink-0 font-semibold tabular-nums">{s.number}</span>
                  <span className="truncate text-muted-foreground">{nameOf(s)}</span>
                  <span className="ml-auto shrink-0 text-2xs text-muted-foreground">{s.paper}</span>
                </button>
                {!readonly && (
                  <button className="ml-0.5 hidden size-7 cursor-pointer items-center justify-center rounded-md border-none bg-transparent text-muted-foreground hover:text-destructive group-hover:flex pointer-coarse:flex"
                    title={t('sheets.delete')} onClick={() => setConfirmDelete(s)}><X size={14} aria-hidden /></button>
                )}
              </div>
            ))}
          </div>

          {sheet && (
            <div className="mt-1 flex flex-col gap-1.5 border-t border-border/60 pt-2" data-testid="sheet-props">
              <div className="grid grid-cols-[1fr_4.5rem] gap-1.5">
                <TextField label={t('sheets.number')} value={sheet.number} disabled={readonly} testId="sheet-number"
                  onCommit={v => v.trim() && !set.sheets.some(s => s.id !== sheet.id && s.number === v.trim()) && updateSheet({ number: v.trim() })} />
                <Field label={t('sheets.paper')}>
                  <Choice value={sheet.paper} disabled={readonly} testId="sheet-paper" options={(Object.keys(SHEET_PAPERS) as SheetPaper[]).map(p => [p, p])}
                    onPick={v => updateSheet({ paper: v as SheetPaper })} />
                </Field>
              </div>
              <TextField label={t('sheets.name')} value={sheet.name} disabled={readonly} testId="sheet-name" placeholder={nameOf(sheet)} hint={t('sheets.nameHint')} onCommit={v => updateSheet({ name: v.trim() })} />
              <div className="grid grid-cols-[3rem_1fr] gap-1.5">
                <TextField label={t('sheets.revision')} value={sheet.revision} disabled={readonly} testId="sheet-revision" onCommit={v => updateSheet({ revision: v.trim() })} />
                <TextField label={t('sheets.revisionDate')} value={sheet.revisionDate} disabled={readonly} placeholder="YYYY-MM-DD" testId="sheet-revision-date"
                  onCommit={setDay('revisionDate')} />
              </div>
              <TextField label={t('sheets.revisionNote')} value={sheet.revisionNote} disabled={readonly} testId="sheet-revision-note" onCommit={v => updateSheet({ revisionNote: v.trim() })} />
              <TextField label={t('sheets.issueDate')} value={sheet.issueDate} disabled={readonly} placeholder="YYYY-MM-DD" hint={t('sheets.issueDateHint')} testId="sheet-issue-date"
                onCommit={setDay('issueDate')} />
              <div className="grid grid-cols-2 gap-1.5">
                <TextField label={t('sheets.drawnBy')} value={sheet.drawnBy} disabled={readonly} testId="sheet-drawn" onCommit={v => updateSheet({ drawnBy: v.trim() })} />
                <TextField label={t('sheets.checkedBy')} value={sheet.checkedBy} disabled={readonly} testId="sheet-checked" onCommit={v => updateSheet({ checkedBy: v.trim() })} />
              </div>
            </div>
          )}

          <div className="mt-1 flex flex-col gap-1.5 border-t border-border/60 pt-2" data-testid="project-info">
            <div className="flex items-center justify-between">
              <span className="text-2xs font-semibold text-muted-foreground">{t('sheets.project')}</span>
              <button className={BTN} onClick={() => openDialog({ kind: 'projectSettings' })} data-testid="project-info-edit">{t(readonly ? 'projectSettings.view' : 'projectSettings.edit')}</button>
            </div>
            <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-2 gap-y-1 text-xs">
              {PROJECT_FIELDS.map(([key, label]) => {
                const value = project.metadata[key] || (key === 'project_name' ? projectTitle : '');
                return <Fragment key={key}><dt className="text-2xs leading-4 text-muted-foreground">{t(label)}</dt><dd className="truncate" title={value} data-testid={`info-${key}`}>{value || '–'}</dd></Fragment>;
              })}
            </dl>
          </div>
        </div>

        {/* Sheet canvas */}
        <div className="relative min-w-0 flex-1 bg-[#e9e9e9] dark:bg-[#2a2a2a]">
          {composed ? (
            <SheetCanvas
              composed={composed}
              selected={selectedVp}
              readonly={readonly}
              onSelect={setSelectedVp}
              onTouch={() => setDrawer(null)}
              onMove={(id, x, y) => updateVp(id, { x: Math.round(x * 10) / 10, y: Math.round(y * 10) / 10 })}
              onDrop={(spec, x, y) => place(spec, { x, y })}
              landing={landing}
              wholeView={wholeView}
              onCrop={updateVp}
            />
          ) : (
            <div className="flex h-full flex-col items-center justify-center gap-2 px-6 text-center text-xs text-muted-foreground" data-testid="sheets-empty">
              <p className="mb-2 max-w-72 text-sm text-foreground">{t(readonly ? 'sheets.none' : here ? 'sheets.start' : 'sheets.empty')}</p>
              {!readonly && here && missing.length > 1 && <Button onClick={() => sheetsFor(missing.map(planOf))} data-testid="start-all">{allLabel}</Button>}
              {!readonly && here && <Button variant={missing.length > 1 ? 'outline' : 'default'} onClick={() => sheetsFor([planOf(here)])} data-testid="start-one">{t('sheets.newOne', { name: planName(here) })}</Button>}
              {!readonly && <Button variant="ghost" onClick={blankSheet} data-testid="start-blank">{t('sheets.newBlank')}</Button>}
            </div>
          )}
        </div>

        {/* Views palette / viewport properties */}
        <div className={cn('flex w-60 shrink-0 flex-col border-l border-border/60', DRAWER, 'phone:right-0', drawer !== 'views' && 'phone:hidden')}>
          {/* The list keeps its place when a view is picked: the view's properties come up under it */}
          <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto p-2" data-testid="views-list-scroll">
              <div data-testid="views-palette">
                <span className="text-2xs font-semibold text-muted-foreground">{t('sheets.views')}</span>
                <p className="text-2xs text-muted-foreground">{tt('sheets.viewsHint')}</p>
              </div>
              {palette.map(g => (
                <div key={g.group} className="flex flex-col gap-0.5">
                  <span className="px-1 text-2xs font-medium text-muted-foreground">{g.group}</span>
                  {g.items.map(it => {
                    const on = placedOn(it.spec);
                    return (
                      <div key={it.testId} draggable={!readonly && !!sheet && !touchInput} data-testid={it.testId}
                        onDragStart={e => { e.dataTransfer.setData(DRAG_MIME, JSON.stringify(it.spec)); e.dataTransfer.effectAllowed = 'copy'; dragged.current = it.spec; }}
                        onDragEnd={() => { dragged.current = null; }}
                        onDoubleClick={() => { if (!touchInput) place(it.spec, null); }}
                        onClick={() => { if (touchInput) place(it.spec, null); }}
                        className={cn('flex cursor-grab items-center gap-1.5 rounded-md border border-transparent px-2 py-1 text-2xs hover:border-border hover:bg-accent active:cursor-grabbing',
                          (readonly || !sheet) && 'cursor-default opacity-60')}>
                        <span className="truncate">{it.label}</span>
                        {on.length > 0 && <span className="ml-auto shrink-0 rounded-sm bg-[var(--accent-dim)] px-1 text-2xs text-primary">{on.join(', ')}</span>}
                      </div>
                    );
                  })}
                </div>
              ))}
          </div>
          {vp && sheet ? (
            <div className="flex max-h-[60%] shrink-0 flex-col gap-1.5 overflow-y-auto border-t border-border/60 p-2" data-testid="viewport-props">
              <span className="text-2xs font-semibold text-muted-foreground">{t('sheets.viewport')}</span>
              <div className="text-2xs font-medium">{composed?.viewports.find(p => p.vp.id === vp.id)?.title}</div>
              {(vp.type === 'plan' || vp.type === 'section' || vp.type === 'elevation') && (
                <Field label={t('sheets.scale')}>
                  <Choice value={String(vp.scale)} disabled={readonly} testId="viewport-scale" options={[...new Set([...SCALES, vp.scale])].sort((a, b) => a - b).map(s => [String(s), `1:${s}`])}
                    onPick={v => updateVp(vp.id, { scale: parseInt(v, 10) })} />
                </Field>
              )}
              {vp.type === 'plan' && (
                <Field label={t('sheets.discipline')}>
                  <Choice value={vp.discipline} disabled={readonly} testId="viewport-discipline" options={DISCIPLINES.map(d => [d, t(`sheets.discipline.${d}`)])}
                    onPick={v => updateVp(vp.id, { discipline: v as DrawingDiscipline })} />
                </Field>
              )}
              {composed?.outside.includes(vp.id) && (
                <div className="rounded-md border border-amber-500/40 bg-amber-500/10 px-2 py-1 text-2xs text-warning" data-testid="viewport-outside">
                  {t('sheets.vpOutside')}
                </div>
              )}
              {composed?.overlaps.includes(vp.id) && (
                <div className="rounded-md border border-amber-500/40 bg-amber-500/10 px-2 py-1 text-2xs text-warning" data-testid="viewport-overlap">
                  {t('sheets.vpOverlap')}
                </div>
              )}
              {(vp.type === 'plan' || vp.type === 'section' || vp.type === 'elevation') && (
                vp.crop && !readonly
                  ? <button className={cn(BTN, 'justify-center border border-solid border-border')} onClick={() => uncrop(vp)} data-testid="viewport-uncrop">{t('sheets.uncrop')}</button>
                  : !readonly && <p className="text-2xs text-muted-foreground" data-testid="viewport-crop-hint">{t('sheets.cropHint')}</p>
              )}
              <TextField label={t('sheets.vpTitle')} value={vp.title} disabled={readonly} hint={t('sheets.vpTitleHint')} testId="viewport-title"
                placeholder={composed?.viewports.find(p => p.vp.id === vp.id)?.title}
                onCommit={v => updateVp(vp.id, { title: v.trim() })} />
              {!readonly && (
                <button className={cn(BTN, 'justify-center text-destructive hover:text-destructive')} onClick={() => removeVp(vp.id)} data-testid="viewport-remove">
                  {t('sheets.removeViewport')}
                </button>
              )}
            </div>
          ) : null}
        </div>
      </div>

      {confirmDelete && (
        <ConfirmDialog title={t('sheets.delete')} message={t('sheets.deleteConfirm', { number: confirmDelete.number })}
          confirmLabel={t('sheets.delete')} danger onConfirm={() => deleteSheet(confirmDelete)} onClose={() => setConfirmDelete(null)} />
      )}
    </div>
  );
}

// ─── Canvas ─────────────────────────────────────────────────────────────────

interface CanvasProps {
  composed: ReturnType<typeof composeSheet>;
  selected: string | null;
  readonly: boolean;
  onSelect: (id: string | null) => void;
  onTouch: () => void;
  onMove: (id: string, x: number, y: number) => void;
  onDrop: (spec: ViewSpec, x: number, y: number) => void;
  /** Where the view dragged from the list would land. */
  landing: (x: number, y: number) => Landing | null;
  /** A viewport's drawing without its crop. */
  wholeView: (vp: ViewportDef) => ScaledDrawing | null;
  onCrop: (id: string, change: Pick<ViewportDef, 'crop' | 'x' | 'y'>) => void;
}

interface Landing { rect: Rect; scale: string }

/** The sheet at paper proportions: zoom with the wheel, pan by dragging the background, drag viewports to move them. */
function SheetCanvas({ composed, selected, readonly, onSelect, onTouch, onMove, onDrop, landing, wholeView, onCrop }: CanvasProps) {
  const { t } = useTranslation();
  const touchInput = useTouchInput();
  const ref = useRef<HTMLDivElement>(null);
  const { w: PW, h: PH } = composed.frame.paper;
  const [view, setView] = useState({ zoom: 1, x: 0, y: 0 });
  const [drag, setDrag] = useState<{ id: string; dx: number; dy: number } | null>(null);
  const [ghost, setGhost] = useState<Landing | null>(null);
  const [crop, setCrop] = useState<{ pv: PlacedViewport; full: ScaledDrawing; box: CropBox } | null>(null);
  const gesture = useRef<{ kind: 'pan' | 'move' | 'crop'; handle?: CropHandle; id?: string; sx: number; sy: number; vx: number; vy: number; moved: boolean } | null>(null);

  const fit = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    const { width, height } = el.getBoundingClientRect();
    const zoom = Math.min((width - 32) / PW, (height - 32) / PH);
    setView({ zoom, x: (width - PW * zoom) / 2, y: (height - PH * zoom) / 2 });
  }, [PW, PH]);
  useEffect(() => { fit(); }, [fit, composed.sheet.id]);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => fit());
    ro.observe(el);
    return () => ro.disconnect();
  }, [fit]);

  // Esc in the middle of a drag: it never happened
  useEffect(() => { if (!selected) { setDrag(null); setCrop(null); if (gesture.current?.kind !== 'pan') gesture.current = null; } }, [selected]);

  /** Client point → paper mm (Y up). */
  const toPaper = (cx: number, cy: number) => {
    const r = ref.current!.getBoundingClientRect();
    return { x: (cx - r.left - view.x) / view.zoom, y: PH - (cy - r.top - view.y) / view.zoom };
  };

  const cropTo = (handle: CropHandle, cx: number, cy: number) => {
    const pv = composed.viewports.find(v => v.vp.id === selected), full = pv && wholeView(pv.vp);
    if (!pv?.transform || !pv.drawing?.bounds || !full?.bounds) return;
    const p = toPaper(cx, cy), { center, at, pm } = pv.transform;
    setCrop({ pv, full, box: dragCrop(pv.drawing.bounds, full.bounds, handle, { x: center.x + (p.x - at.x) * pm, y: center.y + (p.y - at.y) * pm }, pm) });
  };
  const endCrop = () => {
    if (crop?.pv.transform && crop.full.bounds) onCrop(crop.pv.vp.id, cropped(crop.box, crop.full.bounds, crop.pv.transform));
    setCrop(null);
  };

  useWheel(ref, (move, x, y) => setView(v => moveCamera(v, move, x, y, 0.2, 40)));

  // Fingers: drag the selected viewport, pan with the rest, pinch to zoom, tap to select
  const pressed = useRef<{ id: string | null; handle?: CropHandle; x: number; y: number }>({ id: null, x: 0, y: 0 });
  const offset = (p: { x: number; y: number }) => ({ id: pressed.current.id!, dx: (p.x - pressed.current.x) / view.zoom, dy: -(p.y - pressed.current.y) / view.zoom });
  const touch = useTouchGesture({
    press: p => {
      onTouch();
      const hit = document.elementFromPoint(p.x, p.y)?.closest<SVGElement>('[data-vp]')?.dataset;
      const id = hit?.vp ?? null;
      pressed.current = { id, handle: hit?.crop as CropHandle | undefined, ...p };
      return id && id === selected && !readonly ? 'drag' : 'pan';
    },
    tap: () => onSelect(pressed.current.id),
    drag: p => { if (pressed.current.handle) cropTo(pressed.current.handle, p.x, p.y); else setDrag(offset(p)); },
    dragEnd: p => {
      if (pressed.current.handle) { endCrop(); return; }
      const { id, dx, dy } = offset(p);
      const vp = composed.viewports.find(v => v.vp.id === id)?.vp;
      if (vp) onMove(vp.id, vp.x + dx, vp.y + dy);
      setDrag(null);
    },
    dragCancel: () => { setDrag(null); setCrop(null); },
    view: (dx, dy, k, mid) => {
      const r = ref.current!.getBoundingClientRect();
      const px = mid.x - r.left, py = mid.y - r.top;
      setView(v => {
        const zoom = Math.max(0.2, Math.min(40, v.zoom * k)), f = zoom / v.zoom;
        return { zoom, x: px - (px - v.x - dx) * f, y: py - (py - v.y - dy) * f };
      });
    },
  });

  const onPointerDown = (e: React.PointerEvent, id?: string, handle?: CropHandle) => {
    // A finger on a viewport is left to the sheet around it
    if (e.pointerType === 'touch') { if (!id) touch(e); return; }
    if (e.button !== 0 && e.button !== 1) return;
    e.stopPropagation();
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
    if (id && e.button === 0) {
      onSelect(id);
      gesture.current = { kind: handle ? 'crop' : 'move', handle, id, sx: e.clientX, sy: e.clientY, vx: 0, vy: 0, moved: false };
    } else {
      gesture.current = { kind: 'pan', sx: e.clientX, sy: e.clientY, vx: view.x, vy: view.y, moved: false };
    }
  };
  const onPointerMove = (e: React.PointerEvent) => {
    if (touch(e)) return;
    const g = gesture.current;
    if (!g) return;
    const dx = e.clientX - g.sx, dy = e.clientY - g.sy;
    if (Math.hypot(dx, dy) > 3) g.moved = true;
    if (g.kind === 'pan') setView(v => ({ ...v, x: g.vx + dx, y: g.vy + dy }));
    else if (g.kind === 'crop') { if (g.moved) cropTo(g.handle!, e.clientX, e.clientY); }
    else if (!readonly && g.moved) setDrag({ id: g.id!, dx: dx / view.zoom, dy: -dy / view.zoom });
  };
  const onPointerUp = (e: React.PointerEvent) => {
    if (touch(e)) return;
    const g = gesture.current;
    gesture.current = null;
    if (!g) return;
    if (g.kind === 'pan' && !g.moved) onSelect(null);
    if (g.kind === 'crop') { endCrop(); return; }
    if (g.kind === 'move' && drag && g.moved && !readonly) {
      const vp = composed.viewports.find(v => v.vp.id === drag.id)?.vp;
      if (vp) onMove(vp.id, vp.x + drag.dx, vp.y + drag.dy);
    }
    setDrag(null);
  };

  const renderViewport = (pv: PlacedViewport) => {
    const off = drag?.id === pv.vp.id ? drag : { dx: 0, dy: 0 };
    const sel = selected === pv.vp.id;
    const r = pv.rect;
    if (crop?.pv.vp.id === pv.vp.id) return renderCrop(crop, pv.transform!);
    return (
      <g key={pv.vp.id} transform={`translate(${off.dx},${off.dy})`} data-testid={`viewport-${pv.vp.id}`}>
        {pv.drawing && pv.transform && (
          <g transform={`translate(${pv.transform.at.x},${pv.transform.at.y}) scale(${1 / pv.transform.pm}) translate(${-pv.transform.center.x},${-pv.transform.center.y})`}>
            <DrawingItemsSvg items={pv.drawing.items} layers={pv.drawing.layers} pm={pv.drawing.pm} />
          </g>
        )}
        <DrawingItemsSvg items={pv.paperItems} layers={pv.paperLayers} pm={1} />
        <DrawingItemsSvg items={pv.titleItems} layers={pv.paperLayers} pm={1} />
        <rect x={r.x - 2} y={r.y - 2} width={r.w + 4} height={r.h + 4}
          fill="rgba(58,123,255,0.001)" stroke={sel ? '#3a7bff' : composed.outside.includes(pv.vp.id) || composed.overlaps.includes(pv.vp.id) ? '#d97706' : 'transparent'} strokeWidth={0.6} strokeDasharray="3 2"
          data-vp={pv.vp.id}
          className={readonly ? 'cursor-pointer' : 'cursor-move'}
          onPointerDown={e => onPointerDown(e, pv.vp.id)} />
      </g>
    );
  };

  /** While an edge is dragged: the whole view, faint outside the edges. */
  const renderCrop = ({ pv, full, box }: NonNullable<typeof crop>, t: PlaceTransform) => {
    const a = placePoint(t, { x: box.minX, y: box.minY }), w = (box.maxX - box.minX) / t.pm, h = (box.maxY - box.minY) / t.pm;
    const drawing = <g transform={`translate(${t.at.x},${t.at.y}) scale(${1 / t.pm}) translate(${-t.center.x},${-t.center.y})`}><DrawingItemsSvg items={full.items} layers={full.layers} pm={full.pm} /></g>;
    return (
      <g key={pv.vp.id} data-testid="crop-preview">
        <clipPath id="sheet-crop"><rect x={a.x} y={a.y} width={w} height={h} /></clipPath>
        <g opacity={0.25}>{drawing}</g>
        <g clipPath="url(#sheet-crop)">{drawing}</g>
        <rect x={a.x} y={a.y} width={w} height={h} fill="none" stroke="#3a7bff" strokeWidth={1.5 / view.zoom} />
      </g>
    );
  };

  /** Points on the edges of the picked view: dragging one crops it. */
  const renderHandles = () => {
    const pv = composed.viewports.find(v => v.vp.id === selected);
    if (readonly || !pv?.drawing?.bounds || !pv.transform || drag || crop) return null;
    const px = 1 / view.zoom, { x, y, w, h } = pv.rect, reach = (touchInput ? 32 : 14) * px;
    return CROP_HANDLES.map(k => {
      const cx = k.includes('w') ? x : k.includes('e') ? x + w : x + w / 2, cy = k.includes('s') ? y : k.includes('n') ? y + h : y + h / 2;
      return (
        <g key={k}>
          <rect x={cx - 4 * px} y={cy - 4 * px} width={8 * px} height={8 * px} rx={1.5 * px} fill="#ffffff" stroke="#3a7bff" strokeWidth={1.5 * px} />
          <rect x={cx - reach / 2} y={cy - reach / 2} width={reach} height={reach} fill="transparent" style={{ cursor: `${k}-resize` }}
            data-vp={pv.vp.id} data-crop={k} data-testid={`crop-${k}`} onPointerDown={e => onPointerDown(e, pv.vp.id, k)}><title>{t('sheets.cropHandle')}</title></rect>
        </g>
      );
    });
  };

  return (
    <div ref={ref} className="absolute inset-0 touch-none overflow-hidden" data-testid="sheet-canvas"
      onPointerDown={e => onPointerDown(e)} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={touch}
      onDragOver={e => { if (!readonly && e.dataTransfer.types.includes(DRAG_MIME)) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; const p = toPaper(e.clientX, e.clientY); setGhost(landing(p.x, p.y)); } }}
      onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setGhost(null); }}
      onDrop={e => {
        setGhost(null);
        const raw = e.dataTransfer.getData(DRAG_MIME);
        if (!raw || readonly) return;
        e.preventDefault();
        const p = toPaper(e.clientX, e.clientY);
        onDrop(JSON.parse(raw) as ViewSpec, p.x, p.y);
      }}>
      <svg width="100%" height="100%" className="block select-none">
        <g transform={`translate(${view.x},${view.y}) scale(${view.zoom})`}>
          <rect x={0.8} y={0.8} width={PW} height={PH} fill="rgba(0,0,0,0.12)" />
          <rect x={0} y={0} width={PW} height={PH} fill="#ffffff" />
          <g transform={`translate(0,${PH}) scale(1,-1)`}>
            <DrawingItemsSvg items={composed.items} layers={composed.layers} pm={1} />
            {composed.viewports.map(renderViewport)}
            {renderHandles()}
            {ghost && <rect {...{ x: ghost.rect.x, y: ghost.rect.y, width: ghost.rect.w, height: ghost.rect.h }} fill="rgba(58,123,255,0.08)" stroke="#3a7bff" strokeWidth={1.5 / view.zoom} strokeDasharray={`${6 / view.zoom} ${4 / view.zoom}`} data-testid="landing" />}
          </g>
          {ghost?.scale && <text x={ghost.rect.x + 6 / view.zoom} y={PH - ghost.rect.y - ghost.rect.h + 18 / view.zoom} fontSize={12 / view.zoom} fill="#3a7bff">{ghost.scale}</text>}
        </g>
      </svg>
      <button className="glass-panel absolute bottom-2 right-2 rounded-xl border border-border px-2 py-1 text-2xs text-muted-foreground hover:text-foreground"
        onClick={fit} data-testid="sheet-fit">{t('sheets.zoomFit')}</button>
    </div>
  );
}
