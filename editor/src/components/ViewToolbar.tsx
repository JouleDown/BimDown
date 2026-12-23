import { memo } from 'react';
import type React from 'react';
import { useTranslation } from 'react-i18next';
import { useEditorState, useEditorDispatch } from '../state/EditorContext.tsx';
import type { Floor3DMode } from '../state/editorTypes.ts';
import { Tooltip, TooltipTrigger, TooltipContent } from './ui/tooltip';
import { Select, SelectTrigger, SelectContent, SelectItem } from './ui/select';
import { Separator } from './ui/separator';
import { cn } from '../lib/utils';
import { keyText } from '../utils/keyText.ts';
import { toggleShortcuts } from '../state/modifyUi.ts';
import ViewControls from '../views/ViewControls.tsx';

interface ViewToolbarProps {
  onZoomToFit?: () => void;
  scale?: number;
}

function ViewToolbar({ onZoomToFit, scale }: ViewToolbarProps) {
  const { t } = useTranslation();
  const { viewMode, floor3DMode, showMinimap, viewOptions } = useEditorState();
  const dispatch = useEditorDispatch();

  return (
    <div data-tour="viewbar" data-bar data-canvas-overlay="bottom" className="absolute bottom-3 compact:bottom-[80px] compact:max-w-[calc(100%-1.5rem)] compact:overflow-x-auto compact:[scrollbar-width:none] compact:[&>*]:shrink-0 short:static short:shrink-0 left-3 z-30 flex items-center gap-0.5 glass-panel rounded-xl border border-border px-1.5 py-1 shadow-[var(--shadow-panel)] select-none">
      {/* Zoom to fit (both 2D and 3D) */}
      {onZoomToFit && (
        <>

          <Tooltip>
            <TooltipTrigger
              className="flex size-8 cursor-pointer items-center justify-center rounded-lg border-none bg-transparent text-muted-foreground transition-all hover:bg-accent hover:text-foreground"
              onClick={onZoomToFit}
              aria-label={t('view.zoomToFit')}
            >
              <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                <path d="M3 7.5L8 3l5 4.5" />
                <path d="M4 7v5.5a.5.5 0 00.5.5h2.75V10h1.5v3h2.75a.5.5 0 00.5-.5V7" />
              </svg>
            </TooltipTrigger>
            <TooltipContent side="top">{t('view.zoomToFit')} ({keyText('⌘0')})</TooltipContent>
          </Tooltip>
        </>
      )}

      {/* 2D-only: scale display */}
      {viewMode === '2d' && scale != null && (
        <span className="px-1 text-[10px] tabular-nums text-muted-foreground phone:hidden">
          {(scale * 100).toFixed(scale < 0.01 ? 1 : 0)}%
        </span>
      )}

      {/* 3D-only: floor display mode dropdown */}
      {viewMode === '3d' && (
        <>
          <Separator orientation="vertical" className="mx-0.5 self-stretch" />
          <FloorModeDropdown floor3DMode={floor3DMode} onChange={(mode) => dispatch({ type: 'SET_FLOOR_3D_MODE', mode })} />
        </>
      )}

      {/* 2D: element tags + grid bubbles at both ends */}
      {viewMode === '2d' && (
        <>
          <Separator orientation="vertical" className="mx-0.5 self-stretch" />
          <ViewOptionToggle
            on={viewOptions.showElementNumbers}
            onClick={() => dispatch({ type: 'TOGGLE_VIEW_OPTION', key: 'showElementNumbers' })}
            label={t('view.toggleNumbers')}
          >
            <path d="M3 4.5h10M3 8h6M3 11.5h8" />
            <path d="M12 9.5l1.5 1.5L12 12.5" strokeWidth="1.2" />
          </ViewOptionToggle>
          <ViewOptionToggle
            on={viewOptions.gridBubblesBothEnds}
            onClick={() => dispatch({ type: 'TOGGLE_VIEW_OPTION', key: 'gridBubblesBothEnds' })}
            label={t('view.toggleGridBubbles')}
          >
            <circle cx="3.5" cy="8" r="2" />
            <circle cx="12.5" cy="8" r="2" />
            <path d="M5.5 8h5" strokeDasharray="1.5 1" />
          </ViewOptionToggle>
          <ViewOptionToggle
            on={viewOptions.showLevelBelow}
            onClick={() => dispatch({ type: 'TOGGLE_VIEW_OPTION', key: 'showLevelBelow' })}
            label={t('view.toggleLevelBelow')}
          >
            <path d="M2 6.5l6-3 6 3-6 3z" />
            <path d="M2 9.5l6 3 6-3" strokeDasharray="1.5 1" />
          </ViewOptionToggle>
        </>
      )}

      {/* 3D: grids */}
      {viewMode === '3d' && (
        <ViewOptionToggle
          on={viewOptions.showGrids3D}
          onClick={() => dispatch({ type: 'TOGGLE_VIEW_OPTION', key: 'showGrids3D' })}
          label={t('view.toggleGrids3D')}
        >
          <path d="M5 2v12M11 2v12M2 5h12M2 11h12" strokeDasharray="2 1" />
        </ViewOptionToggle>
      )}

      {/* Minimap toggle */}
      {viewMode === '2d' && (
        <>
          <Separator orientation="vertical" className="mx-0.5 self-stretch phone:hidden" />
          <Tooltip>
            <TooltipTrigger
              className={cn(
                'phone:hidden flex size-8 cursor-pointer items-center justify-center rounded-lg border-none transition-all',
                showMinimap
                  ? 'bg-[var(--accent-dim)] text-[var(--color-accent)]'
                  : 'bg-transparent text-muted-foreground hover:bg-accent hover:text-foreground'
              )}
              onClick={() => dispatch({ type: 'TOGGLE_MINIMAP' })}
              aria-pressed={showMinimap}
              aria-label={t('view.toggleMinimap')}
            >
              <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                <rect x="2" y="2" width="12" height="8" rx="1" />
                <rect x="4" y="4" width="4" height="3" rx="0.5" strokeWidth="1" />
              </svg>
            </TooltipTrigger>
            <TooltipContent side="top">{t('view.toggleMinimap')}</TooltipContent>
          </Tooltip>
        </>
      )}

      <ViewControls />

      {/* The shortcut list: also the ? key (nothing to show without a keyboard) */}
      <Tooltip>
        <TooltipTrigger
          className="pointer-coarse:hidden flex size-8 cursor-pointer items-center justify-center rounded-lg border-none bg-transparent text-muted-foreground transition-all hover:bg-accent hover:text-foreground"
          onClick={toggleShortcuts}
          aria-label={t('shortcut.title')}
          data-testid="open-shortcuts"
        >
          <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
            <rect x="1.5" y="4" width="13" height="8" rx="1.5" />
            <path d="M4.5 6.7h0M7 6.7h0M9.5 6.7h0M11.9 6.7h0M5 9.5h6" />
          </svg>
        </TooltipTrigger>
        <TooltipContent side="top">{t('shortcut.title')} (?)</TooltipContent>
      </Tooltip>
    </div>
  );
}

