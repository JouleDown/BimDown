/**
 * Ctrl+C / Ctrl+X / Ctrl+V and Paste Aligned. The system clipboard carries
 * the copy as BimDown JSON (model/clipboard.ts), so it works across levels,
 * projects and tabs; an in-memory copy backs it up where the clipboard can't
 * be read (permissions, headless browsers).
 */
import { takenIds } from '../model/takenIds.ts';
import type { EditorAction, EditorState } from './editorTypes.ts';
import { toSelectionId, idOnLevel } from '../model/ids.ts';
import { getProjectUnits } from '../utils/units.ts';
import {
  buildClipboard, parseClipboard, pasteElements, pasteNeedsTypesSaved, rememberClipboard, rememberedClipboard, serializeClipboard, type ClipboardPayload,
} from '../model/clipboard.ts';
import { startPaste } from '../tools/modifyTools.ts';
import { copyToLevelsPatches, levelCopyIds, levelElements, projectNumbers, withGrids, type LevelPatches } from './levelEdits.ts';
import { withoutStacked } from '../model/stacked.ts';
import { missedNotice, seatLoose, type Missed } from '../model/seatInsert.ts';
import { withGlobalHosts } from '../model/globalHosts.ts';
import i18next from 'i18next';
import { levelLabel } from '../model/displayNames.ts';
import { showNotice } from './modifyUi.ts';
import { getModifyOptions } from '../tools/modifyOptions.ts';

type Dispatch = (a: EditorAction) => void;

export type PasteAligned = 'same' | 'current' | { levels: string[] };

/** The selection as a clipboard payload (null when nothing copyable is selected). */
export function clipboardFromSelection(state: EditorState): ClipboardPayload | null {
  const doc = state.document;
  if (!doc || !state.project) return null;
  const ids = [...state.selectedIds].map(id => idOnLevel(id, doc.levelId)).filter(Boolean);
  return buildClipboard(doc.elements, ids, {
    project: state.modelName, levelId: doc.levelId, levels: state.project.levels, units: getProjectUnits(state),
  });
}

/** Copy: remembered, and written to the system clipboard when allowed. Returns the JSON. */
export function copySelection(state: EditorState): string | null {
  const p = clipboardFromSelection(state);
  if (!p) return null;
  rememberClipboard(p);
  const text = serializeClipboard(p);
  try { void navigator.clipboard?.writeText(text).catch(() => {}); } catch { /* no clipboard API */ }
  return text;
}

export function cutSelection(state: EditorState, dispatch: Dispatch): boolean {
  if (!copySelection(state)) return false;
  dispatch({ type: 'DELETE_ELEMENTS', ids: [...state.selectedIds], cut: true });
  return true;
}

/** The payload to paste: system clipboard text if it is ours, else the remembered copy. */
export async function readClipboard(): Promise<ClipboardPayload | null> {
  try {
    const text = await navigator.clipboard?.readText();
    const p = parseClipboard(text);
    if (p) return p;
  } catch { /* not allowed */ }
  return rememberedClipboard();
}

export function canPasteHere(state: EditorState, p: ClipboardPayload): string | null {
  if (!state.document || !state.project) return 'paste.noLevel';
  if (p.units !== getProjectUnits(state)) return 'paste.unitsDiffer';
  return null;
}

/** Ctrl+V: the copy follows the cursor until a click places it. */
export function pasteAtCursor(state: EditorState, dispatch: Dispatch, p: ClipboardPayload): string | null {
  const err = canPasteHere(state, p);
  if (err) return err;
  startPaste(dispatch, p);
  return null;
}

/**
 * Paste Aligned: same plan coordinates on the source level (same place), on
 * the open level, or on each selected level. One undo step. Returns a message
 * (i18n key) when nothing, or not all of it, could be pasted.
 */
