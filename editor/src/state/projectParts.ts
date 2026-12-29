/**
 * What a project keeps beside its elements and levels: saved sections, sheets
 * with their viewports, MEP systems, annotations of sections / elevations and
 * the title-block fields. Each edit of one is an undo step of its own; setting
 * a part bumps its save counter, on which EditorShell writes its file.
 */
import type { CsvRow, LayerData, ProjectData, ProjectMetadata, SystemDef } from '../types.ts';
import { isUntouched } from '../sheets/sheetsIO.ts';
import type { SheetDef, SheetSet } from '../sheets/sheetTypes.ts';
import type { SectionDef, ViewsState } from '../views/viewTypes.ts';
import { createCommand, pushCommand, type EditCommand } from '../model/history.ts';
import { applyChange, isUntouched as unchanged, near, rebaseList, rebaseStep, stepOn } from '../model/rebase.ts';
import type { EditorState } from './editorTypes.ts';
import { alike } from './sameValue.ts';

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
  const there = (id: string) => key !== 'sections' || (value as SectionDef[]).some(s => s.id === id);
  const gone = open?.kind === 'section' && !there(open.id);
  return {
    ...state,
    project: { ...state.project, [key]: value },
    views: { ...views, open: gone ? null : open, section: views.section && there(views.section) ? views.section : null, ...(save ? { [SAVE_SEQ[key]]: views[SAVE_SEQ[key]] + 1 } : {}) },
  };
}

const shows = (type: 'plan' | 'section', id: string) => (v: SheetSet['viewports'][number]) => v.type === type && (type === 'plan' ? v.levelId : v.viewId) === id;

/** Set each part and keep what it was. */
function setParts(state: EditorState, parts: [PartKey, unknown][]): { next: EditorState; edits: PartEdit[] } {
  const edits = parts.map(([key, after]) => ({ key, before: valueOf(state.project!, key), after }) as PartEdit);
  return { next: edits.reduce((s, e) => setPart(s, e.key, e.after, true), state), edits };
}

/** The state without the views of a deleted level or section on the sheets, and the edit that took them away. */
export function withoutViewports(state: EditorState, type: 'plan' | 'section', id: string): { next: EditorState; edits: PartEdit[] } {
  const sheets = state.project?.sheets;
  if (!sheets?.viewports.some(shows(type, id))) return { next: state, edits: [] };
  const viewports = sheets.viewports.filter(v => !shows(type, id)(v));
  // A sheet that held nothing but a deleted level's plans goes too, unless the user has put something of their own on it
  const emptied = (s: SheetDef) => type === 'plan' && sheets.viewports.some(v => v.sheetId === s.id) && !viewports.some(v => v.sheetId === s.id);
  const stay = sheets.sheets.filter(s => !emptied(s));
  return setParts(state, [['sheets', { ...sheets, sheets: sheets.sheets.filter(s => !emptied(s) || !isUntouched(s, stay)), viewports }]]);
}

/** Delete a section with its views on sheets and the notes drawn on it, in one step. */
export function removeSection(state: EditorState, id: string): EditorState {
  const { project } = state;
  if (!project || state.readonly || !project.sections?.some(s => s.id === id)) return state;
  const parts: [PartKey, unknown][] = [['sections', project.sections.filter(s => s.id !== id)]];
  const notes = project.viewAnnotations ?? [];
  if (notes.some(l => [...l.csvRows.values()].some(r => r.view_id === id))) {
    parts.push(['viewAnnotations', notes.map(l => ({ ...l, csvRows: new Map([...l.csvRows].filter(([, r]) => r.view_id !== id)) }))]);
  }
  const a = setParts(state, parts), b = withoutViewports(a.next, 'section', id);
  const [part, ...also] = [...a.edits, ...b.edits];
  return { ...b.next, history: pushCommand(state.history, { ...createCommand('Delete section', new Map(), new Map()), part, also }) };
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
  if (!state.project) return state;
  return partsOf(cmd).reduce((s, p) => {
    const from = undo ? p.after : p.before, to = undo ? p.before : p.after;
    return setPart(s, p.key, stepValue(p.key, valueOf(s.project!, p.key), from, to, !!cmd.external) as ProjectParts[typeof p.key], true);
  }, state);
}

