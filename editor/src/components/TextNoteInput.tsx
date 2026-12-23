import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { isTouchInput } from '../hooks/useTouchInput.ts';

/** Note text as stored (`\n` for a new line) and as typed. */
export const noteToTyped = (text: string | undefined) => (text ?? '').replace(/\\n/g, '\n');
export const typedToNote = (text: string) => text.trim().replace(/\r?\n/g, '\\n');

/**
 * The box a note is written in, where it will stand: on the plan and in
 * elevations and sections, for a new note and for one that is edited. Enter
 * keeps the text, Shift+Enter starts a line, Esc leaves it as it was, a click
 * elsewhere keeps it.
 */
export function TextNoteInput({ at, initial = '', size = 0, onDone }: {
  /** The middle of the note on screen. */
  at: { x: number; y: number };
  /** The text to edit. */
  initial?: string;
  /** Height of the note's text on screen, px. */
  size?: number;
  /** The text to keep, or null to leave things as they were. */
  onDone: (text: string | null) => void;
}) {
  const { t } = useTranslation();
  const ref = useRef<HTMLTextAreaElement>(null);
  const done = useRef(false);
  const [text, setText] = useState(initial);
  // Opened on pointerdown: the click's own mousedown would steal focus, so focus after it
  useEffect(() => {
    const id = setTimeout(() => { ref.current?.focus(); ref.current?.select(); }, 30);
    return () => clearTimeout(id);
  }, []);
  const finish = (value: string | null) => {
    if (done.current) return;
    done.current = true;
    onDone(value);
  };
  const lines = text.split('\n'), fs = Math.max(12, Math.min(size, 40));
  const chars = Math.max(...lines.map(l => [...l].reduce((n, c) => n + (c > '\u2e80' ? 1 : 0.62), 0)), text ? 0 : t('annot.textPlaceholder').length * 0.62);
  const width = Math.min(Math.max(120, (chars + 1) * fs + 18), window.innerWidth - 24);
  return createPortal(
    <textarea
      ref={ref}
      data-testid="text-note-input"
      aria-label={t('annot.text')}
      className="fixed z-[60] -translate-x-1/2 -translate-y-1/2 resize-none overflow-hidden rounded-md border border-primary bg-white px-2 py-1 text-center text-[#1d3557] shadow-lg outline-none"
      // Kept on screen (a phone is not much wider than the box)
      style={{ left: Math.max(width / 2 + 12, Math.min(at.x, window.innerWidth - width / 2 - 12)), top: at.y, width, height: lines.length * fs * 1.25 + 10, fontSize: fs, lineHeight: 1.25 }}
      rows={lines.length}
      value={text}
      placeholder={t('annot.textPlaceholder')}
      onChange={e => setText(e.target.value)}
      onPointerDown={e => e.stopPropagation()}
      onKeyDown={e => {
        e.stopPropagation();
        // (Enter that ends an input method's word is not ours)
        if (e.nativeEvent.isComposing) return;
        if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); finish(text); }
        if (e.key === 'Escape') finish(null);
      }}
      // Clicking away keeps typed text; an empty new box stays open until Esc (a finger has no Esc: it closes)
      onBlur={() => { if (text.trim() || initial || isTouchInput()) finish(text); }}
    />,
    document.body,
  );
}
