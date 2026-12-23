/**
 * What a project keeps beside its elements and levels: saved sections, sheets
 * with their viewports, MEP systems, annotations of sections / elevations and
 * the title-block fields. Each edit of one is an undo step of its own; setting
 * a part bumps its save counter, on which EditorShell writes its file.
 */
import type { CsvRow, LayerData, ProjectData, ProjectMetadata, SystemDef } from '../types.ts';
import type { SheetSet } from '../sheets/sheetTypes.ts';
import type { SectionDef, ViewsState } from '../views/viewTypes.ts';
import { createCommand, pushCommand, type EditCommand } from '../model/history.ts';
import { applyChange, near, rebaseList, rebaseStep } from '../model/rebase.ts';
import type { EditorState } from './editorTypes.ts';

export interface ProjectParts {
  sections: SectionDef[];
  sheets: SheetSet;
  mepSystems: SystemDef[];
  viewAnnotations: LayerData[];
  metadata: ProjectMetadata;
}
export type PartKey = keyof ProjectParts;
export type PartEdit = { [K in PartKey]: { key: K; before: ProjectParts[K]; after: ProjectParts[K] } }[PartKey];

const SAVE_SEQ = {
  sections: 'sectionsSaveSeq', sheets: 'sheetsSaveSeq', mepSystems: 'mepSystemsSaveSeq',
  viewAnnotations: 'viewAnnotationsSaveSeq', metadata: 'metadataSaveSeq',
} as const satisfies Record<PartKey, keyof ViewsState>;

const valueOf = <K extends PartKey>(project: ProjectData, key: K): ProjectParts[K] =>
  (project[key] ?? (key === 'sheets' ? { sheets: [], viewports: [] } : [])) as ProjectParts[K];

/** The project with a part replaced. `save`: an edit made here, to be written; not a reload of its file. */
export function setPart<K extends PartKey>(state: EditorState, key: K, value: ProjectParts[K], save: boolean): EditorState {
  if (!state.project) return state;
  const { views } = state;
  const open = views.open;
  // Close the pane if its section is gone
  const gone = key === 'sections' && open?.kind === 'section' && !(value as SectionDef[]).some(s => s.id === open.id);
  return {
    ...state,
    project: { ...state.project, [key]: value },
    views: { ...views, open: gone ? null : open, ...(save ? { [SAVE_SEQ[key]]: views[SAVE_SEQ[key]] + 1 } : {}) },
  };
}

/** A user's edit of a part: set, saved and pushed as one undo step. */
export function editPart<K extends PartKey>(state: EditorState, key: K, value: ProjectParts[K], description: string): EditorState {
  if (!state.project || state.readonly) return state;
  const before = valueOf(state.project, key);
  const next = setPart(state, key, value, true);
  if (key !== 'viewAnnotations' && JSON.stringify(before) === JSON.stringify(value)) return next;
  const part = { key, before, after: value } as PartEdit;
  return {
    ...next,
    history: pushCommand(state.history, { ...createCommand(description, new Map(), new Map()), part }),
  };
}

/** Take a part's edit back, or do it again; once others changed the model, only what the step changed itself. */
export function stepPart(state: EditorState, cmd: EditCommand, undo: boolean): EditorState {
  if (!state.project || !cmd.part) return state;
  const p = cmd.part;
  const from = undo ? p.after : p.before, to = undo ? p.before : p.after;
  const now = valueOf(state.project, p.key);
  return setPart(state, p.key, stepValue(p.key, now, from, to, !!cmd.external) as ProjectParts[typeof p.key], true);
}

