import { X } from 'lucide-react';
import { metre } from '../annotation/geometry.ts';
import type { ProjectUnit } from '../types.ts';
import { exportUnitOf, useDisplayUnit } from '../utils/displayUnit.ts';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useProjectName } from '../state/projectName.ts';
import { useEditorState, useEditorDispatch } from '../state/EditorContext.tsx';
import { LAYER_STYLES } from '../types.ts';
import { getProjectUnits } from '../utils/units.ts';
import { triggerDownload } from '../export/download.ts';
import {
  SCHEDULES, rowsInUnit, scheduleRows, scheduleGroups, totalsOf, formatCell, unitSuffix, scheduleCsv, columnDigits,
  type ScheduleCategory, type ScheduleRow, type RowGroup,
} from '../schedule/schedules.ts';
import { buildXlsx } from '../schedule/xlsx.ts';
import { scheduleWorkbook, defaultScheduleConfig, type ScheduleConfig } from '../schedule/workbook.ts';
import { elementBounds } from '../schedule/quantities.ts';
import { toElementId } from '../model/ids.ts';
import { parseLayer } from '../model/parse.ts';
import ToolScroller from './ToolScroller.tsx';
import { Select, SelectContent, SelectItem, SelectTrigger } from './ui/select';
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

/** The schedule a discipline opens on (Structure: columns, not rooms). */
const DISCIPLINE_SCHEDULE: Record<string, string> = { structure: 'columns', mep: 'mep' };

