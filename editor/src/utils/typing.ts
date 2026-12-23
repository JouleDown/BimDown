/** Inputs that take no text: a checkbox that was clicked must not swallow the shortcuts. */
const NOT_TEXT = new Set(['checkbox', 'radio', 'range', 'button', 'submit', 'color', 'file']);

/** The key goes into a text box, not to the canvas. */
export function isTyping(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el?.tagName) return false;
  if (el.tagName === 'INPUT') return !NOT_TEXT.has((el as HTMLInputElement).type);
  return el.tagName === 'TEXTAREA' || el.isContentEditable;
}

/** The focused checkbox, radio or slider uses this key itself (Space ticks it, arrows move it). */
export function usesKey(target: EventTarget | null, key: string): boolean {
  const el = target as HTMLInputElement | null;
  return el?.tagName === 'INPUT' && !isTyping(el) && (key === ' ' || key.startsWith('Arrow'));
}

/** Esc belongs to the box: it holds typed text to take back before a dialog closes. */
export const holdsDraft = (target: EventTarget | null): boolean => target instanceof HTMLElement && target.dataset.draft !== undefined;
