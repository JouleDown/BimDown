/**
 * View toolbar additions: the plan view-range popover (cut height, overhead style, RCP) and the 3D
 * section-box buttons.
 */
import { getProjectUnits, shownUnitLabel, unitsPerMetreOf } from '../utils/units.ts';
import { LengthInput } from '../components/LengthInput.tsx';
import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useEditorState, useEditorDispatch } from '../state/EditorContext.tsx';
import { Tooltip, TooltipTrigger, TooltipContent } from '../components/ui/tooltip';
import { Popover, PopoverContent, PopoverTrigger } from '../components/ui/popover';
import { Select, SelectContent, SelectItem, SelectTrigger } from '../components/ui/select';
import { Separator } from '../components/ui/separator';
import { cn } from '../lib/utils';
import { DEFAULT_CUT_HEIGHT, PLAN_SCALES, storePlanScale } from './viewTypes.ts';
import { metre } from '../annotation/geometry.ts';

const ICON_BTN = 'flex size-8 cursor-pointer items-center justify-center rounded-md border-none transition-all';
const idle = 'bg-transparent text-muted-foreground hover:bg-accent hover:text-foreground';
const active = 'bg-[var(--accent-dim)] text-primary';

function BarPopover({ label, icon, on, testId, children }: { label: string; icon: ReactNode; on?: boolean; testId: string; children: (close: () => void) => ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <Tooltip>
        <TooltipTrigger render={<PopoverTrigger />} className={cn(ICON_BTN, open || on ? active : idle)} data-testid={testId} aria-label={label}>
          {icon}
        </TooltipTrigger>
        {!open && <TooltipContent side="top">{label}</TooltipContent>}
      </Tooltip>
      <PopoverContent className="min-w-[190px] p-1.5" sideOffset={8} data-testid={`${testId}-panel`}>{children(() => setOpen(false))}</PopoverContent>
    </Popover>
  );
}

