import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { useEditorDispatch, useEditorState } from '../state/EditorContext.tsx';
import { belowEmptyLevel, copyFromBelow } from '../state/fromBelow.ts';
import { showNotice } from '../state/modifyUi.ts';
import { levelLabel } from '../model/displayNames.ts';

/** On an empty level over one with walls: a way to start from those. Gone with the first element, and while a tool is in use. */
export default function EmptyLevel() {
  const { t } = useTranslation();
  const state = useEditorState();
  const dispatch = useEditorDispatch();
  const idle = !state.readonly && state.viewMode === '2d' && !state.views.open && (state.activeTool === 'select' || state.activeTool === 'pan');
  const below = useMemo(() => (idle ? belowEmptyLevel(state) : null), [idle, state.document, state.project, state.currentLevel]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!below) return null;
  const copy = () => {
    const patches = copyFromBelow(state, below);
    dispatch({ type: 'APPLY_LEVEL_EDITS', description: 'Copy to levels', patches });
    showNotice('notice.copiedBelow', { name: levelLabel(t, below.level), count: [...patches.values()].reduce((n, p) => n + p.size, 0) });
  };
  return (
    <div data-dock="text" data-testid="empty-level" className="absolute top-16 mid-free z-20 w-max max-w-[calc(100vw-24px)] -translate-x-1/2 animate-in fade-in duration-200">
      <div className="glass-panel flex flex-wrap items-center justify-center gap-x-3 gap-y-1 rounded-xl border border-border px-3 py-1.5 text-2xs shadow-[var(--shadow-panel)]">
        <span className="select-none text-muted-foreground">{t('levels.empty')}</span>
        <button type="button" onClick={copy} data-testid="copy-below"
          className="cursor-pointer border-none bg-transparent p-0 font-medium text-primary hover:underline pointer-coarse:min-h-10">{t('levels.copyBelow')}</button>
      </div>
    </div>
  );
}
