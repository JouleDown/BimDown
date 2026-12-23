import { useEffect, useRef, useState, type KeyboardEvent, type RefObject } from 'react';
import { flushSync } from 'react-dom';

/**
 * Typing in a box: the text stays a draft until Enter or leaving the box hands
 * it over, once; Esc puts the old text back. Enter and Esc give the keyboard
 * back to the canvas (inside a dialog the box keeps it).
 *
 * `commit` returns false to refuse the text: Enter then stays in the box with
 * it, leaving the box drops it.
 */
export function useDraft(ref: RefObject<HTMLInputElement | HTMLTextAreaElement | null>, commit: (text: string, how: 'enter' | 'leave') => boolean) {
  const [draft, setDraftState] = useState<string | null>(null);
  const [focused, setFocused] = useState(false);
  // The value as typed so far, readable between renders (Enter then blur)
  const live = useRef<string | null>(null);
  const setDraft = (text: string | null) => { live.current = text; setDraftState(text); };

  // A press on the canvas changes the selection before the browser moves the
  // focus: hand the text over first, while the box still belongs to its element.
  useEffect(() => {
    const el = ref.current;
    if (!focused || !el) return;
    const onPress = (e: PointerEvent) => {
      const target = e.target as Element;
      if (el.contains(target)) return;
      // A finger scrolling the panel keeps the keyboard open
      if (e.pointerType === 'touch' && target.closest('.glass-panel, [role=dialog]')) return;
      flushSync(() => el.blur());
    };
    window.addEventListener('pointerdown', onPress, true);
    return () => window.removeEventListener('pointerdown', onPress, true);
  }, [focused, ref]);

  const finish = (how: 'enter' | 'leave') => {
    const text = live.current;
    if (text === null) return true;
    const ok = commit(text, how);
    if (ok || how === 'leave') setDraft(null);
    return ok;
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    if (e.nativeEvent.isComposing) return;
    const inDialog = !!e.currentTarget.closest('[role=dialog]');
    if (e.key === 'Enter' && e.shiftKey && e.currentTarget instanceof HTMLTextAreaElement) e.stopPropagation(); // a new line
    else if (e.key === 'Enter') {
      const ok = finish('enter');
      if (!ok) e.preventDefault(); // no form submit with a refused value
      if (!inDialog) e.stopPropagation();
      if (ok && !inDialog) e.currentTarget.blur();
    } else if (e.key === 'Escape') {
      // In a dialog the first Esc takes back the text, the next one closes it
      if (inDialog && live.current === null) return;
      e.stopPropagation();
      setDraft(null);
      if (!inDialog) e.currentTarget.blur();
    }
  };

  return {
    draft, focused, setDraft, onKeyDown,
    onFocus: () => setFocused(true),
    onBlur: () => { setFocused(false); finish('leave'); },
  };
}