function ViewRangePopover() {
  const { t } = useTranslation();
  const { views, currentLevel, document: doc, project } = useEditorState();
  const dispatch = useEditorDispatch();
  const cut = views.planCut[currentLevel] ?? DEFAULT_CUT_HEIGHT * metre();
  const unit = getProjectUnits({ project });
  // The cut lies in the storey: up to the level above, and on the top level as high as a hall
  const levels = project?.levels ?? [];
  const base = levels.find(l => l.id === currentLevel)?.elevation ?? 0;
  const above = levels.map(l => l.elevation).filter(e => e > base);
  const storey = above.length > 0 ? Math.min(...above) - base : 10 * unitsPerMetreOf(unit);
  const hasCeilings = !!doc && Array.from(doc.elements.values()).some(e => e.tableName === 'ceiling');
  return (
    <BarPopover
      label={t('views.viewRange')}
      testId="view-range"
      on={views.rcp}
      icon={(
        <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round">
          <path d="M2 3h12" strokeDasharray="2 1.5" /><path d="M1.5 8.5h13" /><path d="M2 13h12" />
          <path d="M8 4.5v2.5M8 10v2" strokeWidth="1.1" />
        </svg>
      )}
    >
      {() => (
        <div className="flex flex-col gap-2 p-1.5">
          <div className="flex items-center justify-between gap-4">
            <span>{t('views.planScale')}</span>
            <Select value={String(views.planScale)} onValueChange={v => {
              const scale = parseInt(v ?? '', 10);
              if (!scale) return;
              storePlanScale(scale);
              dispatch({ type: 'SET_PLAN_SCALE', scale });
            }}>
              <SelectTrigger size="sm" className="w-20 tabular-nums" aria-label={t('views.planScale')} data-testid="plan-scale"><span>1:{views.planScale}</span></SelectTrigger>
              <SelectContent align="end">
                {[...new Set([...PLAN_SCALES, views.planScale])].sort((a, b) => a - b).map(s => <SelectItem key={s} value={String(s)}>1:{s}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          {/* Without a note or a dimension in sight nothing changes: say what it is for */}
          <p className="-mt-1 max-w-52 text-2xs leading-snug text-muted-foreground">{t('views.planScaleTitle')}</p>
          <label className="flex items-center justify-between gap-4">
            <span>{t('views.cutHeight')} ({shownUnitLabel(unit)})</span>
            <LengthInput
              key={currentLevel} unit={unit} testId="cut-height"
              step={0.1} min={0} limit={{ min: 0, max: storey }}
              className="h-7 w-20 px-2 text-right tabular-nums"
              value={String(cut)}
              onCommit={v => dispatch({ type: 'SET_PLAN_CUT', levelId: currentLevel, height: Number(v) })}
            />
          </label>
          <div className="flex items-center justify-between gap-4">
            <span>{t('views.aboveCut')}</span>
            <div className="flex rounded-md border border-border p-0.5">
              {(['dashed', 'hidden'] as const).map(style => (
                <button key={style} data-testid={`above-${style}`}
                  className={cn('h-7 cursor-pointer rounded-md border-none px-2 text-xs', views.aboveCut === style ? active : 'bg-transparent text-muted-foreground')}
                  onClick={() => dispatch({ type: 'SET_ABOVE_CUT_STYLE', style })}>
                  {t(`views.above.${style}`)}
                </button>
              ))}
            </div>
          </div>
          {(hasCeilings || views.rcp) && (
            <label className="flex cursor-pointer items-center justify-between gap-4" title={t('views.rcpTitle')}>
              <span>{t('views.rcp')}</span>
              <input type="checkbox" data-testid="rcp-toggle" checked={views.rcp} onChange={() => dispatch({ type: 'TOGGLE_RCP' })} />
            </label>
          )}
        </div>
      )}
    </BarPopover>
  );
}

function SectionBoxButtons() {
  const { t } = useTranslation();
  const { views, selectedIds } = useEditorState();
  const dispatch = useEditorDispatch();
  const on = views.sectionBox.enabled;
  return (
    <>
      <Tooltip>
        <TooltipTrigger className={cn(ICON_BTN, on ? active : idle)} data-testid="section-box-toggle" aria-label={t('views.sectionBox')} aria-pressed={on}
          onClick={() => dispatch({ type: 'SET_SECTION_BOX', enabled: !on })}>
          <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round">
            <path d="M8 1.8l5.5 3v6.4L8 14.2l-5.5-3V4.8z" /><path d="M2.5 4.8L8 7.8l5.5-3M8 7.8v6.4" strokeDasharray="1.6 1.2" />
          </svg>
        </TooltipTrigger>
        <TooltipContent side="top">{t('views.sectionBox')}</TooltipContent>
      </Tooltip>
      {on && (
        <>
          <button className={cn('h-7 cursor-pointer rounded-md border-none px-1.5 text-2xs font-medium disabled:cursor-default disabled:opacity-40', idle)}
            data-testid="section-box-fit" disabled={selectedIds.size === 0}
            onClick={() => window.dispatchEvent(new Event('section-box-fit'))}>
            {t('views.fitSelection')}
          </button>
          <button className={cn('h-7 cursor-pointer rounded-md border-none px-1.5 text-2xs font-medium', idle)}
            data-testid="section-box-reset"
            onClick={() => window.dispatchEvent(new Event('section-box-reset'))}>
            {t('views.reset')}
          </button>
        </>
      )}
    </>
  );
}

/** Everything the view toolbar gains for views; rendered after its existing buttons. */
export default function ViewControls() {
  const { viewMode } = useEditorState();
  return (
    <>
      {viewMode === '3d' && <Separator orientation="vertical" className="mx-0.5 self-stretch" />}
      {viewMode === '2d' ? <ViewRangePopover /> : <SectionBoxButtons />}
    </>
  );
}
