import i18next from 'i18next';
import { showNotice } from '../state/modifyUi.ts';
import type { EditorState } from '../state/editorTypes.ts';
import type { MergeClash } from '../utils/dataSource.ts';

const OTHER: Record<string, string> = { sheet: 'undo.sheet', sheet_viewport: 'undo.viewport', view: 'undo.section', mep_system: 'undo.system', type_layer: 'undo.type', underlay: 'snap.underlay' };
/** Tables of one step are saved one by one: what comes within this time is said together. */
const TOGETHER_MS = 1500;
let recent: Array<{ what: string; how: MergeClash['how'] }> = [];
let last = 0;

function nameOf({ project, document }: EditorState, table: string, id: string): string {
  if (table === 'project_metadata') return i18next.t('undo.projectInfo');
  const [folder, name] = table.split('/') as [string, string];
  if (name === 'level') return project?.levels.find(l => l.id === id)?.name || id;
  if (name.endsWith('_type')) return project?.types?.types.find(t => t.id === id)?.name || id;
  const layer = (folder === 'global' ? project?.globalLayers : project?.floors.get(folder)?.layers)?.find(l => l.tableName === name);
  const attrs = (document?.levelId === folder ? document.elements.get(id)?.attrs : undefined) ?? layer?.csvRows.get(id);
  return `${i18next.t(OTHER[name] ?? `layer.${name}`)} ${attrs?.number || id}`.trim();
}

/** The user and someone else (an AI run, another window) changed the same thing at once: says whose stands. */
export function noticeOfClash(state: EditorState, table: string, clashes: MergeClash[]): void {
  if (Date.now() - last > TOGETHER_MS) recent = [];
  last = Date.now();
  recent.push(...clashes.map(c => ({ what: nameOf(state, table, c.id), how: c.how })));
  const { what, how } = recent[0]!;
  const more = new Set(recent.map(r => r.what)).size - 1;
  showNotice(`notice.clash.${recent.every(r => r.how === how) ? how : 'changed'}`, { what: more ? i18next.t('notice.clash.more', { what, count: more }) : what });
}
