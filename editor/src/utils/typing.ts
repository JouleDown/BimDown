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

/**
 * A panel lying over the plan says so with `data-covers`: "editor" over the
 * plan and its panes (the sheets), "plan" over the plan alone (a view filling
 * the canvas), "marks" where the selected elements still show but not the
 * plan's section lines (that view in solid).
 */
const covers = (...what: string[]) => typeof document !== 'undefined' && !!document.querySelector(what.map(w => `[data-covers=${w}]`).join(','));
export const viewsCovered = (): boolean => covers('editor');
export const planCovered = (): boolean => covers('editor', 'plan');
export const sectionLinesCovered = (): boolean => covers('editor', 'plan', 'marks');

/** The key is not for the plan: somebody types, a layer is open, or what is picked cannot be seen. */
export const notForPlan = (target: EventTarget | null): boolean => isTyping(target) || planCovered();

/** The bars that start a tool or change the selection. */
const TOOL_BARS = '[data-bar]:not([data-tour=topbar], [data-tour=viewbar])';

/**
 * The focused control uses this key itself, not the canvas. A checkbox, radio or
 * slider: Space and the arrows. Any control of a panel, the top bar or the view
 * bar: Tab, to go to the next one. `tabbed`: the focus came here with Tab, so
 * Space and the arrows are its own too, and Tab leaves the bars with tools as
 * well (after a click on a tool it walks through the elements under the pointer).
 */
export function usesKey(target: EventTarget | null, key: string, tabbed = false): boolean {
  const el = target as HTMLInputElement | null;
  const presses = key === ' ' || key.startsWith('Arrow');
  if (!presses && key !== 'Tab') return false;
  if (presses && el?.tagName === 'INPUT' && !inTextBox(el)) return true;
  if (!el?.closest?.('button, a[href], input, select, textarea, [tabindex]')) return false;
  return tabbed || (key === 'Tab' && !el.closest(TOOL_BARS));
}

/** Esc belongs to the box: it holds typed text to take back before a dialog closes. */
export const holdsDraft = (target: EventTarget | null): boolean => target instanceof HTMLElement && target.dataset.draft !== undefined;
