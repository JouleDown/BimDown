/**
 * The schedules workbook (Schedules panel → Excel, `bimdown export xlsx`): one
 * sheet per schedule with its columns / grouping / sort, subtotals and a total.
 */
import type { CanonicalElement } from '../model/elements.ts';
import type { ProjectData, ProjectUnit } from '../types.ts';
import { LAYER_STYLES } from '../types.ts';
import type { DrawingLang } from '../export/drawing/labels.ts';
import {
  SCHEDULES, rowsInUnit, scheduleRows, scheduleGroups, totalsOf, unitSuffix, roundValue,
  type ScheduleCategory, type SortState,
} from './schedules.ts';
import type { XlsxCell, XlsxSheet } from './xlsx.ts';

export interface ScheduleConfig { columns: string[]; groupBy: string; sort: SortState; itemize: boolean }

export function defaultScheduleConfig(cat: ScheduleCategory): ScheduleConfig {
  return { columns: cat.columns.filter(c => c.defaultOn !== false).map(c => c.key), groupBy: cat.groupBy ?? '', sort: cat.sort ?? null, itemize: cat.itemize !== false };
}

export interface WorkbookOptions {
  /** Per-schedule settings (key → config); default each schedule's defaults. */
  configs?: Record<string, ScheduleConfig>;
  /** The level being edited, with its unsaved elements. */
  live?: { levelId?: string; elements?: Map<string, CanonicalElement> };
  lang?: DrawingLang;
  /** Write measures in this unit instead of the project's. */
  showIn?: ProjectUnit;
}

/** Workbook sheets for every schedule that has rows. */
export function scheduleWorkbook(project: ProjectData, stored: ProjectUnit, t: (key: string) => string, opts: WorkbookOptions = {}): XlsxSheet[] {
  const unit = opts.showIn ?? stored;
  const displayName = (table: string) => {
    const s = LAYER_STYLES[table];
    return s ? t(`display.${s.displayName}`) : table;
  };
  return SCHEDULES.map((c): XlsxSheet | null => {
    const cfg = opts.configs?.[c.key] ?? defaultScheduleConfig(c);
    const cols = c.columns.filter(col => cfg.columns.includes(col.key));
    const all = rowsInUnit(scheduleRows(c, project, stored, displayName, opts.live?.levelId, opts.live?.elements, opts.lang), c, stored, unit);
    if (all.length === 0) return null;
    const gs = scheduleGroups(all, cols, cfg.groupBy, cfg.sort, cfg.itemize, t('type.varies'));
    const out: XlsxCell[][] = [cols.map(col => {
      const u = unitSuffix(col.kind, unit);
      return u ? `${t(col.label)} (${u})` : t(col.label);
    })];
    const bold = [0];
    for (const g of gs) {
      for (const r of g.rows) out.push(cols.map(col => roundValue(r.values[col.key], col, unit) ?? ''));
      if (gs.length > 1) {
        bold.push(out.length);
        out.push(cols.map((col, i) => (i === 0 ? `${t('schedule.total')}: ${g.key || '—'}` : col.total ? roundValue(g.totals[col.key], col, unit) : '')));
      }
    }
    const tot = totalsOf(all, cols);
    bold.push(out.length);
    out.push(cols.map((col, i) => (i === 0 ? t('schedule.total') : col.total ? roundValue(tot[col.key], col, unit) : '')));
    return { name: t(c.label), rows: out, boldRows: bold };
  }).filter((s): s is XlsxSheet => s !== null);
}