function stepValue(key: PartKey, now: unknown, from: unknown, to: unknown, external: boolean): unknown {
  switch (key) {
    // (always by field: numbering lives in the metadata too, and is no step)
    case 'metadata': return applyChange(now as ProjectMetadata, from as ProjectMetadata, to as ProjectMetadata);
    case 'viewAnnotations': return stepLayers(now as LayerData[], from as LayerData[], to as LayerData[]);
    case 'sheets': {
      if (!external) return to;
      const [n, a, b] = [now, from, to] as SheetSet[];
      const viewports = rebaseList(n.viewports, a.viewports, b.viewports, undefined, isSameRow);
      // (a sheet that holds someone else's view stays with it)
      const sheets = rebaseList(n.sheets, a.sheets, b.sheets, id => viewports.some(v => v.sheetId === id), isSameRow);
      const ids = new Set(sheets.map(s => s.id)), had = new Set(n.viewports.map(v => v.id));
      // A view comes back with its sheet, not on another one that has taken the id
      const other = new Set(b.sheets.filter(s => sheets.some(x => x.id === s.id && !isSameRow(x, s)) && !a.sheets.some(x => x.id === s.id)).map(s => s.id));
      return { sheets, viewports: viewports.filter(v => ids.has(v.sheetId) && (had.has(v.id) || !other.has(v.sheetId))) };
    }
    default: return external ? rebaseList(now as { id: string }[], from as { id: string }[], to as { id: string }[], undefined, isSameRow) : to;
  }
}

/** Whether two rows with one id are the same sheet, view on a sheet, section or system, not another that has taken the id since. */
function isSameRow(a: object, b: object): boolean {
  const [x, y] = [a, b] as [Record<string, unknown>, Record<string, unknown>];
  const same = (...keys: string[]) => near(keys.map(k => x[k]), keys.map(k => y[k]));
  if ('sheetId' in x) return same('sheetId', 'type', 'levelId', 'viewId', 'schedule');
  if ('paper' in x) return same('number') || (!!x.name && same('name'));
  return 'start' in x ? same('start', 'end') : same('system_type');
}

const PLACE = ['view_id', 'x', 'y', 'start_x', 'start_y', 'end_x', 'end_y'];
/** The same for a note, tag or dimension of a view: in the same place. */
const isSameNote = (a: CsvRow, b: CsvRow) => near(PLACE.map(k => a[k] && (Number(a[k]) || a[k])), PLACE.map(k => b[k] && (Number(b[k]) || b[k])));

/** How many rows a step has left as others have made them. */
export function rowsLeft(state: EditorState, cmd: EditCommand, undo: boolean): number {
  const p = cmd.part;
  if (!p || !state.project || p.key === 'metadata' || p.key === 'viewAnnotations') return 0;
  const lists = (v: unknown) => (Array.isArray(v) ? [v] : [(v as SheetSet).sheets, (v as SheetSet).viewports]) as { id: string }[][];
  const [from, to] = [undo ? p.after : p.before, undo ? p.before : p.after].map(lists) as [{ id: string }[][], { id: string }[][]];
  return lists(valueOf(state.project, p.key)).reduce((n, rows, i) => n + rows.filter(r => {
    const a = from[i]!.find(x => x.id === r.id), b = to[i]!.find(x => x.id === r.id);
    return (a && !b) || (!a && b && !isSameRow(r, b));
  }).length, 0);
}

/** Row by row; a table left empty stays as an empty layer, so that its file is cleared too. */
function stepLayers(now: LayerData[], from: LayerData[], to: LayerData[]): LayerData[] {
  const rows = (layers: LayerData[], table: string) => layers.find(l => l.tableName === table)?.csvRows ?? new Map<string, CsvRow>();
  const tables = [...new Set([...now, ...to].map(l => l.tableName))];
  return tables.map(table => {
    const layer = now.find(l => l.tableName === table) ?? to.find(l => l.tableName === table)!;
    const csvRows = new Map(rows(now, table));
    for (const [id, row] of rebaseStep(csvRows, rows(from, table), rows(to, table), isSameNote)) if (row) csvRows.set(id, row); else csvRows.delete(id);
    return { ...layer, csvRows };
  });
}
