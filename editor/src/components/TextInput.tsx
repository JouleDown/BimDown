import { useLayoutEffect, useRef, type ComponentProps } from 'react';
import { useDraft } from '../hooks/useDraft.ts';
import { cn } from '../lib/utils';
import { Input } from './ui/input';

/** A text box that hands over its text once, on Enter or when it is left; Esc restores it. */
export function TextInput({ value, onCommit, ...rest }: Omit<ComponentProps<typeof Input>, 'value' | 'onChange' | 'ref'> & { value: string; onCommit: (v: string) => void }) {
  const ref = useRef<HTMLInputElement>(null);
  const { draft, setDraft, onKeyDown, onFocus, onBlur } = useDraft(ref, text => { if (text !== value) onCommit(text); return true; });
  return (
    <Input {...rest} ref={ref} type="text" value={draft ?? value}
      onChange={e => setDraft(e.target.value)} onKeyDown={onKeyDown} onFocus={onFocus} onBlur={onBlur} />
  );
}

/** The same over several lines, as high as its text: Shift+Enter starts a line. */
export function TextLinesInput({ value, onCommit, className, ...rest }: Omit<ComponentProps<'textarea'>, 'value' | 'onChange' | 'ref'> & { value: string; onCommit: (v: string) => void }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const { draft, setDraft, onKeyDown, onFocus, onBlur } = useDraft(ref, text => { if (text !== value) onCommit(text); return true; });
  const text = draft ?? value;
  // (lines too long for the box wrap: measured)
  useLayoutEffect(() => { const el = ref.current!; el.style.height = 'auto'; el.style.height = `${el.scrollHeight + 2}px`; }, [text]);
  return (
    <textarea {...rest} ref={ref} rows={1} value={text} className={cn(className, 'h-auto max-h-40 resize-none overflow-y-auto py-1 leading-tight outline-none')}
      onChange={e => setDraft(e.target.value)} onKeyDown={onKeyDown} onFocus={onFocus} onBlur={onBlur} />
  );
}
