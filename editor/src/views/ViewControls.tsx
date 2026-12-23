/**
 * View toolbar additions: the plan view-range popover (cut height, overhead style, RCP) and the 3D
 * section-box buttons.
 */
import { getProjectUnits, shownUnitLabel, unitsPerMetreOf } from '../utils/units.ts';
import { LengthInput } from '../components/LengthInput.tsx';
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { useEditorState, useEditorDispatch } from '../state/EditorContext.tsx';
import { Tooltip, TooltipTrigger, TooltipContent } from '../components/ui/tooltip';
import { Separator } from '../components/ui/separator';
import { cn } from '../lib/utils';
import { DEFAULT_CUT_HEIGHT, PLAN_SCALES, storePlanScale } from './viewTypes.ts';
import { metre } from '../annotation/geometry.ts';

const ICON_BTN = 'flex size-8 cursor-pointer items-center justify-center rounded-lg border-none transition-all';
const idle = 'bg-transparent text-muted-foreground hover:bg-accent hover:text-foreground';
const active = 'bg-[var(--accent-dim)] text-[var(--color-accent)]';

function Popover({ label, icon, on, testId, children }: { label: string; icon: ReactNode; on?: boolean; testId: string; children: (close: () => void) => ReactNode }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  // Over the button, pulled back inside the window
  useLayoutEffect(() => {
    const button = ref.current?.getBoundingClientRect();
    const card = cardRef.current;
    if (!open || !button || !card) return;
    card.style.left = `${Math.max(8, Math.min(button.left, window.innerWidth - card.offsetWidth - 8))}px`;
    card.style.bottom = `${window.innerHeight - button.top + 8}px`;
  }, [open]);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node) && !cardRef.current?.contains(e.target as Node)) setOpen(false); };
    window.addEventListener('pointerdown', onDown, true);
    return () => window.removeEventListener('pointerdown', onDown, true);
  }, [open]);
  return (
    <div ref={ref} className="relative">
      <Tooltip>
        <TooltipTrigger className={cn(ICON_BTN, open || on ? active : idle)} onClick={() => setOpen(o => !o)} data-testid={testId} aria-label={label} aria-expanded={open}>
          {icon}
        </TooltipTrigger>
        {!open && <TooltipContent side="top">{label}</TooltipContent>}
      </Tooltip>
      {/* In the body: the bar clips what sticks out when it scrolls */}
      {open && createPortal(
        <div ref={cardRef} className="glass-panel fixed z-50 min-w-[190px] rounded-xl border border-border p-1.5 shadow-[var(--shadow-panel)]">
          {children(() => setOpen(false))}
        </div>,
        document.body,
      )}
    </div>
  );
}

function ViewRangePopover() {
  const { t } = useTranslation();
  const { views, currentLevel, document: doc, project } = useEditorState();
  const dispatch = useEditorDispatch();
  const cut = views.planCut[currentLevel] ?? DEFAULT_CUT_HEIGHT * metre();
  const unit = getProjectUnits({ project });
  const hasCeilings = !!doc && Array.from(doc.elements.values()).some(e => e.tableName === 'ceiling');
  return (
    <Popover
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
        <div className="flex flex-col gap-1.5 p-1">
          <label className="flex items-center justify-between gap-2 text-[11px]" title={t('views.planScaleTitle')}>
            <span>{t('views.planScale')}</span>
            <select
              data-testid="plan-scale"
              className="h-6 rounded-md border border-border bg-[var(--bg-input)] px-1 text-[11px] tabular-nums"
              value={views.planScale}
              onChange={e => {
                const scale = parseInt(e.target.value, 10);
                storePlanScale(scale);
                dispatch({ type: 'SET_PLAN_SCALE', scale });
              }}
            >
              {[...new Set([...PLAN_SCALES, views.planScale])].sort((a, b) => a - b).map(s => <option key={s} value={s}>1:{s}</option>)}
            </select>
          </label>
          <label className="flex items-center justify-between gap-2 text-[11px]">
            <span>{t('views.cutHeight')} ({shownUnitLabel(unit)})</span>
            <LengthInput
              key={currentLevel} unit={unit} testId="cut-height"
              step={0.1} min={0} limit={{ min: 0, max: 100 * unitsPerMetreOf(unit) }}
              className="h-6 w-16 rounded-md border border-border bg-[var(--bg-input)] px-1 text-right text-[11px] tabular-nums"
              value={String(cut)}
              onCommit={v => dispatch({ type: 'SET_PLAN_CUT', levelId: currentLevel, height: Number(v) })}
            />
          </label>
          <div className="flex items-center justify-between gap-2 text-[11px]">
            <span>{t('views.aboveCut')}</span>
            <div className="flex rounded-md border border-border p-0.5">
              {(['dashed', 'hidden'] as const).map(style => (
                <button key={style} data-testid={`above-${style}`}
                  className={cn('h-5 cursor-pointer rounded border-none px-1.5 text-[10px]', views.aboveCut === style ? active : 'bg-transparent text-muted-foreground')}
                  onClick={() => dispatch({ type: 'SET_ABOVE_CUT_STYLE', style })}>
                  {t(`views.above.${style}`)}
                </button>
              ))}
            </div>
          </div>
          {(hasCeilings || views.rcp) && (
            <label className="flex cursor-pointer items-center justify-between gap-2 text-[11px]" title={t('views.rcpTitle')}>
              <span>{t('views.rcp')}</span>
              <input type="checkbox" data-testid="rcp-toggle" checked={views.rcp} onChange={() => dispatch({ type: 'TOGGLE_RCP' })} />
            </label>
          )}
        </div>
      )}
    </Popover>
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
          <button className={cn('h-7 cursor-pointer rounded-md border-none px-1.5 text-[10px] font-medium disabled:cursor-default disabled:opacity-40', idle)}
            data-testid="section-box-fit" disabled={selectedIds.size === 0}
            onClick={() => window.dispatchEvent(new Event('section-box-fit'))}>
            {t('views.fitSelection')}
          </button>
          <button className={cn('h-7 cursor-pointer rounded-md border-none px-1.5 text-[10px] font-medium', idle)}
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
      <Separator orientation="vertical" className="mx-0.5 self-stretch" />
      {viewMode === '2d' ? <ViewRangePopover /> : <SectionBoxButtons />}
    </>
  );
}
