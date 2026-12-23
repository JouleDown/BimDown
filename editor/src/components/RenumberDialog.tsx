import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useEditorDispatch, useEditorState } from '../state/EditorContext.tsx';
import { showNotice } from '../state/modifyUi.ts';
import { renumberCategories, renumberPatches, type RenumberScope } from '../state/numbering.ts';
import { levelElements } from '../state/levelEdits.ts';
import { keyText } from '../utils/keyText.ts';
import { prefixFor } from '../model/autoNumber.ts';
import { Input } from './ui/input';
import { Field, FormDialog } from './ui/dialog';
import { cn } from '../lib/utils';

/** Changes listed before they are made. */
const MAX_LISTED = 200;

/**
 * Renumber (marks): the categories in the selection / this level / the
 * project, each with its prefix (saved to project_metadata.json), numbered
 * bottom-up and in plan order. Structural categories share one mark per type.
 */
export default function RenumberDialog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const state = useEditorState();
  const dispatch = useEditorDispatch();
  const [scope, setScope] = useState<RenumberScope>(() => (renumberCategories(state, 'selection').size > 0 ? 'selection' : 'level'));
  const cats = useMemo(() => renumberCategories(state, scope), [state, scope]);
  const [prefixes, setPrefixes] = useState<Record<string, string>>({});
  const [on, setOn] = useState<Set<string>>(new Set());
  useEffect(() => {
    // Marks are often on issued drawings already: the user says which change
    setOn(prev => new Set([...prev].filter(k => cats.has(k))));
    setPrefixes(p => {
      const next = { ...p };
      for (const k of cats.keys()) if (next[k] === undefined) next[k] = prefixFor(k, state.project?.metadata.numbering);
      return next;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cats]);

  const { config, patches, changes } = useMemo(() => {
    const config = { ...(state.project?.metadata.numbering ?? {}) };
    for (const k of on) {
      if (prefixes[k] !== undefined && prefixes[k] !== prefixFor(k, undefined)) config[k] = prefixes[k];
      else delete config[k];
    }
    const patches = on.size > 0 ? renumberPatches(state, scope, on, config) : new Map() as ReturnType<typeof renumberPatches>;
    const changes: { id: string; from: string; to: string }[] = [];
    for (const [levelId, patch] of patches) {
      const now = levelElements(state, levelId);
      for (const [id, el] of patch) changes.push({ id: `${levelId}/${id}`, from: now.get(id)?.attrs.number || '–', to: el?.attrs.number ?? '' });
    }
    return { config, patches, changes };
  }, [state, scope, on, prefixes]);

  const apply = () => {
    dispatch({ type: 'SET_NUMBERING', numbering: config, persist: true });
    const count = [...patches.values()].reduce((s, p) => s + p.size, 0);
    if (count > 0) dispatch({ type: 'APPLY_LEVEL_EDITS', description: `Renumber ${count} elements`, patches });
    showNotice('renumber.done', { count, undo: keyText('⌘Z') });
  };

  const prefixChanged = [...on].some(k => prefixes[k] !== prefixFor(k, state.project?.metadata.numbering));

  const catLabel = (k: string) => {
    const [table, sub] = k.split('.');
    return t(`renumber.cat.${k}`, { defaultValue: sub ? `${table} · ${sub}` : table });
  };

  return (
    <FormDialog title={t('renumber.apply')} hint={t('renumber.hint')} okLabel={t('renumber.apply')} onSubmit={apply} onClose={onClose} testId="renumber-dialog" className="w-96"
      okDisabled={on.size === 0 || (changes.length === 0 && !prefixChanged)}>
      <Field group label={t('renumber.scope')} className="mb-3">
        <div className="flex gap-1">
          {(['selection', 'level', 'project'] as const).map(s => (
            <button key={s} type="button" disabled={s === 'selection' && state.selectedIds.size === 0}
              data-testid={`renumber-scope-${s}`}
              className={cn('h-7 cursor-pointer rounded-md border px-2 text-xs disabled:cursor-default disabled:opacity-40', scope === s ? 'border-primary text-foreground' : 'border-border text-muted-foreground')}
              onClick={() => setScope(s)}>{t(`renumber.scope.${s}`)}</button>
          ))}
        </div>
      </Field>
        {cats.size === 0 ? (
          <div className="text-xs text-muted-foreground">{t('renumber.none')}</div>
        ) : (
          <table className="w-full text-xs">
            <thead>
              <tr className="text-left text-2xs text-muted-foreground">
                <th className="pb-1 font-medium" />
                <th className="pb-1 font-medium">{t('renumber.category')}</th>
                <th className="pb-1 font-medium">{t('renumber.prefix')}</th>
                <th className="pb-1 text-right font-medium">#</th>
              </tr>
            </thead>
            <tbody>
              {[...cats].map(([k, n]) => (
                <tr key={k}>
                  <td className="py-0.5 pr-1"><input type="checkbox" checked={on.has(k)} data-testid={`renumber-on-${k}`}
                    onChange={e => setOn(prev => { const s = new Set(prev); if (e.target.checked) s.add(k); else s.delete(k); return s; })} /></td>
                  <td className="py-0.5 pr-2">{catLabel(k)}</td>
                  <td className="w-24 py-0.5 pr-2"><Input className="h-7 px-1.5 text-xs" value={prefixes[k] ?? ''} data-testid={`renumber-prefix-${k}`}
                    onChange={e => setPrefixes(p => ({ ...p, [k]: e.target.value }))} /></td>
                  <td className="py-0.5 text-right tabular-nums text-muted-foreground">{n}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {on.size > 0 && (
          <div className="mt-3 border-t border-border pt-2 text-xs" data-testid="renumber-changes">
            <div className="mb-1 text-muted-foreground">{changes.length > 0 ? t('renumber.changes', { count: changes.length }) : t('renumber.noChange')}</div>
            <div className="grid max-h-32 grid-cols-2 gap-x-4 gap-y-0.5 overflow-y-auto tabular-nums">
              {changes.slice(0, MAX_LISTED).map(c => (
                <div key={c.id} className="truncate"><span className="text-muted-foreground">{c.from} → </span><span className="text-foreground">{c.to}</span></div>
              ))}
              {changes.length > MAX_LISTED && <div className="text-muted-foreground">…</div>}
            </div>
          </div>
        )}
    </FormDialog>
  );
}