export function pasteAligned(state: EditorState, dispatch: Dispatch, p: ClipboardPayload, where: PasteAligned): string | null {
  const err = canPasteHere(state, p);
  if (err) return err;
  const project = state.project!;
  const sameProject = p.project === state.modelName;
  const levels = typeof where === 'object'
    ? where.levels
    : where === 'same' && sameProject && project.levels.some(l => l.id === p.levelId) ? [p.levelId] : [state.currentLevel];
  const patches: LevelPatches = new Map();
  let select: string[] | undefined;
  const missed: Missed[] = [];
  let stacked = false;
  const numbers = getModifyOptions().renumberCopies ? projectNumbers(state) : undefined;
  const gridNames = new Set(state.grids.map(g => g.number));
  for (const levelId of levels) {
    if (!project.levels.some(l => l.id === levelId)) continue;
    const { elements, selected } = pasteElements(p, levelId, project.levels, takenIds(state, levelId), { x: 0, y: 0 }, project.types, numbers, gridNames);
    const there = withGrids(state, levelElements(state, levelId));
    const fresh = withoutStacked(elements, there.values());
    if (fresh.same.size > 0) stacked = true;
    const seated = seatLoose(fresh.elements, withGlobalHosts(project, levelId, there));
    missed.push(...seated.missed);
    if (levelId === state.currentLevel) select = selected.filter(id => !seated.dropped.has(id)).map(id => toSelectionId(levelId, fresh.same.get(id) ?? id));
    if (seated.elements.length === 0) continue;
    patches.set(levelId, new Map(seated.elements.map(el => [el.id, el])));
  }
  if (stacked && patches.size === 0) {
    // All of it is there already: that is what gets selected
    if (select?.length) dispatch({ type: 'SELECT', ids: select, exact: true });
    return 'notice.alreadyThere';
  }
  const left = missedNotice(missed, patches.size);
  if (patches.size === 0) return left ? (left.key === 'notice.insertNoWall' ? left.key : 'paste.insertTaken') : 'paste.noLevel';

  // Pasted types of an unsaved starter catalog must be written to the project
  if (pasteNeedsTypesSaved(p, project.types)) dispatch({ type: 'SET_TYPES', types: { ...project.types!, saved: true, fromDisk: false } });
  dispatch({ type: 'APPLY_LEVEL_EDITS', description: 'Paste aligned', patches, select });
  return left?.key ?? (stacked ? 'notice.alreadyThere' : null);
}

/** Copy the selection to other levels and say what came of it (the key is returned): there is nothing of it to see on this one. */
export function copyToLevels(state: EditorState, dispatch: Dispatch, levelIds: string[], roofOnTop = false): string | null {
  const source = state.document?.elements;
  if (!source) return null;
  const ids = levelCopyIds(state, [...state.selectedIds].map(id => idOnLevel(id, state.currentLevel)).filter(Boolean));
  const missed: Missed[] = [], stacked: string[] = [];
  const patches = copyToLevelsPatches(state, source, ids, state.currentLevel, levelIds, undefined, undefined, roofOnTop, missed, stacked);
  dispatch({ type: 'COPY_TO_LEVELS', ids: [...state.selectedIds], levelIds, roofOnTop });
  // (ports and the like come along unasked)
  const copies = [...patches.values()].flatMap(p => [...p.values()]).filter(el => el && el.tableName !== 'connector');
  const level = state.project?.levels.find(l => l.id === levelIds[0]);
  if (stacked.length) return 'notice.alreadyThere'; // the reducer says it
  if (missed.length) { showNotice('notice.insertsLeftOut'); return 'notice.insertsLeftOut'; }
  if (copies.length === 0 || !level) return null;
  const key = `${levelIds.length > 1 ? 'notice.copiedToLevels' : 'notice.copiedToLevel'}${copies.some(el => el!.tableName === 'space') ? '.rooms' : ''}`;
  showNotice(key, { count: copies.length / levelIds.length, levels: levelIds.length, level: levelLabel(i18next.t, level) },
    levelIds.length === 1 ? { key: 'notice.showLevel', run: () => dispatch({ type: 'SET_LEVEL', levelId: level.id }) } : undefined);
  return key;
}