const partsOf = (cmd: EditCommand): PartEdit[] => [...(cmd.part ? [cmd.part] : []), ...cmd.also ?? []];

/** The parts a step changed, as they are in the states before and after it (realizedStep.ts). */
export function realizedParts(cmd: EditCommand, old: EditorState, made: EditorState): Pick<EditCommand, 'part' | 'also'> {
  if (!old.project || !made.project) return {};
  const [part, ...also] = partsOf(cmd)
    .map(({ key }) => ({ key, before: valueOf(old.project!, key), after: valueOf(made.project!, key) }) as PartEdit)
    .filter(p => !alike(p.before, p.after));
  return { part, ...(also.length > 0 ? { also } : {}) };
}

function stepValue(key: PartKey, now: unknown, from: unknown, to: unknown, external: boolean): unknown {
  switch (key) {
    // (always by field: numbering lives in the metadata too, and is no step)
    case 'metadata': return external ? stepOn(now as ProjectMetadata, from as ProjectMetadata, to as ProjectMetadata).next : applyChange(now as ProjectMetadata, from as ProjectMetadata, to as ProjectMetadata);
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

const listsOf = (v: unknown) => (Array.isArray(v) ? [v] : [(v as SheetSet).sheets, (v as SheetSet).viewports]) as { id: string }[][];

/** Whether the row a key of `rowsLeft` names is there. */
export function isRowThere({ project }: EditorState, key: string): boolean {
  const [part, list, ...rest] = key.split('/') as [PartKey, string, ...string[]], id = rest.join('/');
  if (!project || part === 'metadata') return !!project;
  if (part === 'viewAnnotations') return !!project.viewAnnotations?.some(l => l.tableName === list && l.csvRows.has(id));
  return listsOf(valueOf(project, part))[Number(list)]!.some(r => r.id === id);
}

/** The rows a step has left as others have made them, by key. */
export function rowsLeft(before: EditorState, state: EditorState, cmd: EditCommand, undo: boolean): string[] {
  return partsOf(cmd).flatMap(p => partRowsLeft(before, state, p, undo).map(id => `${p.key}/${id}`));
}

function partRowsLeft(before: EditorState, state: EditorState, p: PartEdit, undo: boolean): string[] {
  if (!state.project || !before.project) return [];
  const changed = (now: object | undefined, a: object | undefined, b: object | undefined) => !!a && !!b && !near(a, b) && (!now || stepOn(now, a, b).left);
  if (p.key === 'metadata') return changed(before.project.metadata, undo ? p.after : p.before, undo ? p.before : p.after) ? ['fields'] : [];
  if (p.key === 'viewAnnotations') {
    const rows = (layers: LayerData[]) => new Map(layers.flatMap(l => [...l.csvRows].map(([id, r]) => [`${l.tableName}/${id}` as string, r] as const)));
    const had = rows(before.project.viewAnnotations ?? []), [a, b] = [undo ? p.after : p.before, undo ? p.before : p.after].map(rows) as [Map<string, CsvRow>, Map<string, CsvRow>];
    return [...a].filter(([id, r]) => { const cur = had.get(id); return b.has(id) ? changed(cur, r, b.get(id)) : !!cur && !unchanged(cur, r, isSameNote); }).map(([id]) => id);
  }
  const [from, to] = [undo ? p.after : p.before, undo ? p.before : p.after].map(listsOf) as [{ id: string }[][], { id: string }[][]];
  const had = listsOf(valueOf(before.project, p.key));
  const edited = from.flatMap((rows, i) => rows.filter(a => changed(had[i]!.find(x => x.id === a.id), a, to[i]!.find(x => x.id === a.id))).map(a => `${i}/${a.id}`));
  return [...edited, ...listsOf(valueOf(state.project, p.key)).flatMap((rows, i) => rows.filter(r => {
    const a = from[i]!.find(x => x.id === r.id), b = to[i]!.find(x => x.id === r.id);
    return (a && !b) || (!a && b && !isSameRow(r, b));
  }).map(r => `${i}/${r.id}`))];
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
