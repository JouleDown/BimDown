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
  | { kind: 'visibility' };

interface UiState {
  dialog: ModifyDialog | null;
  /** i18n key + values of a short message (bottom of the canvas). */
  notice: { key: string; values?: Record<string, unknown>; at: number } | null;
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

export function toggleShortcuts() {
  openDialog(ui.dialog?.kind === 'shortcuts' ? null : { kind: 'shortcuts' });
}

export function showNotice(key: string, values?: Record<string, unknown>) {
  ui = { ...ui, notice: { key, values, at: Date.now() } };
  emit();
}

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
