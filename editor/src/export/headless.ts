/**
 * The editor's exports without a browser (`bimdown export`): the same
 * builders as the Export menu, the Sheets panel and the Schedules panel, over
 * any DataSource, returning the files instead of downloading them.
 */
import '../elements/registerAll.ts';
import type { DataSource } from '../utils/dataSource.ts';
import { loadProject, loadGrids } from '../utils/loader.ts';
import { getProjectUnits } from '../utils/units.ts';
import { buildSheetSetPdf, buildSheetDxfFiles } from './exportSheets.ts';
import { buildPlanPdf } from './exportPdf.ts';
import { buildPlanDxfFiles } from './exportDxf.ts';
import { buildIfc } from './exportIfc.ts';
import { buildGlb } from './exportGltf.ts';
import { drawingLabel, drawingLang } from './drawing/labels.ts';
import type { FontLoader } from './drawing/pdfFont.ts';
import type { PaperSize } from './drawing/sheet.ts';
import type { DrawingDiscipline } from './drawing/types.ts';
import { scheduleWorkbook } from '../schedule/workbook.ts';
import { buildXlsx } from '../schedule/xlsx.ts';

export const EXPORT_FORMATS = ['sheets-pdf', 'sheets-dxf', 'pdf', 'dxf', 'ifc', 'ifc4', 'glb', 'xlsx'] as const;
export type ExportFormat = typeof EXPORT_FORMATS[number];

export interface HeadlessExportOptions {
  /** Name when project_metadata.json has no project_name (file names, title block). */
  name?: string;
  /** Drawing language (`en` / `zh`), default `en`. */
  lang?: string;
  /** pdf / dxf: only this level (default every level). */
  level?: string;
  /** pdf: A4 / A3 / A2 (default A3). */
  paper?: PaperSize;
  /** pdf / dxf: scale denominator, or `auto` (pdf default: largest that fits; dxf: 100). */
  scale?: number | 'auto';
  /** pdf: architecture (default) / structure / mep / all. */
  discipline?: DrawingDiscipline;
  /** sheets-*: only these sheet numbers or ids, in set order. */
  sheets?: string[];
  fontLoader?: FontLoader;
  date?: Date;
}

export interface ExportedFile { name: string; data: Uint8Array | string }

export interface HeadlessExportResult { files: ExportedFile[]; summary: string }

const safeName = (s: string) => s.replace(/[\\/:*?"<>|]+/g, '_').trim() || 'project';

/** Export a project; throws with a readable message when there is nothing to export. */
export async function exportProject(ds: DataSource, format: ExportFormat, opts: HeadlessExportOptions = {}): Promise<HeadlessExportResult> {
  const project = await loadProject(ds);
  const grids = await loadGrids(ds);
  const projectName = project.metadata.project_name || opts.name || 'project';
  const name = safeName(projectName);
  const lang = drawingLang(opts.lang || 'en');
  const date = opts.date ?? new Date();
  const levelIds = new Set(project.levels.map(l => l.id));
  if (opts.level && !levelIds.has(opts.level)) {
    throw new Error(`No level ${opts.level} (levels: ${[...levelIds].join(', ') || 'none'})`);
  }
  const plan = { scope: opts.level ? 'current' as const : 'all' as const, levelId: opts.level, grids, lang, projectName, date };

  switch (format) {
    case 'sheets-pdf':
    case 'sheets-dxf': {
      const set = project.sheets ?? { sheets: [], viewports: [] };
      if (!set.sheets.length) throw new Error('No sheets: add them to global/sheet.csv and global/sheet_viewport.csv first');
      let sheetIds: string[] | undefined;
      if (opts.sheets?.length) {
        const want = new Set(opts.sheets);
        sheetIds = set.sheets.filter(s => want.has(s.number) || want.has(s.id)).map(s => s.id);
        const known = new Set(set.sheets.flatMap(s => [s.number, s.id]));
        const missing = opts.sheets.filter(s => !known.has(s));
        if (missing.length) throw new Error(`No sheet ${missing.join(', ')} (sheets: ${set.sheets.map(s => s.number).join(', ')})`);
      }
      const sheetOpts = { grids, lang, projectName, date, sheetIds, fontLoader: opts.fontLoader };
      if (format === 'sheets-pdf') {
        const r = await buildSheetSetPdf(project, name, sheetOpts);
        if (!r) throw new Error('No sheets to export');
        return { files: [{ name: `${name}-sheets.pdf`, data: new Uint8Array(r.bytes) }], summary: `${r.pages} sheet(s)` };
      }
      const files = buildSheetDxfFiles(project, name, sheetOpts).map(([n, data]) => ({ name: n, data }));
      return { files, summary: `${files.length} sheet(s), paper mm` };
    }
    case 'pdf': {
      const r = await buildPlanPdf(project, name, {
        ...plan, discipline: opts.discipline ?? 'architecture', paper: opts.paper ?? 'A3', scale: opts.scale ?? 'auto', dimensions: true, fontLoader: opts.fontLoader,
      });
      if (!r) throw new Error('No plan has anything to draw');
      return { files: [{ name: `${name}.pdf`, data: new Uint8Array(r.bytes) }], summary: `${r.pages} plan(s) at 1:${r.scale} on ${opts.paper ?? 'A3'}` };
    }
    case 'dxf': {
      const scale = typeof opts.scale === 'number' ? opts.scale : 100;
      const files = buildPlanDxfFiles(project, name, { ...plan, discipline: 'all', scale }).map(([n, data]) => ({ name: n, data }));
      if (!files.length) throw new Error('No plan has anything to draw');
      return { files, summary: `${files.length} plan(s), model coordinates, text for 1:${scale}` };
    }
    case 'ifc':
    case 'ifc4': {
      const data = await buildIfc(project, name, { grids, schema: format === 'ifc4' ? 'IFC4' : 'IFC2X3' });
      return { files: [{ name: `${name}.ifc`, data }], summary: format === 'ifc4' ? 'IFC4' : 'IFC 2x3' };
    }
    case 'glb': {
      const glb = await buildGlb(project, name);
      return { files: [{ name: `${name}.glb`, data: new Uint8Array(glb) }], summary: 'binary glTF' };
    }
    case 'xlsx': {
      const sheets = scheduleWorkbook(project, getProjectUnits({ project }), key => drawingLabel(lang, key), { lang });
      if (!sheets.length) throw new Error('No schedule has any rows');
      const blob = await buildXlsx(sheets);
      return { files: [{ name: `${name}-schedules.xlsx`, data: new Uint8Array(await blob.arrayBuffer()) }], summary: `${sheets.length} schedule(s): ${sheets.map(s => s.name).join(', ')}` };
    }
  }
}
