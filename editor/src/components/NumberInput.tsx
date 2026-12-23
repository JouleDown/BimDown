import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useDraft } from '../hooks/useDraft.ts';
import { useTouchInput } from '../hooks/useTouchInput.ts';
import { noticedSince, showNotice } from '../state/modifyUi.ts';
import type { FieldMessage } from '../utils/lengthText.ts';
import { readNumber } from '../utils/units.ts';
import { Input } from './ui/input';
import { Tooltip, TooltipTrigger, TooltipContent } from './ui/tooltip';
import { cn } from '../lib/utils';

/** What a text means to the field: the value to hand over (`shown`: as the box writes it), or why not. */
export type FieldReading = { value: string; shown: string; note?: FieldMessage } | { error: FieldMessage };

interface NumberInputProps {
  /** As shown in the box. */
  value: string;
  /** Gets the value once, on Enter or when the box is left; never a half-typed one. May return what to say about it. */
  onCommit: (value: string) => FieldMessage | void;
  /** Follows the typing, for a preview: what the text would hand over, null while there is none that will do. */
  onDraft?: (value: string | null) => void;
  /** An emptied box hands over ''; without it, it takes its value back. */
  allowEmpty?: boolean;
  /** Whole numbers only (counts). */
  integer?: boolean;
  /** Refuses 0 and below. */
  positive?: boolean;
  /** Range of the field; the wheel and the arrow keys stop there too. */
  min?: number;
  max?: number;
  step?: number;
  /** Reads the text instead of the rules above (LengthInput). `exact`: stepped, not typed. */
  read?: (text: string, exact: boolean) => FieldReading;
  disabled?: boolean;
  title?: string;
  testId?: string;
  className?: string;
  placeholder?: string;
}

/** Reads a plain number under the field's rules. */
export function readNumberField(text: string, { integer, positive, min, max }: Pick<NumberInputProps, 'integer' | 'positive' | 'min' | 'max'>): FieldReading {
  const n = readNumber(text);
  if (n === null) return { error: { key: 'input.notNumber' } };
  if (integer && !Number.isInteger(n)) return { error: { key: 'input.integer' } };
  if (positive && n <= 0) return { error: { key: 'input.positive' } };
  if (min !== undefined && n < min) return { error: min === 0 ? { key: 'input.notNegative' } : { key: 'input.tooSmall', values: { min: String(min) } } };
  if (max !== undefined && n > max) return { error: { key: 'input.tooLarge', values: { max: String(max) } } };
  return { value: String(n), shown: String(n) };
}

/** How long a note stays under its box. */
const NOTE_MS = 4000;

/** Digits after the decimal point (at most MAX_DECIMALS; float noise ignored). */
const MAX_DECIMALS = 6;
function decimalsOf(n: number): number {
  if (!Number.isFinite(n)) return 0;
  const s = String(Number(n.toFixed(MAX_DECIMALS)));
  return s.includes('e') ? MAX_DECIMALS : (s.split('.')[1] || '').length;
}

/** A nudge result: at the step's precision or the value's own, whichever is finer
 *  (1.05 + 0.1 → 1.15, not 1.2). */
export function clampAndRound(val: number, step: number, min?: number, max?: number, base?: number) {
  const decimals = Math.max(decimalsOf(step), base != null ? decimalsOf(base) : 0);
  let v = parseFloat(val.toFixed(decimals));
  if (min != null && v < min) v = min;
  if (max != null && v > max) v = max;
  return v;
}

/** The displayed value: the stored precision (DN65 is 0.065, not the step's
 *  0.07), without float artifacts like "0.30000000000000004". Keeps the raw
 *  string if it's still being edited (tracked separately by pendingValue). */
export function formatForDisplay(raw: string): string {
  if (raw === '' || raw === '-') return raw;
  const n = Number(raw);
  if (!Number.isFinite(n)) return raw;
  return String(Number(n.toFixed(MAX_DECIMALS)));
}

/**
 * The number box of the editor. What is typed is a draft (hooks/useDraft.ts):
 * the model gets one value per edit, so one undo step. A text it can't take
 * stays in the box on Enter with the reason under it.
 */
