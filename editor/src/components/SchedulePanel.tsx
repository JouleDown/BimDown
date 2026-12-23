import { ChevronDown, Search, X } from 'lucide-react';
import { metre } from '../annotation/geometry.ts';
import type { ProjectUnit } from '../types.ts';
import { exportUnitOf, useDisplayUnit } from '../utils/displayUnit.ts';
import { Fragment, useMemo, useRef, useState, type MouseEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { useProjectName } from '../state/projectName.ts';
import { useEditorState, useEditorDispatch } from '../state/EditorContext.tsx';
import { LAYER_STYLES } from '../types.ts';
import { getProjectUnits } from '../utils/units.ts';
import { triggerDownload } from '../export/download.ts';
import {
  SCHEDULES, rowsInUnit, scheduleCounts, scheduleRows, scheduleGroups, totalsOf, formatCell, unitSuffix, scheduleCsv, columnDigits, searchRows,
  type ScheduleCategory, type ScheduleRow, type RowGroup,
} from '../schedule/schedules.ts';
import { buildXlsx } from '../schedule/xlsx.ts';
import { scheduleWorkbook, defaultScheduleConfig, type ScheduleConfig } from '../schedule/workbook.ts';
import { elementBounds } from '../schedule/quantities.ts';
import { cellTargeter } from '../schedule/editCells.ts';
import { toElementId, toSelectionId } from '../model/ids.ts';
import { parseLayer } from '../model/parse.ts';
import { duplicateKey } from '../warnings/modelWarnings.ts';
import { REVEAL_EVENT } from '../utils/fitView.ts';
import { showNotice } from '../state/modifyUi.ts';
import { useTouchInput } from '../hooks/useTouchInput.ts';
import { usePhoneLayout } from '../hooks/usePhoneLayout.ts';
import { useWarningsByKey, WarnIcon } from './WarningsPanel.tsx';
import ScheduleCellEditor from './ScheduleCellEditor.tsx';
import { Input } from './ui/input';
import ToolScroller from './ToolScroller.tsx';
import { Select, SelectContent, SelectItem, SelectTrigger } from './ui/select';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuShortcut, DropdownMenuTrigger } from './ui/dropdown-menu';
import { Popover, PopoverContent, PopoverTrigger } from './ui/popover';
import { useEscCloses } from '../hooks/useEscCloses.ts';
import { Icon } from './Icons.tsx';
import { cn } from '../lib/utils';

/** Event a host app (or the top bar) fires to open/close the schedule view. */
export const SCHEDULE_TOGGLE_EVENT = 'bimdown:toggle-schedule';
/** Canvas listens for this to zoom the plan to a model-space box. */
export const ZOOM_TO_EVENT = 'bimdown:zoom-to';

type Config = ScheduleConfig;
const defaultConfig = defaultScheduleConfig;

