import { useTranslation } from 'react-i18next';
import { Magnet } from 'lucide-react';
import { useTouchInput } from '../hooks/useTouchInput.ts';
import type { EditorState } from '../state/editorTypes.ts';
import { Select, SelectContent, SelectItem, SelectTrigger } from './ui/select';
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

/** True while the user is in a snap-using interaction (drawing or moving). */
export function isSnapInteraction(activeTool: string, drawingState: unknown | null): boolean {
  return (
    activeTool.startsWith('draw') ||
    activeTool.startsWith('relocate') ||
    activeTool === 'underlay' ||
    drawingState !== null
  );
}

/** The tool's options bar takes a snap button when the tool uses snapping. A drag of the select tool shows nothing. */
export const usesSnaps = ({ activeTool, drawingState }: Pick<EditorState, 'activeTool' | 'drawingState'>): boolean =>
  activeTool !== 'select' && isSnapInteraction(activeTool, drawingState);

/** Snapping in a tool's options bar: a button with the list of snap types. Fingers have it in the draw bar. */
export function SnapButton() {
  const { t } = useTranslation();
  const { disabledSnapTypes } = useEditorState();
  const dispatch = useEditorDispatch();
  const touch = useTouchInput();
  if (touch) return null;
  const isOn = (types: SnapType[]) => types.every(ty => !disabledSnapTypes.has(ty));
  const on = SNAP_CATEGORIES.filter(c => isOn(c.types)).map(c => c.labelKey);
  return (
    <div className="flex shrink-0 items-center">
    <Select multiple value={on} onValueChange={(next: string[]) => {
      for (const { labelKey, types } of SNAP_CATEGORIES) if (next.includes(labelKey) !== isOn(types)) dispatch({ type: 'TOGGLE_SNAP_CATEGORY', types });
    }}>
      <SelectTrigger size="sm" data-testid="snap-toggle" className="h-7 shrink-0 gap-1 rounded-md px-2 text-xs">
        <span className="flex items-center gap-1"><Magnet className="size-3.5" />{t('snap.title')}{on.length < SNAP_CATEGORIES.length && <span className="tabular-nums text-muted-foreground">{on.length}/{SNAP_CATEGORIES.length}</span>}</span>
      </SelectTrigger>
      <SelectContent data-testid="snap-list">
        {SNAP_CATEGORIES.map(({ labelKey }) => <SelectItem key={labelKey} value={labelKey}>{t(labelKey)}</SelectItem>)}
      </SelectContent>
    </Select>
    </div>
  );
}

/** The bar of a tool that has no options but snaps (Move, a section line). */
export function SnapOnlyBar() {
  const state = useEditorState();
  const touch = useTouchInput();
  if (touch || state.readonly || !usesSnaps(state)) return null;
  return (
    <div data-dock data-testid="snap-bar" data-canvas-overlay="bottom" className="options-bar absolute bottom-[80px] mid-free z-30 flex -translate-x-1/2 items-center glass-panel rounded-xl border border-border p-1 shadow-[var(--shadow-panel)]"><SnapButton /></div>
  );
}

/** The snap switches in a row over the draw bar, for fingers. */
export default function SnapSettingsPanel() {
  const { t } = useTranslation();
  const { activeTool, drawingState, disabledSnapTypes } = useEditorState();
  const dispatch = useEditorDispatch();
  if (!isSnapInteraction(activeTool, drawingState)) return null;
  return (
    <div data-dock data-testid="snap-bar" className="glass-panel flex items-center gap-1 rounded-xl border border-border px-1.5 py-1 shadow-[var(--shadow-panel)] select-none">
      <span className="px-1 text-2xs font-semibold text-muted-foreground">{t('snap.title')}</span>
      {SNAP_CATEGORIES.map(({ labelKey, types }) => {
        const on = types.every(ty => !disabledSnapTypes.has(ty));
        return (
          <button key={labelKey} type="button" aria-pressed={on} onClick={() => dispatch({ type: 'TOGGLE_SNAP_CATEGORY', types })}
            className={cn('cursor-pointer whitespace-nowrap rounded-md border-none px-2 py-1 text-xs transition-colors',
              on ? 'bg-[var(--accent-dim)] text-primary' : 'bg-transparent text-muted-foreground hover:bg-accent hover:text-foreground')}>
            {t(labelKey)}
          </button>
        );
      })}
    </div>
  );
}
