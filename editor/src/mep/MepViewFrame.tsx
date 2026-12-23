import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { useCoreEditorState } from '../state/EditorContext.tsx';
import { systemLabel } from '../model/displayNames.ts';
import { useMepProblems } from './MepPanel.tsx';
import { setMepView, useMepView, UNASSIGNED, type ProblemMarker } from './mepView.ts';

/** What the MEP lists put on the canvas: the marks of the check, and which system alone is shown, with the way back. */
export default function MepViewFrame() {
  const { t } = useTranslation();
  const { project } = useCoreEditorState();
  const { isolate, showProblems } = useMepView();
  const problems = useMepProblems(showProblems);

  useEffect(() => {
    if (!showProblems) return;
    const markers = new Map<string, ProblemMarker[]>();
    for (const p of problems) {
      if (!p.at) continue;
      const list = markers.get(p.id) ?? [];
      list.push({ x: p.at[0], y: p.at[1], severity: p.severity });
      markers.set(p.id, list);
    }
    setMepView({ problemMarkers: markers });
  }, [problems, showProblems]);

  if (!isolate) return null;
  const def = project?.mepSystems.find(s => s.system_type === isolate);
  const name = isolate === UNASSIGNED ? t('mep.systems.unassigned') : [def && systemLabel(def), isolate].filter((x, i, a) => x && a.indexOf(x) === i).join(' ');
  return (
    <button type="button" data-testid="isolate-exit" onPointerDown={e => e.stopPropagation()} onClick={() => setMepView({ isolate: null })}
      className="absolute top-[104px] mid-free z-20 -translate-x-1/2 cursor-pointer whitespace-nowrap rounded-xl border-none bg-primary px-3 py-1.5 text-2xs font-medium text-primary-foreground shadow-[var(--shadow-panel)] hover:bg-cyan-800 compact:top-[calc(var(--bars-top)+48px)] pointer-coarse:min-h-10">
      {t('mep.systems.only', { system: name })} · {t('mep.systems.showAll')}
    </button>
  );
}
