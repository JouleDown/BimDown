/** Inputs that take no text: a checkbox that was clicked must not swallow the shortcuts. */
const NOT_TEXT = new Set(['checkbox', 'radio', 'range', 'button', 'submit', 'color', 'file']);

function inTextBox(el: HTMLElement | null): boolean {
  if (!el?.tagName) return false;
  if (el.tagName === 'INPUT') return !NOT_TEXT.has((el as HTMLInputElement).type);
  return el.tagName === 'TEXTAREA' || el.isContentEditable;
}

/** Dialogs, popovers, menus and lists of the shared parts (components/ui). */
const LAYERS = ['dialog', 'popover', 'dropdown-menu', 'select'].map(s => `[data-slot=${s}-content]`);
const ANY_LAYER = LAYERS.join(',');
const OPEN_LAYERS = LAYERS.map(s => `${s}[data-open]`).join(',');

/** The open dialog, popover or menu on top, if there is one. */
export function topLayer(): Element | null {
  const open = document.querySelectorAll(OPEN_LAYERS);
  return open[open.length - 1] ?? null;
}

/** The key goes to a text box or to an open dialog, popover or menu, not to the canvas. */
export function isTyping(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  return inTextBox(el) || !!el?.closest?.(ANY_LAYER) || (typeof document !== 'undefined' && !!topLayer());
}

/** The focused checkbox, radio or slider uses this key itself (Space ticks it, arrows move it). */
export function usesKey(target: EventTarget | null, key: string): boolean {
  const el = target as HTMLInputElement | null;
  return el?.tagName === 'INPUT' && !inTextBox(el) && (key === ' ' || key.startsWith('Arrow'));
}

/** Esc belongs to the box: it holds typed text to take back before a dialog closes. */
export const holdsDraft = (target: EventTarget | null): boolean => target instanceof HTMLElement && target.dataset.draft !== undefined;