/** Small on/off icon button for a display option. */
function ViewOptionToggle({ on, onClick, label, children }: { on: boolean; onClick: () => void; label: string; children: React.ReactNode }) {
  return (
    <Tooltip>
      <TooltipTrigger
        className={cn(
          'flex size-8 cursor-pointer items-center justify-center rounded-lg border-none transition-all',
          on
            ? 'bg-[var(--accent-dim)] text-[var(--color-accent)]'
            : 'bg-transparent text-muted-foreground hover:bg-accent hover:text-foreground'
        )}
        onClick={onClick}
        aria-pressed={on}
        aria-label={label}
      >
        <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
          {children}
        </svg>
      </TooltipTrigger>
      <TooltipContent side="top">{label}</TooltipContent>
    </Tooltip>
  );
}

const FLOOR_3D_OPTIONS: { mode: Floor3DMode; labelKey: string }[] = [
  { mode: 'current', labelKey: 'view.floor.current' },
  { mode: 'current+below', labelKey: 'view.floor.below' },
  { mode: 'all', labelKey: 'view.floor.all' },
];

function FloorModeDropdown({ floor3DMode, onChange }: { floor3DMode: Floor3DMode; onChange: (mode: Floor3DMode) => void }) {
  const { t } = useTranslation();

  return (
    <Select value={floor3DMode} onValueChange={(v) => onChange(v as Floor3DMode)}>
      <SelectTrigger size="sm" aria-label={t('view.floor.label')} className="h-7 border-none bg-transparent px-2 text-[10px] font-medium text-muted-foreground shadow-none hover:bg-accent hover:text-foreground">
        <span className="truncate">{t(FLOOR_3D_OPTIONS.find(o => o.mode === floor3DMode)?.labelKey ?? '')}</span>
      </SelectTrigger>
      <SelectContent side="top" sideOffset={8} alignItemWithTrigger={false}>
        {FLOOR_3D_OPTIONS.map(({ mode, labelKey }) => (
          <SelectItem key={mode} value={mode} className="text-[11px]">
            {t(labelKey)}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

export default memo(ViewToolbar);