const fileSafe = (s: string) => s.replace(/[\\/:*?"<>|]+/g, '_').trim() || 'schedule';

const NO_GROUP = '__none';

/** Schedule settings of a project (open schedule, columns / grouping / sort per schedule), kept across reloads. */
interface SavedSchedules { catKey?: string; configs: Record<string, Config> }
const storageKey = (model: string) => `bimdown-schedules:${model}`;

export function loadScheduleSettings(model: string): SavedSchedules {
  try {
    const raw = localStorage.getItem(storageKey(model));
    if (raw) {
      const v = JSON.parse(raw) as SavedSchedules;
      if (v && typeof v.configs === 'object') return v;
    }
  } catch { /* unavailable storage */ }
  return { configs: {} };
}

export function saveScheduleSettings(model: string, v: SavedSchedules): void {
  try { localStorage.setItem(storageKey(model), JSON.stringify(v)); } catch { /* unavailable storage */ }
}

/** Height of the panel in a window (px), kept across projects; null: its share of the window. */
const HEIGHT_KEY = 'bimdown-schedule-height';
function savedHeight(): number | null {
  try { return parseInt(localStorage.getItem(HEIGHT_KEY) ?? '', 10) || null; } catch { return null; }
}
function saveHeight(h: number | null) {
  try { if (h) localStorage.setItem(HEIGHT_KEY, String(Math.round(h))); else localStorage.removeItem(HEIGHT_KEY); } catch { /* unavailable storage */ }
}
const LEAST_HEIGHT = 160;

/** The schedule a discipline opens on (Structure: columns, not rooms). */
const DISCIPLINE_SCHEDULE: Record<string, string> = { structure: 'columns', mep: 'mep' };

/**
 * Schedule view: element lists per category across all levels with
 * configurable columns, grouping with subtotals, totals, sorting and a search.
 * A row click selects the element in the plan (switching level when needed), a
 * double click edits the cell (schedule/editCells.ts says which).
 * Quantities follow `bimdown build` (see schedule/quantities.ts).
 */
/** The open schedule's tab is always in view. */
const showTab = (el: HTMLButtonElement | null) => el?.scrollIntoView({ block: 'nearest', inline: 'nearest' });

export default function SchedulePanel({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  useEscCloses(onClose);
  const state = useEditorState();
  const dispatch = useEditorDispatch();
  const project = getProjectUnits(state), unit = useDisplayUnit(project);
  const projectName = useProjectName();
  const [saved] = useState(() => loadScheduleSettings(state.modelName));
  const counts = useMemo(() => (state.project ? scheduleCounts(state.project, state.document?.levelId, state.document?.elements) : new Map<string, number>()),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [state.project, state.document, state.documentVersion]);
  const [catKey, setCatKeyState] = useState(() => {
    if (saved.catKey && SCHEDULES.some(c => c.key === saved.catKey)) return saved.catKey;
    const first = DISCIPLINE_SCHEDULE[state.activeDiscipline ?? ''] ?? SCHEDULES[0].key;
    return counts.get(first) ? first : SCHEDULES.find(c => counts.get(c.key))?.key ?? first;
  });
  const [configs, setConfigsState] = useState<Record<string, Config>>(saved.configs);
  const setCatKey = (k: string) => { setCatKeyState(k); setQuery(''); setEditing(null); saveScheduleSettings(state.modelName, { catKey: k, configs }); };
  const setConfigs = (f: (prev: Record<string, Config>) => Record<string, Config>) => setConfigsState(prev => {
    const next = f(prev);
    saveScheduleSettings(state.modelName, { catKey, configs: next });
    return next;
  });
  const cat = SCHEDULES.find(c => c.key === catKey)!;
  const config = configs[catKey] ?? defaultConfig(cat);
  const setConfig = (patch: Partial<Config>) => setConfigs(prev => ({ ...prev, [catKey]: { ...config, ...patch } }));

  const displayName = (table: string) => {
    const s = LAYER_STYLES[table];
    return s ? t(`display.${s.displayName}`) : table;
  };

  const stored = useMemo(() => {
    if (!state.project) return [];
    return scheduleRows(cat, state.project, project, displayName, state.document?.levelId, state.document?.elements);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cat, state.project, state.document, state.documentVersion, project, t]);
  const [query, setQuery] = useState('');
  const everyRow = useMemo(() => rowsInUnit(stored, cat, project, unit), [stored, cat, project, unit]);

  const columns = cat.columns.filter(c => config.columns.includes(c.key));
  const rows = searchRows(everyRow, columns, query, unit);
  const grouping = (of: ScheduleRow[]) => scheduleGroups(of, columns, config.groupBy, config.sort, config.itemize);
  const groups = grouping(rows);
  // Group headers and subtotals only when itemized (collapsed groups are one row each)
  const grouped = !!config.groupBy && config.itemize;
  const grand = totalsOf(rows, columns);
  const headerIn = (to: ProjectUnit) => columns.map(c => {
    const u = unitSuffix(c.kind, to);
    return u ? `${t(c.label)} (${u})` : t(c.label);
  });
  const header = headerIn(unit);

  /** `zoom`: go up to the element; else the view only moves when it does not show. */
  const select = (sid: string, levelId: string, sids: string[] = [sid], zoom = true) => {
    const raw = toElementId(sid);
    const show = (el: Parameters<typeof elementBounds>[0] | undefined) => {
      if (!el) return;
      const b = elementBounds(el), pad = (zoom ? 3 : 0.5) * metre(), side = zoom ? 4 * metre() : 0;
      window.dispatchEvent(new CustomEvent(zoom ? ZOOM_TO_EVENT : REVEAL_EVENT, { detail: { minX: b.minX - pad - side, minY: b.minY - pad, maxX: b.maxX + pad + side, maxY: b.maxY + pad } }));
    };
    if (levelId === 'global') {
      dispatch({ type: 'SELECT', ids: sids });
      for (const gl of state.project?.globalLayers ?? []) show(parseLayer(gl).find(e => e.id === raw));
      return;
    }
    if (levelId !== state.currentLevel) {
      dispatch({ type: 'SET_LEVEL', levelId });
      // The plan re-initialises its document for the new level on the next render
      setTimeout(() => {
        dispatch({ type: 'SELECT', ids: sids });
        const floor = state.project?.floors.get(levelId);
        if (floor) for (const l of floor.layers) show(parseLayer(l).find(e => e.id === raw));
      }, 50);
      return;
    }
    dispatch({ type: 'SELECT', ids: sids });
    show(state.document?.elements.get(raw));
  };
  /** A collapsed row selects its members on its level. */
  const selectRow = (r: ScheduleRow, zoom = true) => select(r.sid, r.levelId, r.members?.filter(m => m.levelId === r.levelId).map(m => m.sid) ?? [r.sid], zoom);

  // What is selected here is what is selected in the model, on every level
  const selected = new Set(state.selectedIds);
  for (const [lv, raw] of state.projectSelection ?? []) for (const id of raw) selected.add(toSelectionId(lv, id));
  const shownRows = groups.flatMap(g => g.rows);
  const picked = shownRows.filter(r => selected.has(r.sid));
  const selectRows = (list: ScheduleRow[]) => {
    const here: string[] = [], others = new Map<string, string[]>();
    for (const m of list.flatMap((r): { sid: string; id: string; levelId: string }[] => r.members ?? [r])) {
      if (m.levelId === state.currentLevel || m.levelId === 'global') here.push(m.sid);
      else others.set(m.levelId, [...(others.get(m.levelId) ?? []), toElementId(m.sid)]);
    }
    dispatch({ type: 'SELECT', ids: here, exact: true });
    if (others.size) dispatch({ type: 'SET_PROJECT_SELECTION', levels: others });
  };

  // One cell is edited at a time
  const [editing, setEditing] = useState<{ row: string; column: string } | null>(null);
  const touch = useTouchInput();
  const reached = cellTargeter(picked);
  const targetsOf = (r: ScheduleRow, column: string) => (state.readonly ? [] : reached(r, column));
  const edit = (r: ScheduleRow, column: string) => {
    if (targetsOf(r, column).length) setEditing({ row: rowKey(r), column });
    else if (r.levelId === 'global' && !state.readonly) showNotice('notice.globalElement');
  };
  const anchor = useRef<string | null>(null);
  const settle = useRef<ReturnType<typeof setTimeout>>(undefined);
  const onRowClick = (r: ScheduleRow, column: string, e: MouseEvent) => {
    clearTimeout(settle.current);
    const key = rowKey(r);
    if (e.shiftKey && anchor.current) {
      const a = shownRows.findIndex(x => rowKey(x) === anchor.current), b = shownRows.findIndex(x => rowKey(x) === key);
      if (a >= 0) { selectRows(shownRows.slice(Math.min(a, b), Math.max(a, b) + 1)); return; }
    }
    anchor.current = key;
    if (e.ctrlKey || e.metaKey) {
      selectRows(selected.has(r.sid) ? picked.filter(x => x.sid !== r.sid) : [...picked, r]);
    } else if (selected.has(r.sid) && touch) edit(r, column);
    // Several are picked: a second click may follow, to edit them all
    else if (picked.length > 1 && selected.has(r.sid)) settle.current = setTimeout(() => selectRow(r), 350);
    else if (e.detail < 2) selectRow(r);
  };
  const onRowDoubleClick = (r: ScheduleRow, column: string) => { clearTimeout(settle.current); edit(r, column); };
  /** From the cell being edited to the one under it or beside it. */
  const move = (r: ScheduleRow, column: string, to: 'down' | 'next' | 'back') => {
    if (to === 'down') {
      if (picked.length > 1 || r.members) return;
      const alone = cellTargeter([]);
      const next = shownRows.slice(shownRows.findIndex(x => rowKey(x) === rowKey(r)) + 1).find(x => alone(x, column).length);
      if (!next) return;
      selectRow(next, false);
      setEditing({ row: rowKey(next), column });
      return;
    }
    const keys = columns.map(c => c.key), step = to === 'next' ? 1 : -1;
    for (let i = keys.indexOf(column) + step; keys[i]; i += step) if (targetsOf(r, keys[i]).length) { setEditing({ row: rowKey(r), column: keys[i] }); return; }
  };
  const warnings = useWarningsByKey();
  const duplicate = (r: ScheduleRow) => {
    const w = r.members || !r.values.number ? undefined : warnings.get(duplicateKey(r.table, String(r.values.number)));
    return w && t(w.text, w.params);
  };

  // One tab each for what the model has; the empty ones are in a list
  const tabs = SCHEDULES.filter(c => c.key === catKey || counts.get(c.key)), empty = SCHEDULES.filter(c => !tabs.includes(c));

  const exportCsv = () => {
    const to = exportUnitOf(project);
    const csv = scheduleCsv(grouping(rowsInUnit(stored, cat, project, to)), columns, headerIn(to), t('schedule.total'), to);
    triggerDownload(new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' }), `${fileSafe(`${projectName}-${t(cat.label)}`)}.csv`);
  };
  const exportXlsx = async () => {
    // One sheet per schedule with the user's columns / grouping for each
    if (!state.project) return;
    const sheets = scheduleWorkbook(state.project, project, t, { configs, showIn: exportUnitOf(project), live: { levelId: state.document?.levelId, elements: state.document?.elements } });
    if (sheets.length === 0) return;
    triggerDownload(await buildXlsx(sheets), `${fileSafe(`${projectName}-${t('schedule.title')}`)}.xlsx`);
  };

  const toggleSort = (key: string) => {
    const s = config.sort;
    setConfig({ sort: !s || s.key !== key ? { key, dir: 1 } : s.dir === 1 ? { key, dir: -1 } : null });
  };

  const phone = usePhoneLayout();
  const panel = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState(savedHeight);
  const resizing = useRef<{ y: number; h: number } | null>(null);
  const resize = (h: number | null) => {
    const most = (panel.current?.parentElement?.clientHeight ?? Infinity) - LEAST_HEIGHT;
    const next = h === null ? null : Math.max(LEAST_HEIGHT, Math.min(h, most));
    setHeight(next);
    saveHeight(next);
  };

  return (
    <div ref={panel} data-testid="schedule-panel" data-canvas-overlay={phone ? 'bottom' : undefined}
      // In a window the canvas and its bars end above it (EditorShell); on a phone it lies over them
      style={phone ? undefined : { height: height ?? '44%', maxHeight: `calc(100% - ${LEAST_HEIGHT}px)`, minHeight: LEAST_HEIGHT }}
      className="relative flex shrink-0 flex-col border-t border-border bg-card phone:absolute phone:inset-x-3 phone:bottom-[80px] phone:z-40 phone:h-[44%] phone:min-h-[220px] phone:overflow-hidden phone:rounded-xl phone:border phone:shadow-[var(--shadow-panel)] short:bottom-3 short:h-[calc(100%-1.5rem)]">
      {!phone && (
        <div role="separator" aria-orientation="horizontal" tabIndex={0} aria-label={t('panel.resize')} title={t('panel.resize')} data-testid="schedule-resize"
          className="absolute inset-x-0 -top-1 z-20 h-2 cursor-row-resize touch-none outline-none hover:bg-primary/40 focus-visible:bg-primary/40"
          onPointerDown={e => { e.preventDefault(); resizing.current = { y: e.clientY, h: panel.current!.offsetHeight }; e.currentTarget.setPointerCapture(e.pointerId); }}
          onPointerMove={e => { if (resizing.current) resize(resizing.current.h + resizing.current.y - e.clientY); }}
          onPointerUp={() => { resizing.current = null; }} onPointerCancel={() => { resizing.current = null; }}
          onDoubleClick={() => resize(null)}
          onKeyDown={e => {
            if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
            e.preventDefault(); e.stopPropagation();
            resize(panel.current!.offsetHeight + (e.key === 'ArrowUp' ? 24 : -24));
          }} />
      )}
      {/* Header: categories + actions */}
      <div className="flex shrink-0 items-center gap-1 border-b border-border/60 px-2 py-1.5 max-md:flex-wrap">
        <Icon name="schedule" width={16} height={16} className="text-muted-foreground" />
        <span className="mr-1 text-2xs font-semibold">{t('schedule.title')}</span>
        <ToolScroller className="flex-1 max-md:order-1 max-md:basis-full">
          {tabs.map(c => (
            <button key={c.key} aria-pressed={c.key === catKey}
              ref={c.key === catKey ? showTab : undefined}
              className={cn('h-7 shrink-0 rounded-md px-2 text-2xs transition-colors',
                c.key === catKey ? 'bg-[var(--accent-dim)] font-medium text-primary' : 'text-muted-foreground hover:bg-accent hover:text-foreground')}
              onClick={() => setCatKey(c.key)}>
              {t(c.label)}
              {!!counts.get(c.key) && <span className="ml-1 tabular-nums opacity-70">{counts.get(c.key)}</span>}
            </button>
          ))}
          {empty.length > 0 && (
            <DropdownMenu>
              <DropdownMenuTrigger className="flex h-7 shrink-0 cursor-pointer items-center gap-1 rounded-md px-2 text-2xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground data-popup-open:bg-accent data-popup-open:text-foreground"
                title={t('schedule.emptyOnes')} data-testid="schedule-more">
                {t('schedule.more')}<ChevronDown size={12} aria-hidden />
              </DropdownMenuTrigger>
              <DropdownMenuContent className="w-max">
                {empty.map(c => <DropdownMenuItem key={c.key} onClick={() => setCatKey(c.key)}>{t(c.label)}<DropdownMenuShortcut className="pl-4">0</DropdownMenuShortcut></DropdownMenuItem>)}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </ToolScroller>
        <div className="relative w-36 shrink-0 max-md:w-0 max-md:min-w-24 max-md:flex-1">
          <Search size={13} aria-hidden className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 text-muted-foreground" />
          <Input value={query} onChange={e => setQuery(e.target.value)} placeholder={t('schedule.search')} aria-label={t('schedule.search')} data-testid="schedule-search"
            className="h-7 pl-6.5 text-2xs md:text-2xs" onKeyDown={e => {
              if (e.key !== 'Escape' || e.nativeEvent.isComposing) return;
              e.stopPropagation();
              if (query) setQuery(''); else e.currentTarget.blur();
            }} />
        </div>
        <label className="max-md:order-2 flex shrink-0 items-center gap-1 text-2xs text-muted-foreground">
          {t('schedule.groupBy')}
          <Select value={config.groupBy || NO_GROUP} onValueChange={v => setConfig({ groupBy: !v || v === NO_GROUP ? '' : v })}>
            <SelectTrigger size="sm" className="max-w-40 px-2 text-2xs text-foreground" data-testid="schedule-group">
              <span className="truncate">{t(cat.columns.find(c => c.key === config.groupBy)?.label ?? 'schedule.noGrouping')}</span>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NO_GROUP}>{t('schedule.noGrouping')}</SelectItem>
              {cat.columns.filter(c => c.kind === 'text').map(c => <SelectItem key={c.key} value={c.key}>{t(c.label)}</SelectItem>)}
            </SelectContent>
          </Select>
        </label>
        {config.groupBy && (
          <label className="max-md:order-2 flex shrink-0 cursor-pointer items-center gap-1 text-2xs text-muted-foreground" title={t('schedule.itemizeHint')}>
            <input type="checkbox" checked={config.itemize} onChange={e => setConfig({ itemize: e.target.checked })} data-testid="schedule-itemize" />
            {t('schedule.itemize')}
          </label>
        )}
        <Popover>
          <PopoverTrigger className="h-7 shrink-0 cursor-pointer rounded-md px-2 text-xs text-muted-foreground hover:bg-accent hover:text-foreground data-popup-open:bg-accent data-popup-open:text-foreground max-md:order-2" data-testid="schedule-columns">
            {t('schedule.columnsBtn')}
          </PopoverTrigger>
          <PopoverContent side="bottom" align="end" className="max-h-(--available-height) min-w-40 overflow-y-auto p-1" data-testid="schedule-columns-list">
            {cat.columns.map(c => (
              <label key={c.key} className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 hover:bg-accent pointer-coarse:py-2.5">
                <input type="checkbox" checked={config.columns.includes(c.key)}
                  onChange={e => setConfig({ columns: e.target.checked ? cat.columns.map(x => x.key).filter(k => k === c.key || config.columns.includes(k)) : config.columns.filter(k => k !== c.key) })} />
                {t(c.label)}
              </label>
            ))}
          </PopoverContent>
        </Popover>
        <button className="max-md:order-2 h-7 shrink-0 rounded-md px-2 text-2xs text-muted-foreground hover:bg-accent hover:text-foreground" onClick={exportCsv} title={t('schedule.csvHint')} data-testid="schedule-csv">{t('schedule.csv')}</button>
        <button className="max-md:order-2 h-7 shrink-0 rounded-md px-2 text-2xs text-muted-foreground hover:bg-accent hover:text-foreground" onClick={() => { void exportXlsx(); }} title={t('schedule.xlsxHint')} data-testid="schedule-xlsx">{t('schedule.xlsx')}</button>
        <button className="ml-1 max-md:ml-auto flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground" onClick={onClose} title={t('schedule.close')} data-testid="schedule-close"><X size={14} aria-hidden /></button>
      </div>

      {/* Table */}
      <div className="min-h-0 flex-1 overflow-auto">
        {rows.length === 0 ? (
          <div className="flex h-full items-center justify-center text-2xs text-muted-foreground">{t(query.trim() ? 'schedule.noMatch' : 'schedule.empty')}</div>
        ) : (
          <table className="w-full border-collapse text-2xs tabular-nums" data-testid="schedule-table">
            <thead className="sticky top-0 z-10 bg-[var(--panel-bg)]">
              <tr>
                {columns.map((c, i) => (
                  <th key={c.key} onClick={() => toggleSort(c.key)}
                    className={cn('cursor-pointer select-none whitespace-nowrap border-b border-border px-2 py-1 font-medium text-muted-foreground hover:text-foreground',
                      c.kind === 'text' ? 'text-left' : 'text-right')}>
                    {header[i]}{config.sort?.key === c.key ? (config.sort.dir === 1 ? ' ▲' : ' ▼') : ''}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {groups.map(g => (
                <GroupRows key={g.key} group={g} columns={columns} unit={unit} grouped={grouped}
                  groupLabel={`${t(cat.columns.find(c => c.key === config.groupBy)?.label ?? '')}: ${g.key || '—'}`}
                  selected={selected} totalLabel={t('schedule.subtotal')}
                  onClick={onRowClick} onDoubleClick={onRowDoubleClick} duplicate={duplicate}
                  editable={(r, column) => targetsOf(r, column).length > 0}
                  editor={(r, c) => editing?.row === rowKey(r) && editing.column === c.key && targetsOf(r, c.key).length > 0
                    ? <ScheduleCellEditor key={`${editing.row}|${c.key}`} column={c.key} label={t(c.label)} right={c.kind !== 'text'} targets={targetsOf(r, c.key)}
                        onMove={to => move(r, c.key, to)} onClose={() => setEditing(null)} />
                    : null} />
              ))}
              <tr className="sticky bottom-0 bg-[var(--panel-bg)] font-semibold">
                {columns.map((c, i) => (
                  <td key={c.key} className={cn('border-t border-border px-2 py-1', c.kind === 'text' ? 'text-left' : 'text-right')}>
                    {i === 0 ? `${t('schedule.total')} (${rows.length})` : c.total ? formatCell(grand[c.key], c.kind, unit, columnDigits(c, unit)) : ''}
                  </td>
                ))}
              </tr>
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}

/** (the doors of one curtain wall share its selection id) */
const rowKey = (r: ScheduleRow) => `${r.levelId}:${r.id}`;

function GroupRows({ group, columns, unit, grouped, groupLabel, selected, onClick, onDoubleClick, duplicate, editable, editor, totalLabel }: {
  group: RowGroup;
  columns: ScheduleCategory['columns'];
  unit: ReturnType<typeof getProjectUnits>;
  grouped: boolean;
  groupLabel: string;
  selected: Set<string>;
  onClick: (row: ScheduleRow, column: string, e: MouseEvent) => void;
  onDoubleClick: (row: ScheduleRow, column: string) => void;
  /** Said when the row's number is used twice. */
  duplicate: (row: ScheduleRow) => string | undefined;
  editable: (row: ScheduleRow, column: string) => boolean;
  editor: (row: ScheduleRow, column: ScheduleCategory['columns'][number]) => React.ReactNode;
  totalLabel: string;
}) {
  return (
    <>
      {grouped && (
        <tr className="bg-foreground/[0.04]">
          <td colSpan={columns.length} className="px-2 py-1 text-2xs font-semibold text-muted-foreground">{groupLabel} · {group.rows.length}</td>
        </tr>
      )}
      {group.rows.map(r => (
        <tr key={rowKey(r)} data-sid={r.sid} aria-selected={selected.has(r.sid)}
          className={cn('cursor-pointer select-none', selected.has(r.sid) ? 'bg-primary/20 shadow-[inset_3px_0_0_var(--primary)]' : 'hover:bg-accent/60')}>
          {columns.map(c => {
            const box = editor(r, c), twice = c.key === 'number' ? duplicate(r) : undefined;
            return (
              <td key={c.key} data-column={c.key} onClick={e => onClick(r, c.key, e)} onDoubleClick={() => onDoubleClick(r, c.key)}
                className={cn('whitespace-nowrap border-b border-border/30 px-2 py-[3px] pointer-coarse:py-2', c.kind === 'text' ? 'text-left' : 'text-right',
                  box ? 'p-0 pointer-coarse:p-0' : editable(r, c.key) && 'hover:shadow-[inset_0_0_0_1px_var(--border)]')}>
                {box ?? (
                  <Fragment>
                    {formatCell(r.values[c.key], c.kind, unit, columnDigits(c, unit))}
                    {twice && <span title={twice} aria-label={twice} role="img" data-testid="schedule-duplicate"><WarnIcon className="ml-1 inline size-3 text-warning" /></span>}
                  </Fragment>
                )}
              </td>
            );
          })}
        </tr>
      ))}
      {grouped && columns.some(c => c.total) && (
        <tr className="text-muted-foreground">
          {columns.map((c, i) => (
            <td key={c.key} className={cn('border-b border-border/60 px-2 py-[3px] italic', c.kind === 'text' ? 'text-left' : 'text-right')}>
              {i === 0 ? totalLabel : c.total ? formatCell(group.totals[c.key], c.kind, unit, columnDigits(c, unit)) : ''}
            </td>
          ))}
        </tr>
      )}
    </>
  );
}
