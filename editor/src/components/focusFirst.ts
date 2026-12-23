/** Focus a dialog's first field, unless one of its own has the focus already. */
export function focusFirst(dialog: HTMLElement | null): void {
  if (!dialog || dialog.contains(document.activeElement)) return;
  dialog.querySelector<HTMLElement>('input:not(:disabled)')?.focus();
}
