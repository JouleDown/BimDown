/**
 * Open dialog and transient notice of the modify / level / selection
 * commands (opened from the context menu, the selection bar, shortcuts).
 */
import { useSyncExternalStore } from 'react';

export type ModifyDialog =
  | { kind: 'levels'; mode: 'copy' | 'paste' }
  | { kind: 'duplicateLevel'; levelId: string }
  | { kind: 'editLevel'; levelId: string }
  | { kind: 'filter' }
  | { kind: 'saveSet' }
  | { kind: 'renumber' }
  | { kind: 'shortcuts' }
  | { kind: 'visibility' }
  | { kind: 'projectSettings' };

/** What a notice offers to do about it. */
export interface NoticeAction { key: string; run: () => void }

interface UiState {
  dialog: ModifyDialog | null;
  /** i18n key + values of a short message (bottom of the canvas). */
  notice: { key: string; values?: Record<string, unknown>; at: number; action?: NoticeAction } | null;
  /** The wall (raw id) whose length is being typed: the plan shows which end moves. */
  lengthOf: string | null;
  /** First letter of a two-letter shortcut, while the second is awaited. */
  letter: string | null;
}

let ui: UiState = { dialog: null, notice: null, lengthOf: null, letter: null };
const listeners = new Set<() => void>();
const emit = () => { for (const l of listeners) l(); };

export function openDialog(dialog: ModifyDialog | null) {
  ui = { ...ui, dialog };
  emit();
}

/** The host app fires this to open the project settings. */
export const PROJECT_SETTINGS_EVENT = 'bimdown:project-settings';
/** Fired with `{ name }` when the project got a new name in its settings. */
export const PROJECT_NAMED_EVENT = 'bimdown:project-named';

export function toggleShortcuts() {
  openDialog(ui.dialog?.kind === 'shortcuts' ? null : { kind: 'shortcuts' });
}

export function showNotice(key: string, values?: Record<string, unknown>, action?: NoticeAction) {
  ui = { ...ui, notice: { key, values, at: Date.now(), action } };
  emit();
}

/** The cursor's own label gives the reason a click there does nothing (a finger has no such label). */
export const saidAtCursor = (note: { warn?: boolean } | undefined, e: { pointerType?: string }): boolean => !!note?.warn && e.pointerType !== 'touch';

/** Key of the notice on screen. */
export const currentNotice = (): string | null => ui.notice?.key ?? null;

/** A notice came up after `at`: the reason is already said. */
export const noticedSince = (at: number): boolean => !!ui.notice && ui.notice.at >= at;

export function setLengthOf(lengthOf: string | null) {
  ui = { ...ui, lengthOf };
  emit();
}

export function setLetter(letter: string | null) {
  if (ui.letter === letter) return;
  ui = { ...ui, letter };
  emit();
}

export function clearNotice() {
  ui = { ...ui, notice: null };
  emit();
}

export function useModifyUi(): UiState {
  return useSyncExternalStore(cb => { listeners.add(cb); return () => { listeners.delete(cb); }; }, () => ui, () => ui);
}
