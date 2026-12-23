import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronDown, Magnet } from 'lucide-react';
import { useCompactLayout } from '../hooks/usePhoneLayout.ts';
import { useMediaQuery } from '../hooks/useMediaQuery.ts';
import { useEditorState, useEditorDispatch } from '../state/EditorContext.tsx';
import type { SnapType } from '../utils/snap.ts';
import { cn } from '../lib/utils';

/** User-facing snap toggles. Each maps to one or more engine snap types. */
const SNAP_CATEGORIES: { labelKey: string; types: SnapType[] }[] = [
  { labelKey: 'snap.endpoint', types: ['endpoint'] },
  { labelKey: 'snap.midpoint', types: ['midpoint'] },
  { labelKey: 'snap.center', types: ['center'] },
  { labelKey: 'snap.edge', types: ['edge'] },
  { labelKey: 'snap.gridline', types: ['gridline'] },
  // Round distances (0.1 / 0.5 m…) from the grid lines; point placements skip it near geometry
  { labelKey: 'snap.roundDistance', types: ['grid'] },
  { labelKey: 'snap.angle', types: ['angle'] },
  { labelKey: 'snap.length', types: ['length'] },
  { labelKey: 'snap.connector', types: ['connector'] },
  { labelKey: 'snap.underlay', types: ['underlay'] },
];

/** True while the user is in a snap-using interaction (drawing or moving).
 *  The snap panel is shown and the top discipline bar is hidden in this state,
 *  since both occupy the same top-center slot. */
export function isSnapInteraction(activeTool: string, drawingState: unknown | null): boolean {
  return (
    activeTool.startsWith('draw') ||
    activeTool.startsWith('relocate') ||
    activeTool === 'underlay' ||
    drawingState !== null
  );
}

/** Floating panel that appears only while a snap-using interaction is active
 *  (drawing or moving) and lets the user toggle which snap types are on. */
export default function SnapSettingsPanel() {
  const { t } = useTranslation();
  const { activeTool, drawingState, disabledSnapTypes } = useEditorState();
  const dispatch = useEditorDispatch();

  const compact = useCompactLayout();
  // Beside the header there is only room for a button; its list opens below it
  const narrow = useMediaQuery('(max-width: 1365.98px)') && !compact;
  const [open, setOpen] = useState(false);

  // Back to drawing: the list is out of the way
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    window.addEventListener('pointerdown', close, true);
    return () => window.removeEventListener('pointerdown', close, true);
  }, [open]);

  if (!isSnapInteraction(activeTool, drawingState)) return null;

  const toggles = SNAP_CATEGORIES.map(({ labelKey, types }) => {
    const on = types.every(ty => !disabledSnapTypes.has(ty));
    return (
      <button
        key={labelKey}
        type="button"
        aria-pressed={on}
        onClick={() => dispatch({ type: 'TOGGLE_SNAP_CATEGORY', types })}
        className={cn(
          'cursor-pointer whitespace-nowrap rounded-lg border-none px-2 py-1 text-[11px] transition-all',
          on
            ? 'bg-[var(--accent-dim)] text-[var(--color-accent)]'
            : 'bg-transparent text-muted-foreground opacity-50 hover:bg-accent hover:text-foreground hover:opacity-100'
        )}
      >
        {t(labelKey)}
      </button>
    );
  });

  if (narrow) {
    return (
      <div ref={ref} data-dock data-testid="snap-bar" className="absolute left-1/2 top-3 z-30 -translate-x-1/2 select-none">
        <button type="button" aria-expanded={open} onClick={() => setOpen(o => !o)} data-testid="snap-toggle"
          className="glass-panel flex h-[34px] cursor-pointer items-center gap-1.5 rounded-xl border border-border px-3 text-[11px] text-muted-foreground shadow-[var(--shadow-panel)] hover:text-foreground">
          <Magnet size={14} />{t('snap.title')}<ChevronDown size={12} className={cn('transition-transform', open && 'rotate-180')} />
        </button>
        {open && (
          <div className="glass-panel absolute left-1/2 top-[calc(100%+4px)] grid w-max -translate-x-1/2 grid-cols-2 gap-1 rounded-xl border border-border p-1.5 shadow-[var(--shadow-panel)]">{toggles}</div>
        )}
      </div>
    );
  }

  return (
    <div data-dock data-testid="snap-bar" className="absolute left-1/2 top-3 z-30 flex -translate-x-1/2 items-center gap-1 glass-panel rounded-xl border border-border px-1.5 py-1 shadow-[var(--shadow-panel)] select-none">
      <span className="px-1 text-[10px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
        {t('snap.title')}
      </span>
      {toggles}
    </div>
  );
}
