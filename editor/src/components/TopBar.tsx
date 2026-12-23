import { memo } from 'react';
import { DISPLAY_UNITS, defaultUnitOf, setDisplayUnit, useDisplayUnit } from '../utils/displayUnit.ts';
import type { ProjectUnit } from '../types.ts';
import { SHEETS_TOGGLE_EVENT } from '../sheets/events.ts';
import { useTranslation } from 'react-i18next';
import { useEditorState, useEditorDispatch } from '../state/EditorContext.tsx';
import { usePhoneLayout } from '../hooks/usePhoneLayout.ts';
import { DISCIPLINES } from '../model/tableRegistry.ts';
import type { ViewMode } from '../state/editorTypes.ts';
import { Select, SelectTrigger, SelectContent, SelectItem, SelectSeparator } from './ui/select';
import { openDialog } from '../state/modifyUi.ts';
import { Separator } from './ui/separator';
import { cn } from '../lib/utils';
import { getProjectUnits } from '../utils/units.ts';
import { Icon } from './Icons.tsx';
import { WARNINGS_TOGGLE_EVENT, WarnIcon } from './WarningsPanel.tsx';

const SETTINGS = 'settings';

function TopBar({ warningCount = 0 }: { warningCount?: number }) {
  const { t, i18n } = useTranslation();
  const state = useEditorState();
  const phone = usePhoneLayout();
  const { viewMode, activeDiscipline, showArchContext } = state;
  const projectUnit = getProjectUnits(state);
  const unit = useDisplayUnit(projectUnit);
  const dispatch = useEditorDispatch();

  const showArchToggle = activeDiscipline !== 'architecture' && activeDiscipline !== 'all';

  return (
    <div data-tour="topbar" data-bar data-canvas-overlay="top" className="absolute top-3 left-1/2 pointer-fine:lg:max-[1119px]:left-[calc(50%-24px)] z-30 flex -translate-x-1/2 items-center gap-0.5 compact:top-[72px] compact:max-w-[calc(100%-1.5rem)] compact:overflow-x-auto compact:[scrollbar-width:none] short:top-3 short:left-auto short:right-[160px] short:max-w-[calc(100%-370px)] short:translate-x-0 glass-panel rounded-xl border border-border px-1.5 py-1 phone:gap-0.5 phone:px-0.5 phone:[&_button]:min-w-10! shadow-[var(--shadow-panel)] select-none animate-in fade-in slide-in-from-top-2 duration-200">
      {/* Discipline selector */}
      <Select value={activeDiscipline ?? DISCIPLINES[0]} onValueChange={(v) => { if (v) dispatch({ type: 'SET_DISCIPLINE', discipline: v }); }}>
        <SelectTrigger aria-label={t('discipline.label')} className="h-8 shrink-0 gap-1.5 border-none bg-transparent px-2.5 phone:gap-1 phone:px-1.5 text-2xs font-medium shadow-none hover:bg-accent dark:bg-transparent dark:hover:bg-accent">
          <span>{phone && activeDiscipline && i18n.exists(`discipline.short.${activeDiscipline}`) ? t(`discipline.short.${activeDiscipline}`) : t(`discipline.${activeDiscipline}`, activeDiscipline ? activeDiscipline.charAt(0).toUpperCase() + activeDiscipline.slice(1) : '')}</span>
        </SelectTrigger>
        <SelectContent side="bottom" sideOffset={8} alignItemWithTrigger={false}>
          {DISCIPLINES.map(d => (
            <SelectItem key={d} value={d} className="text-2xs">
              {t(`discipline.${d}`, d.charAt(0).toUpperCase() + d.slice(1))}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>

      {/* Architecture context toggle */}
      {showArchToggle && (
        <button
          className={cn(
            'flex h-8 shrink-0 whitespace-nowrap cursor-pointer items-center justify-center gap-1 rounded-md border-none px-2 text-2xs transition-all',
            showArchContext
              ? 'bg-[var(--accent-dim)] text-primary'
              : 'bg-transparent text-muted-foreground hover:bg-accent hover:text-foreground'
          )}
          onClick={() => dispatch({ type: 'TOGGLE_ARCH_CONTEXT' })}
          title={t('topbar.archContext', 'Show architecture as context')}
        >
          {t('topbar.archContextShort', 'Arch')}
        </button>
      )}

      {/* Architecture view: show structural columns / walls / slabs */}
      {activeDiscipline === 'architecture' && (
        <button
          className={cn(
            'flex h-8 shrink-0 whitespace-nowrap cursor-pointer items-center justify-center gap-1 rounded-md border-none px-2 text-2xs transition-all',
            state.viewOptions.showStructureInArch
              ? 'bg-[var(--accent-dim)] text-primary'
              : 'bg-transparent text-muted-foreground hover:bg-accent hover:text-foreground'
          )}
          onClick={() => dispatch({ type: 'TOGGLE_VIEW_OPTION', key: 'showStructureInArch' })}
          title={t('topbar.structContext')}
        >
          {t('topbar.structContextShort')}
        </button>
      )}

      <Separator orientation="vertical" className="mx-0.5 self-stretch phone:hidden" />

      {/* Unit lengths are shown and typed in; the files keep the project's (last on phones, where the bar scrolls) */}
      <Select<string> value={unit} onValueChange={v => { if (v === SETTINGS) openDialog({ kind: 'projectSettings' }); else if (v) setDisplayUnit(v === defaultUnitOf(projectUnit) ? null : v as ProjectUnit); }}>
        <SelectTrigger aria-label={`${t('topbar.unit')}: ${unit}`} title={t('topbar.unit')} data-testid="project-unit"
          className="h-8 shrink-0 gap-1 border-none bg-transparent px-2 text-2xs font-medium text-muted-foreground shadow-none hover:bg-accent hover:text-foreground dark:bg-transparent dark:hover:bg-accent phone:order-last phone:px-1.5 phone:[&_svg]:hidden">
          <span>{unit}</span>
        </SelectTrigger>
        <SelectContent side="bottom" sideOffset={8} alignItemWithTrigger={false}>
          {DISPLAY_UNITS.map(u => (
            <SelectItem key={u} value={u} className="text-2xs" data-testid={`unit-${u}`}>
              <span className="w-6 tabular-nums">{u}</span><span className="text-muted-foreground">{t(`unit.name.${u}`)}</span>
            </SelectItem>
          ))}
          <SelectSeparator />
          <SelectItem value={SETTINGS} data-testid="open-project-settings">{t('projectSettings.open')}</SelectItem>
        </SelectContent>
      </Select>

      <Separator orientation="vertical" className="mx-0.5 self-stretch phone:hidden" />

      {/* 2D / 3D toggle */}
      <div className="flex items-center gap-0.5">
        {(['2d', '3d'] as const).map((mode: ViewMode) => (
          <button
            key={mode}
            className={cn(
              'flex size-8 cursor-pointer items-center justify-center rounded-md border-none text-2xs font-semibold uppercase transition-all',
              viewMode === mode
                ? 'bg-[var(--accent-dim)] text-primary'
                : 'bg-transparent text-muted-foreground hover:bg-accent hover:text-foreground'
            )}
            onClick={() => dispatch({ type: 'SET_VIEW_MODE', mode, explicit: true })}
          >
            {mode}
          </button>
        ))}
      </div>

      <Separator orientation="vertical" className="mx-0.5 self-stretch phone:hidden" />

      {/* Schedules (quantities) */}
      <button
        className="flex h-8 cursor-pointer items-center justify-center gap-1 rounded-md border-none bg-transparent px-2 text-2xs text-muted-foreground transition-all hover:bg-accent hover:text-foreground"
        onClick={() => window.dispatchEvent(new CustomEvent('bimdown:toggle-schedule'))}
        title={t('schedule.open')}
        data-testid="open-schedule"
      >
        <Icon name="schedule" width={15} height={15} />
        <span className="phone:hidden pointer-fine:max-[1119px]:hidden">{t('schedule.short')}</span>
      </button>

      {/* Warnings (Review Warnings): count badge, opens the warnings panel */}
      <button
        className={cn(
          'relative flex h-8 cursor-pointer items-center justify-center gap-1 rounded-md border-none bg-transparent px-2 text-2xs transition-all hover:bg-accent hover:text-foreground',
          warningCount > 0 ? 'text-warning' : 'text-muted-foreground',
        )}
        onClick={() => window.dispatchEvent(new CustomEvent(WARNINGS_TOGGLE_EVENT))}
        title={t('warnings.open', { count: warningCount })}
        data-testid="open-warnings"
      >
        <WarnIcon />
        {warningCount > 0 && (
          <span data-testid="warnings-badge" className="min-w-4 rounded-full phone:absolute phone:right-0 phone:top-0 bg-amber-700 px-1 text-center text-2xs font-semibold leading-4 text-white tabular-nums">
            {warningCount > 99 ? '99+' : warningCount}
          </span>
        )}
      </button>

      {/* Sheets (title block + placed views, PDF / DXF sheet sets) */}
      <button
        className="flex h-8 cursor-pointer items-center justify-center gap-1 rounded-md border-none bg-transparent px-2 text-2xs text-muted-foreground transition-all hover:bg-accent hover:text-foreground"
        onClick={() => window.dispatchEvent(new CustomEvent(SHEETS_TOGGLE_EVENT))}
        title={t('sheets.open')}
        data-testid="open-sheets"
      >
        <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round">
          <rect x="1.5" y="3" width="13" height="10" rx="1" /><path d="M10.5 3v10M10.5 9.5h4M3.5 5.5h5v4h-5z" />
        </svg>
        <span className="phone:hidden pointer-fine:max-[1119px]:hidden">{t('sheets.short')}</span>
      </button>
    </div>
  );
}

export default memo(TopBar);
