import { useRef, type ComponentProps } from 'react';
import { useDraft } from '../hooks/useDraft.ts';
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
