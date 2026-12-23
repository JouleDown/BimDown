import { useTranslation } from 'react-i18next';
import { Magnet } from 'lucide-react';
import { useTouchInput } from '../hooks/useTouchInput.ts';
import type { EditorState } from '../state/editorTypes.ts';
import { Select, SelectContent, SelectItem, SelectTrigger } from './ui/select';
import { useEditorState, useEditorDispatch } from '../state/EditorContext.tsx';
import type { SnapType } from '../utils/snap.ts';
import OptionsBar, { type BarItem } from './OptionsBar.tsx';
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

/** Snapping among a tool's settings: a list of the snap types. Fingers have it in the draw bar. */
export function useSnapItem(): BarItem | null {
  const { t } = useTranslation();
  const { disabledSnapTypes } = useEditorState();
  const dispatch = useEditorDispatch();
  const touch = useTouchInput();
  if (touch) return null;
  const isOn = (types: SnapType[]) => types.every(ty => !disabledSnapTypes.has(ty));
  const on = SNAP_CATEGORIES.filter(c => isOn(c.types)).map(c => c.labelKey), all = SNAP_CATEGORIES.length;
  return { id: 'snap', label: t('snap.title'), row: true, changed: on.length < all, control: place => (
    <Select multiple value={on} onValueChange={(next: string[]) => {
      for (const { labelKey, types } of SNAP_CATEGORIES) if (next.includes(labelKey) !== isOn(types)) dispatch({ type: 'TOGGLE_SNAP_CATEGORY', types });
    }}>
      <SelectTrigger size="sm" data-testid="snap-toggle" aria-label={t('snap.title')} title={`${t('snap.title')} ${on.length}/${all}`} className={cn('h-7 gap-1 rounded-md px-1.5 text-xs', place === 'more' && 'w-full')}>
        <span className="flex items-center gap-1"><Magnet className={cn('size-3.5', on.length < all && 'text-primary')} />{place === 'more' && <span className="tabular-nums">{on.length}/{all}</span>}</span>
      </SelectTrigger>
      <SelectContent data-testid="snap-list">
        {SNAP_CATEGORIES.map(({ labelKey }) => <SelectItem key={labelKey} value={labelKey}>{t(labelKey)}</SelectItem>)}
      </SelectContent>
    </Select>
  ) };
}

/** The bar of a tool that has no options but snaps (Move, a section line). */
export function SnapOnlyBar() {
  const { t } = useTranslation();
  const state = useEditorState();
  const snap = useSnapItem();
  if (!snap || state.readonly || !usesSnaps(state)) return null;
  return <OptionsBar tool={state.activeTool} testId="snap-bar" items={[{ ...snap, short: t('snap.title') }]} />;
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