export function NumberInput({ value, onCommit, onDraft, allowEmpty, integer, positive, min, max, step = 1, read, disabled, title, testId, className, placeholder }: NumberInputProps) {
  const { t } = useTranslation();
  const touch = useTouchInput();
  const ref = useRef<HTMLInputElement>(null);
  const [message, setMessage] = useState<(FieldMessage & { error: boolean }) | null>(null);
  const reading = (text: string, exact: boolean) => (read ? read(text, exact) : readNumberField(text, { integer, positive, min, max }));
  const shown = formatForDisplay(value);
  const latest = useRef(shown);
  useEffect(() => { latest.current = shown; }, [shown]);

  /** The draft came from the wheel or the arrow keys, not from typing. */
  const stepped = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const commit = (raw: string, how: 'enter' | 'leave'): boolean => {
    clearTimeout(timer.current);
    const text = raw.trim();
    setMessage(null);
    if (text === shown || (text === '' && !allowEmpty)) return true;
    if (text === '') { onCommit(''); return true; }
    const r = reading(text, stepped.current);
    const said = 'error' in r ? { ...r.error, error: true } : r.note && { ...r.note, error: false };
    // The box may be gone once it is left: then the notice line says it
    if (said) {
      if (how === 'leave') showNotice(said.key, said.values);
      else if (said.error || ('shown' in r && r.shown === shown)) setMessage(said);
    }
    if ('error' in r) return false;
    if (r.shown === shown) return true;
    const at = Date.now();
    const reply = onCommit(r.value);
    if (reply) { if (how === 'enter') setMessage({ ...reply, error: false }); else showNotice(reply.key, reply.values); }
    // Once the edit is through: how the text was read, or that nothing came of it (unless a notice gave the reason)
    else if (how === 'enter') setTimeout(() => {
      if (latest.current !== shown) setMessage(said ?? null);
      else if (!noticedSince(at)) setMessage({ key: 'input.notApplied', error: false });
    }, 60);
    return true;
  };
  const { draft, setDraft, onKeyDown, onFocus, onBlur } = useDraft(ref, commit);

  const told = useRef(onDraft);
  useEffect(() => { told.current = onDraft; });
  const drafted = onDraft && draft?.trim() ? reading(draft.trim(), false) : null, wouldBe = drafted && 'value' in drafted ? drafted.value : null;
  useEffect(() => { told.current?.(wouldBe); }, [wouldBe]);

  useEffect(() => {
    if (!message || message.error) return;
    // Until the next thing the user does, or a few seconds
    const clear = () => setMessage(null);
    const id = setTimeout(clear, NOTE_MS);
    window.addEventListener('pointerdown', clear, true);
    window.addEventListener('keydown', clear, true);
    return () => {
      clearTimeout(id);
      window.removeEventListener('pointerdown', clear, true);
      window.removeEventListener('keydown', clear, true);
    };
  }, [message]);

  // Steps in a row are one edit: handed over when they pause
  const commitRef = useRef(commit);
  const nudge = (delta: number) => {
    const typed = draft !== null && !stepped.current ? reading(draft, false) : null;
    const current = parseFloat(typed ? ('shown' in typed ? typed.shown : shown) : draft ?? shown) || 0;
    stepped.current = true;
    const next = String(clampAndRound(current + delta * step, step, min, max, current));
    setDraft(next);
    setMessage(null);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => { if (commitRef.current(next, 'enter')) setDraft(null); }, 150);
  };
  const nudgeRef = useRef(nudge);
  useEffect(() => { commitRef.current = commit; nudgeRef.current = nudge; });
  useEffect(() => () => clearTimeout(timer.current), []);

  // Native wheel listener with { passive: false } so preventDefault works
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const handler = (e: WheelEvent) => {
      if (document.activeElement !== el) return;
      e.preventDefault();
      e.stopPropagation();
      nudgeRef.current(e.deltaY < 0 ? 1 : -1);
    };
    el.addEventListener('wheel', handler, { passive: false });
    return () => el.removeEventListener('wheel', handler);
  }, []);

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { e.preventDefault(); nudgeRef.current(e.key === 'ArrowUp' ? 1 : -1); return; }
    if (e.key === 'Escape') { clearTimeout(timer.current); setMessage(null); }
    onKeyDown(e);
  };

  return (
    <Tooltip open={!!message}>
      <TooltipTrigger
        render={
          <Input
            ref={ref}
            className={cn('tabular-nums', className, message?.error && 'border-destructive text-destructive ring-1 ring-destructive/40')}
            type="text"
            inputMode={integer ? 'numeric' : 'decimal'}
            autoComplete="off"
            value={draft ?? shown}
            placeholder={placeholder}
            disabled={disabled}
            title={title ?? (touch ? undefined : t('input.scrollToAdjust'))}
            data-draft={draft !== null || undefined}
            aria-invalid={message?.error || undefined}
            data-testid={testId}
            onChange={e => { stepped.current = false; clearTimeout(timer.current); setMessage(null); setDraft(e.target.value); }}
            onKeyDown={handleKeyDown}
            onFocus={onFocus}
            onBlur={onBlur}
          />
        }
      />
      {message
        && <TooltipContent side="bottom" className="pointer-events-none" role={message.error ? 'alert' : 'status'} data-testid="input-message">{t(message.key, message.values)}</TooltipContent>}
    </Tooltip>
  );
}
