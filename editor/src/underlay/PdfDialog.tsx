import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useCoreEditorState } from '../state/EditorContext.tsx';
import { Button } from '../components/ui/button';
import { Field, FormDialog } from '../components/ui/dialog';
import { Input } from '../components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger } from '../components/ui/select';
import { topFirst } from '../model/levelOrder.ts';
import { levelLabel } from '../model/displayNames.ts';
import { displayUnitOf } from '../utils/displayUnit.ts';
import { getProjectUnits, readNumber } from '../utils/units.ts';
import { cn } from '../lib/utils';
import { useUnderlaySnapshot, useUnderlayStore } from './UnderlayContext.tsx';
import { withoutOne } from './pdfScale.ts';
import type { PendingPdf } from './store.ts';

const COMMON = [50, 100, 200, 500];
/** 1/4", 1/8", 1/16" to the foot, 1" = 20' */
const COMMON_FEET = [48, 96, 192, 240];

/** Asks at what scale a PDF was drawn, and which of its pages go to which levels. */
export function PdfDialog() {
  const { pdf } = useUnderlaySnapshot();
  return pdf ? <PdfForm key={pdf.name} pdf={pdf} /> : null;
}

function PdfForm({ pdf }: { pdf: PendingPdf }) {
  const { t } = useTranslation();
  const store = useUnderlayStore()!;
  const { underlays } = useUnderlaySnapshot();
  const state = useCoreEditorState();
  const levels = [...state.project?.levels ?? []].sort((a, b) => a.elevation - b.elevation);
  const { of, pages } = pdf;
  /** Where a page of this file already is: it stays there, and can go on other levels too (typical floors). */
  const levelsOf = (page: number) => levels.filter(l => of && underlays.some(u => u.file === of.file && u.page === page && u.levelId === l.id));
  const [chosen, setChosen] = useState<Record<number, string>>(() => (of ? {} : { [pages[0].page]: state.currentLevel }));
  const [typed, setTyped] = useState<string | null>(null);
  const [thumbs, setThumbs] = useState<Record<number, string>>({});

  useEffect(() => {
    if (pages.length < 2) return;
    const stop = new AbortController();
    import('./pdf.ts')
      .then(m => m.renderThumbs(pdf.data, (n, url) => setThumbs(was => ({ ...was, [n]: url })), stop.signal))
      .catch(() => { /* the list works without pictures */ });
    return () => stop.abort();
  }, [pdf, pages]);

  const list = pages.filter(p => chosen[p.page]).map(p => ({ page: p.page, levelId: chosen[p.page] }));
  const ratios = new Set(pages.filter(p => chosen[p.page] && p.ratio).map(p => p.ratio!));
  const read = ratios.size === 1 ? [...ratios][0] : null;
  const ratio = typed === null ? read : readNumber(withoutOne(typed));
  const valid = ratio !== null && ratio > 0;
  const unit = displayUnitOf(getProjectUnits(state));
  const common = unit === 'ft' || unit === 'in' ? COMMON_FEET : COMMON;

  const cancel = () => store.choosePdf(null);
  const go = (measure: boolean) => {
    if (list.length === 0 || (!of && !measure && !valid)) return;
    store.choosePdf({ ratio: measure || of ? null : ratio, pages: list, measure });
  };

  return (
    <FormDialog
      title={<span title={pdf.name}>{pdf.name}</span>}
      hint={pages.length > 1 ? t(of ? 'underlay.pdf.addHint' : 'underlay.pdf.pagesHint') : undefined}
      okLabel={t(of ? 'underlay.pdf.add' : 'underlay.pdf.import')} okTestId="underlay-pdf-import" okDisabled={list.length === 0 || (!of && !valid)}
      actions={!of && (
        <Button type="button" variant="outline" disabled={list.length === 0} onClick={() => go(true)} data-testid="underlay-pdf-measure">{t('underlay.pdf.measure')}</Button>
      )}
      // The store takes the dialog away
      onSubmit={() => { go(false); return false; }} onClose={cancel} testId="underlay-pdf-dialog" className="w-[420px]" bodyClassName="flex flex-col gap-3"
    >
      {pages.length > 1 && (
        <div className="-mx-1 min-h-0 flex-1 overflow-y-auto px-1">
          {pages.map(p => {
            const on = levelsOf(p.page);
            const none = t(on.length > 0 ? 'underlay.pdf.noMore' : 'underlay.pdf.notUsed');
            const picked = levels.find(l => l.id === chosen[p.page]);
            return <div key={p.page} className="flex items-center gap-3 border-b border-border py-1.5 last:border-none">
              <span className="flex h-14 w-20 shrink-0 items-center justify-center overflow-hidden rounded-md border border-border bg-white">
                {thumbs[p.page] && <img src={thumbs[p.page]} alt="" className="max-h-full max-w-full" />}
              </span>
              <span className="min-w-0 flex-1">
                {t('underlay.page')} {p.page}
                {p.ratio && <span className="block text-2xs text-muted-foreground">1:{p.ratio}</span>}
                {on.length > 0 && <span className="block text-2xs text-muted-foreground">{t('underlay.pdf.onLevels', { levels: on.map(l => levelLabel(t, l)).join(', ') })}</span>}
              </span>
              <Select value={chosen[p.page] ?? ''} disabled={on.length === levels.length} onValueChange={level => setChosen(was => ({ ...was, [p.page]: level ?? '' }))}>
                <SelectTrigger className="w-36 min-w-0" aria-label={`${t('underlay.page')} ${p.page}`} data-testid={`underlay-pdf-level-${p.page}`}>
                  <span className={cn('truncate', !picked && 'text-muted-foreground')}>{picked ? levelLabel(t, picked) : none}</span>
                </SelectTrigger>
                <SelectContent align="end">
                  <SelectItem value="">{none}</SelectItem>
                  {topFirst(levels).filter(l => !on.includes(l)).map(l => <SelectItem key={l.id} value={l.id}>{levelLabel(t, l)}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>;
          })}
        </div>
      )}

      {!of && (
        <Field group label={<label htmlFor="underlay-pdf-ratio">{t('underlay.pdf.scale')}</label>} className="shrink-0">
          <div className="flex flex-wrap items-center gap-1.5">
            <span>1 :</span>
            <Input id="underlay-pdf-ratio" className="w-20" inputMode="decimal" autoComplete="off"
              value={typed ?? (read ? String(read) : '')} onChange={e => setTyped(e.target.value)} data-testid="underlay-pdf-ratio" />
            {common.map(n => (
              <button key={n} type="button" aria-pressed={ratio === n} onClick={() => setTyped(String(n))}
                className={cn('h-7 cursor-pointer rounded-md border px-2 text-xs', ratio === n
                  ? 'border-primary bg-[var(--accent-dim)] text-primary' : 'border-border bg-transparent text-muted-foreground hover:bg-accent')}>
                1:{n}
              </button>
            ))}
          </div>
          <div className="mt-2 text-2xs text-muted-foreground" data-testid="underlay-pdf-note">
            {t(typed === null && read ? 'underlay.pdf.read' : 'underlay.pdf.ask')}
          </div>
        </Field>
      )}
    </FormDialog>
  );
}
