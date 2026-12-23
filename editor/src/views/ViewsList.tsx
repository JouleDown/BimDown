import { Plus, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useEditorDispatch, useEditorState } from '../state/EditorContext.tsx';
import { showNotice } from '../state/modifyUi.ts';
import { keyText } from '../utils/keyText.ts';
import { cn } from '../lib/utils';
import PanelHead from '../components/PanelHead.tsx';
import { useFolded } from '../hooks/useFolded.ts';
import type { ElevationDir, OpenView } from './viewTypes.ts';

const DIRS: ElevationDir[] = ['north', 'south', 'east', 'west'];
const on = 'bg-[var(--accent-dim)] font-medium text-primary', off = 'bg-transparent text-muted-foreground hover:bg-accent hover:text-foreground';

/** The elevations and sections of the model, under the levels: a click opens one beside the plan, a click on the open one closes it. */
export default function ViewsList() {
  const { t } = useTranslation();
  const { project, readonly, views, activeTool } = useEditorState();
  const dispatch = useEditorDispatch();
  const [folded, toggle] = useFolded('views');
  const sections = project?.sections ?? [];
  const row = (view: OpenView, open: boolean) => ({
    'aria-pressed': open,
    onClick: () => dispatch({ type: 'OPEN_VIEW', view: open ? null : view }),
  });
  return (
    <div data-testid="views-list" className="glass-panel flex min-h-0 max-h-[30%] shrink-0 flex-col rounded-xl border border-[var(--panel-border)] shadow-[var(--shadow-panel)]">
      <PanelHead title={t('views.list')} folded={folded} onToggle={toggle}>
        {!readonly && (
          <button className={cn('-mr-0.5 flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-md border-none', activeTool === 'draw_section' ? on : off)}
            data-testid="new-section" title={t('views.newSection')} aria-label={t('views.newSection')}
            onClick={() => dispatch({ type: 'SET_TOOL', tool: activeTool === 'draw_section' ? 'select' : 'draw_section' })}>
            <Plus size={14} />
          </button>
        )}
      </PanelHead>
      {!folded && <div className="flex min-h-0 flex-col gap-px overflow-y-auto px-2 pb-2">
        <div className="grid grid-cols-4 gap-px">
          {DIRS.map(d => {
            const open = views.open?.kind === 'elevation' && views.open.dir === d;
            return (
              <button key={d} data-testid={`elevation-${d}`} title={t('views.elevationOf', { dir: t(`views.dir.${d}`) })}
                className={cn('h-7 cursor-pointer rounded-md border-none px-0 text-xs pointer-coarse:h-10', open ? on : off)} {...row({ kind: 'elevation', dir: d }, open)}>
                {t(`views.dir.${d}`)}
              </button>
            );
          })}
        </div>
        {sections.map(s => {
          const open = views.open?.kind === 'section' && views.open.id === s.id;
          return (
            <div key={s.id} className="group relative flex">
              <button data-testid={`open-section-${s.id}`}
                className={cn('h-7 min-w-0 flex-1 cursor-pointer truncate rounded-md border-none px-2 text-left text-xs pointer-coarse:h-10', open ? on : off)} {...row({ kind: 'section', id: s.id }, open)}>
                {t('views.sectionOf', { name: s.name || s.id })}
              </button>
              {!readonly && (
                <button className="absolute inset-y-0 right-0 my-auto flex size-7 cursor-pointer items-center justify-center rounded-md border-none bg-transparent text-muted-foreground opacity-0 hover:text-destructive focus-visible:opacity-100 group-hover:opacity-100 pointer-coarse:size-10 pointer-coarse:opacity-100"
                  title={t('views.deleteSection')} aria-label={`${t('views.deleteSection')} ${s.name || s.id}`}
                  onClick={() => {
                    dispatch({ type: 'REMOVE_SECTION', id: s.id });
                    showNotice('notice.deleted', { what: t('views.sectionOf', { name: s.name || s.id }), undo: keyText('⌘Z') });
                  }}>
                  <X size={13} />
                </button>
              )}
            </div>
          );
        })}
      </div>}
    </div>
  );
}
