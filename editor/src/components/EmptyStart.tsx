import { useEffect, useState, type ReactNode } from 'react';
import { useEditorState } from '../state/EditorContext.tsx';
import { hasModelContent } from '../state/startViewMode.ts';
import { useUnderlaySnapshot } from '../underlay/UnderlayContext.tsx';
import { cn } from '../lib/utils';

const FADE_MS = 200;

/**
 * Ways to begin, over the canvas of an empty project. They step aside while a
 * tool is in use, and fade out for good with the first edit or underlay.
 */
export default function EmptyStart({ children }: { children: ReactNode }) {
  const state = useEditorState();
  const { underlays, importing } = useUnderlaySnapshot();
  const begun = state.documentVersion > 0 || underlays.length > 0 || importing || hasModelContent(state.project);
  // 'open' only once it was really on screen: a project with content never shows it
  const [phase, setPhase] = useState<'waiting' | 'open' | 'gone'>('waiting');
  const ready = !!state.project && !state.readonly;
  useEffect(() => {
    if (!ready) return;
    if (!begun) { setPhase(p => (p === 'waiting' ? 'open' : p)); return; }
    const timer = setTimeout(() => setPhase('gone'), FADE_MS);
    return () => clearTimeout(timer);
  }, [ready, begun]);
  if (!ready || phase !== 'open') return null;
  const shown = !begun && (state.activeTool === 'select' || state.activeTool === 'pan' || state.activeTool === 'orbit');
  return (
    <div data-testid="empty-start"
      className={cn(
        'pointer-events-none absolute left-[var(--free-left)] right-[var(--free-right)] top-16 bottom-20 z-20 flex items-center justify-center transition-[opacity,visibility] duration-200',
        'compact:top-[132px] compact:bottom-[140px] short:top-14 short:bottom-16',
        !shown && 'invisible opacity-0',
      )}>
      <div className={cn('max-h-full animate-in fade-in duration-200', shown && 'pointer-events-auto')}>{children}</div>
    </div>
  );
}
