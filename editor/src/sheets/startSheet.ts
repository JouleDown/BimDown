/** A new sheet with one view on it, on paper that fits: number, scale, title and people fill themselves. */
import { composeSheet, extentOf, sheetFrame, type SheetDrawings } from '../export/drawing/sheetCompose.ts';
import { newSheet, nextViewportId } from './sheetsIO.ts';
import type { SheetDef, SheetPaper, SheetSet, ViewportDef } from './sheetTypes.ts';

export type ViewSpec = Pick<ViewportDef, 'type' | 'levelId' | 'viewId' | 'schedule' | 'discipline'>;

/** What offices print buildings of growing size on. */
const STEPS: [scale: number, papers: SheetPaper[]][] = [
  [50, ['A3']], [100, ['A3', 'A2', 'A1']], [150, ['A1']], [200, ['A1', 'A0']],
  [300, ['A1', 'A0']], [500, ['A1', 'A0']], [1000, ['A1', 'A0']], [2000, ['A1', 'A0']],
];

export const viewportOf = (set: SheetSet, sheetId: string, spec: ViewSpec): ViewportDef =>
  ({ id: nextViewportId(set), sheetId, ...spec, scale: 100, x: 0, y: 0, title: '' });

/**
 * One new sheet per view, all on the same paper at the same scale: the set's
 * paper when the views fit it at a usual scale, else the smallest that does.
 */
export function startSheets(set: SheetSet, specs: ViewSpec[], drawings: SheetDrawings): { set: SheetSet; ids: string[] } {
  /** The view alone on a sheet at (0, 0), its title included. */
  const extent = (sheet: SheetDef, vp: ViewportDef, scale: number) =>
    extentOf(composeSheet(sheet, { sheets: [sheet], viewports: [{ ...vp, sheetId: sheet.id, scale }] }, drawings).viewports[0]);
  const probe = newSheet(set);
  const fits = (paper: SheetPaper, scale: number) => {
    const sheet = { ...probe, paper }, { area } = sheetFrame(paper);
    return specs.every(s => { const e = extent(sheet, viewportOf(set, sheet.id, s), scale); return e.w <= area.w && e.h <= area.h; });
  };
  const used = set.sheets.at(-1)?.paper;
  const all = STEPS.flatMap(([scale, papers]) => papers.map(paper => ({ scale, paper })));
  const pick = (used && STEPS.filter(([scale]) => scale <= 200).map(([scale]) => ({ scale, paper: used })).find(o => fits(o.paper, o.scale)))
    || all.find(o => fits(o.paper, o.scale)) || all[all.length - 1];

  const ids: string[] = [];
  let next = set;
  for (const spec of specs) {
    const sheet = newSheet(next, pick.paper, spec.discipline);
    const vp = viewportOf(next, sheet.id, spec), { area } = sheetFrame(sheet.paper), e = extent(sheet, vp, pick.scale);
    const round = (v: number) => Math.round(v * 10) / 10;
    ids.push(sheet.id);
    next = {
      sheets: [...next.sheets, sheet],
      viewports: [...next.viewports, { ...vp, scale: pick.scale, x: round(area.x + area.w / 2 - e.x - e.w / 2), y: round(area.y + area.h / 2 - e.y - e.h / 2) }],
    };
  }
  return { set: next, ids };
}