/**
 * Schedule view: element lists per category across all levels with
 * configurable columns, grouping with subtotals, totals and sorting. A row
 * click selects the element in the plan (switching level when needed).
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
  const [catKey, setCatKeyState] = useState(() =>
    saved.catKey && SCHEDULES.some(c => c.key === saved.catKey) ? saved.catKey
      : DISCIPLINE_SCHEDULE[state.activeDiscipline ?? ''] ?? SCHEDULES[0].key);
  const [configs, setConfigsState] = useState<Record<string, Config>>(saved.configs);
  const setCatKey = (k: string) => { setCatKeyState(k); saveScheduleSettings(state.modelName, { catKey: k, configs }); };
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
  const rows = useMemo(() => rowsInUnit(stored, cat, project, unit), [stored, cat, project, unit]);

  const columns = cat.columns.filter(c => config.columns.includes(c.key));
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

  const select = (sid: string, levelId: string, sids: string[] = [sid]) => {
    const raw = toElementId(sid);
    const zoom = (el: Parameters<typeof elementBounds>[0] | undefined) => {
      if (!el) return;
      const b = elementBounds(el);
      const pad = 3 * metre();
      const h = Math.max(b.maxY - b.minY, 6 * metre()) + 2 * pad;
      // The panel covers the lower part of the canvas: extend the box downwards
      // so the element lands in the visible upper part
      window.dispatchEvent(new CustomEvent(ZOOM_TO_EVENT, { detail: { minX: b.minX - pad - 4 * metre(), minY: b.minY - pad - h * 0.9, maxX: b.maxX + pad + 4 * metre(), maxY: b.maxY + pad } }));
    };
    if (levelId === 'global') {
      dispatch({ type: 'SELECT', ids: sids });
      for (const gl of state.project?.globalLayers ?? []) zoom(parseLayer(gl).find(e => e.id === raw));
      return;
    }
    if (levelId !== state.currentLevel) {
      dispatch({ type: 'SET_LEVEL', levelId });
      // The plan re-initialises its document for the new level on the next render
      setTimeout(() => {
        dispatch({ type: 'SELECT', ids: sids });
        const floor = state.project?.floors.get(levelId);
        if (floor) for (const l of floor.layers) zoom(parseLayer(l).find(e => e.id === raw));
      }, 50);
      return;
    }
    dispatch({ type: 'SELECT', ids: sids });
    zoom(state.document?.elements.get(raw));
  };
  /** A collapsed row selects its members on its level. */
  const selectRow = (r: ScheduleRow) => select(r.sid, r.levelId, r.members?.filter(m => m.levelId === r.levelId).map(m => m.sid) ?? [r.sid]);

  const exportCsv = () => {
    const to = exportUnitOf(project);
    const csv = scheduleCsv(grouping(rowsInUnit(stored, cat, project, to)), columns, headerIn(to), t('schedule.total'), to);
    triggerDownload(new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' }), `${fileSafe(projectName)}-${cat.key}.csv`);
  };
  const exportXlsx = async () => {
    // One sheet per schedule with the user's columns / grouping for each
    if (!state.project) return;
    const sheets = scheduleWorkbook(state.project, project, t, { configs, showIn: exportUnitOf(project), live: { levelId: state.document?.levelId, elements: state.document?.elements } });
    if (sheets.length === 0) return;
    triggerDownload(await buildXlsx(sheets), `${fileSafe(projectName)}-schedules.xlsx`);
  };

  const toggleSort = (key: string) => {
    const s = config.sort;
    setConfig({ sort: !s || s.key !== key ? { key, dir: 1 } : s.dir === 1 ? { key, dir: -1 } : null });
  };

  const selectedRaw = new Set([...state.selectedIds]);

  return (
    <div data-testid="schedule-panel" data-canvas-overlay="bottom"
      className="absolute inset-x-3 bottom-3 compact:bottom-[80px] short:bottom-3 z-40 flex h-[44%] short:h-[calc(100%-1.5rem)] min-h-[220px] flex-col overflow-hidden glass-panel rounded-xl border border-border shadow-[var(--shadow-panel)] animate-in fade-in slide-in-from-bottom-2 duration-200">
      {/* Header: categories + actions */}
      <div className="flex shrink-0 items-center gap-1 border-b border-border/60 px-2 py-1.5 max-md:flex-wrap">
        <Icon name="schedule" width={16} height={16} className="text-muted-foreground" />
        <span className="mr-1 text-2xs font-semibold">{t('schedule.title')}</span>
        <ToolScroller className="flex-1 max-md:order-1 max-md:basis-full">
          {SCHEDULES.map(c => (
            <button key={c.key} aria-pressed={c.key === catKey}
              ref={c.key === catKey ? showTab : undefined}
              className={cn('h-7 shrink-0 rounded-md px-2 text-2xs transition-colors',
                c.key === catKey ? 'bg-[var(--accent-dim)] font-medium text-primary' : 'text-muted-foreground hover:bg-accent hover:text-foreground')}
              onClick={() => setCatKey(c.key)}>
              {t(c.label)}
            </button>
          ))}
        </ToolScroller>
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
        <button className="max-md:order-2 h-7 shrink-0 rounded-md px-2 text-2xs text-muted-foreground hover:bg-accent hover:text-foreground" onClick={exportCsv} data-testid="schedule-csv">CSV</button>
        <button className="max-md:order-2 h-7 shrink-0 rounded-md px-2 text-2xs text-muted-foreground hover:bg-accent hover:text-foreground" onClick={() => { void exportXlsx(); }} data-testid="schedule-xlsx">XLSX</button>
        <button className="ml-1 max-md:ml-auto flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground" onClick={onClose} title={t('schedule.close')} data-testid="schedule-close"><X size={14} aria-hidden /></button>
      </div>

      {/* Table */}
      <div className="min-h-0 flex-1 overflow-auto">
        {rows.length === 0 ? (
          <div className="flex h-full items-center justify-center text-2xs text-muted-foreground">{t('schedule.empty')}</div>
        ) : (
          <table className="w-full border-collapse text-2xs tabular-nums" data-testid="schedule-table">
            <thead className="sticky top-0 z-10 bg-[var(--panel-bg,var(--background))]">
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
                  selected={selectedRaw} onSelect={selectRow} totalLabel={t('schedule.subtotal')} />
              ))}
              <tr className="sticky bottom-0 bg-[var(--panel-bg,var(--background))] font-semibold">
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

function GroupRows({ group, columns, unit, grouped, groupLabel, selected, onSelect, totalLabel }: {
  group: RowGroup;
  columns: ScheduleCategory['columns'];
  unit: ReturnType<typeof getProjectUnits>;
  grouped: boolean;
  groupLabel: string;
  selected: Set<string>;
  onSelect: (row: ScheduleRow) => void;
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
        <tr key={r.sid} data-sid={r.sid}
          className={cn('cursor-pointer hover:bg-accent/60', selected.has(r.sid) && 'bg-[var(--accent-dim)]')}
          onClick={() => onSelect(r)}>
          {columns.map(c => (
            <td key={c.key} className={cn('whitespace-nowrap border-b border-border/30 px-2 py-[3px]', c.kind === 'text' ? 'text-left' : 'text-right')}>
              {formatCell(r.values[c.key], c.kind, unit, columnDigits(c, unit))}
            </td>
          ))}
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
