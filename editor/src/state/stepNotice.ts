/** What an undo or redo did, in a few words, for the steps that are not plainly seen on the canvas. */
import type { CanonicalElement } from '../model/elements.ts';
import type { EditCommand } from '../model/history.ts';
import type { Level } from '../types.ts';
import type { SheetSet } from '../sheets/sheetTypes.ts';
import { levelLabel, systemLabel } from '../model/displayNames.ts';
import type { EditorState } from './editorTypes.ts';

type T = (key: string, options?: Record<string, unknown>) => string;
type Op = 'add' | 'delete' | 'change';
type Row = { id: string };

/** The first row that came, went or changed between two lists. */
function diffRow<R extends Row>(before: readonly R[], after: readonly R[]): { op: Op; row: R } | null {
  const was = new Map(before.map(r => [r.id, r])), now = new Map(after.map(r => [r.id, r]));
  const added = after.find(r => !was.has(r.id));
  if (added) return { op: 'add', row: added };
  const gone = before.find(r => !now.has(r.id));
  if (gone) return { op: 'delete', row: gone };
  const changed = after.find(r => JSON.stringify(r) !== JSON.stringify(was.get(r.id)));
  return changed ? { op: 'change', row: changed } : null;
}

/** Elements: what the step is about comes first in its patch, what followed along after it. */
function elementsLabel(t: T, before: ReadonlyMap<string, CanonicalElement | null>, after: ReadonlyMap<string, CanonicalElement | null>): string {
  const opOf = (id: string): Op => (!before.get(id) ? 'add' : after.get(id) === null ? 'delete' : 'change');
  const [first] = after.keys();
  if (first === undefined) return '';
  const op = opOf(first);
  const table = (id: string) => (after.get(id) ?? before.get(id))?.tableName ?? '';
  let count = 0;
  for (const id of after.keys()) if (opOf(id) === op && table(id) === table(first)) count++;
  const name = t(`layer.${table(first)}`, { defaultValue: table(first) });
  return t(`undo.${op}`, { what: count > 1 ? `${name} × ${count}` : name });
}

export function stepLabel(t: T, cmd: EditCommand): string {
  const named = (op: Op, kind: string, name?: string) => t(`undo.${op}`, { what: [kind, name].filter(Boolean).join(' ') });
  const levels = (before: Level[], after: Level[]) => {
    const d = diffRow(before, after);
    if (!d) return '';
    // (typical floors come several at a time)
    const n = after.length - before.length, name = levelLabel(t, d.row);
    return t(`undo.${d.op}`, { what: t('undo.level', { name: n > 1 ? `${name} × ${n}` : name, defaultValue: d.row.name }) });
  };
  if (cmd.level) return levels(cmd.level.before.levels, cmd.level.after.levels);
  if (cmd.multi?.levels) return levels(cmd.multi.levels.before, cmd.multi.levels.after);
  if (cmd.fromGlobal) { const els = new Map(cmd.fromGlobal.map(el => [el.id, el])); return elementsLabel(t, els, els); }
  if (cmd.multi) {
    const patches = [...cmd.multi.floors.values()];
    const merged = (side: 'before' | 'after') => new Map(patches.flatMap((p, i) => [...p[side]].map(([id, el]) => [`${i}:${id}`, el] as const)));
    return elementsLabel(t, merged('before'), merged('after'));
  }
  if (cmd.types) return t('undo.change', { what: t('undo.type') });
  if (cmd.underlay) {
    const { before, after } = cmd.underlay;
    return named(!before ? 'add' : after ? 'change' : 'delete', t('underlay.title'), (after ?? before)?.name);
  }
  if (cmd.part) {
    const p = cmd.part;
    if (p.key === 'metadata') return t('undo.change', { what: t('undo.projectInfo') });
    if (p.key === 'viewAnnotations') return t('undo.change', { what: t('undo.viewAnnotation') });
    if (p.key === 'sections') { const d = diffRow(p.before, p.after); return d ? named(d.op, t('undo.section'), d.row.name) : ''; }
    if (p.key === 'mepSystems') { const d = diffRow(p.before, p.after); return d ? named(d.op, t('undo.system'), systemLabel(d.row)) : ''; }
    const [before, after] = [p.before, p.after] as SheetSet[];
    const sheet = diffRow(before.sheets, after.sheets);
    if (sheet) return named(sheet.op, t('undo.sheet'), sheet.row.number);
    const vp = diffRow(before.viewports, after.viewports);
    return vp ? named(vp.op, t('undo.viewport'), [...after.sheets, ...before.sheets].find(s => s.id === vp.row.sheetId)?.number) : '';
  }
  return elementsLabel(t, cmd.before, cmd.after);
}

/**
 * The notice of the last undo / redo; null when it needs none: elements of the
 * level in view change in front of the user (unless something covers it).
 */
export function stepNotice(t: T, state: EditorState, covered = false): { key: string; values: Record<string, unknown> } | null {
  const step = state.historyStep;
  if (!step) return null;
  const { cmd, moved, undo } = step;
  if (cmd.host) return null; // the host says what became of it
  const plain = !cmd.level && !cmd.multi && !cmd.underlay && !cmd.part && !cmd.types;
  if (plain && !moved && !covered) return null;
  const what = stepLabel(t, cmd);
  // (a level that came or went speaks for itself)
  const level = moved && !cmd.level ? state.project?.levels.find(l => l.id === state.currentLevel) : undefined;
  const key = undo ? 'undo.undone' : 'undo.redone';
  return level ? { key: `${key}On`, values: { what, level: levelLabel(t, level) } } : { key, values: { what } };
}
