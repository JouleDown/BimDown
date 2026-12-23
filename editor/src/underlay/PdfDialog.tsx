import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { createPortal } from 'react-dom';
import { useCoreEditorState } from '../state/EditorContext.tsx';
import { Input } from '../components/ui/input';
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

  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 px-3 pb-[var(--keyboard,0px)]" onClick={cancel}>
      <form
        className="flex max-h-[90%] w-96 max-w-full flex-col gap-3 overflow-hidden rounded-lg border border-border bg-card p-4 text-[12px] text-foreground shadow-xl"
        onClick={e => e.stopPropagation()}
        onKeyDown={e => { e.stopPropagation(); if (e.key === 'Escape') cancel(); }}
        onSubmit={e => { e.preventDefault(); go(false); }}
        data-testid="underlay-pdf-dialog"
      >
        <div className="truncate font-semibold" title={pdf.name}>{pdf.name}</div>

        {pages.length > 1 && (
          <>
            <div className="text-[11px] text-muted-foreground">{t(of ? 'underlay.pdf.addHint' : 'underlay.pdf.pagesHint')}</div>
            <div className="-mx-1 min-h-0 flex-1 overflow-y-auto px-1">
              {pages.map(p => {
                const on = levelsOf(p.page);
                return <label key={p.page} className="flex items-center gap-2.5 border-b border-border/50 py-1.5 last:border-none">
                  <span className="flex h-14 w-20 shrink-0 items-center justify-center overflow-hidden rounded border border-border bg-white">
                    {thumbs[p.page] && <img src={thumbs[p.page]} alt="" className="max-h-full max-w-full" />}
                  </span>
                  <span className="min-w-0 flex-1">
                    {t('underlay.page')} {p.page}
                    {p.ratio && <span className="block text-[11px] text-muted-foreground">1:{p.ratio}</span>}
                    {on.length > 0 && <span className="block text-[11px] text-muted-foreground">{t('underlay.pdf.onLevels', { levels: on.map(l => levelLabel(t, l)).join(', ') })}</span>}
                  </span>
                  <select
                    className="h-7 w-36 min-w-0 cursor-pointer rounded-lg border border-input bg-card px-1.5 text-[12px] text-foreground disabled:cursor-default disabled:opacity-50"
                    value={chosen[p.page] ?? ''}
                    disabled={on.length === levels.length}
                    onChange={e => { const level = e.target.value; setChosen(was => ({ ...was, [p.page]: level })); }}
                    data-testid={`underlay-pdf-level-${p.page}`}
                  >
                    <option value="">{t(on.length > 0 ? 'underlay.pdf.noMore' : 'underlay.pdf.notUsed')}</option>
                    {levels.filter(l => !on.includes(l)).map(l => <option key={l.id} value={l.id}>{levelLabel(t, l)}</option>)}
                  </select>
                </label>;
              })}
            </div>
          </>
        )}

        {!of && (
          <div>
            <label htmlFor="underlay-pdf-ratio" className="mb-1 block font-medium">{t('underlay.pdf.scale')}</label>
            <div className="flex flex-wrap items-center gap-1.5">
              <span>1 :</span>
              <Input
                id="underlay-pdf-ratio" className="h-7 w-20 text-[12px]" inputMode="decimal" autoComplete="off" autoFocus={pages.length === 1}
                value={typed ?? (read ? String(read) : '')}
                onChange={e => setTyped(e.target.value)}
                data-testid="underlay-pdf-ratio"
              />
              {common.map(n => (
                <button
                  key={n} type="button" onClick={() => setTyped(String(n))}
                  className={cn('h-7 cursor-pointer rounded-lg border px-2 text-[11px]', ratio === n
                    ? 'border-[var(--color-accent)] bg-[var(--accent-dim)] text-[var(--color-accent)]' : 'border-border bg-transparent text-muted-foreground hover:bg-accent')}
                >
                  1:{n}
                </button>
              ))}
            </div>
            <div className="mt-1.5 text-[11px] text-muted-foreground" data-testid="underlay-pdf-note">
              {t(typed === null && read ? 'underlay.pdf.read' : 'underlay.pdf.ask')}
            </div>
          </div>
        )}

        <div className="flex flex-wrap justify-end gap-2">
          <button type="button" className="cursor-pointer rounded border border-border bg-transparent px-3 py-1.5 text-[11px] font-medium text-muted-foreground hover:bg-accent hover:text-foreground" onClick={cancel}>
            {t('dialog.cancel')}
          </button>
          {!of && (
            <button type="button" disabled={list.length === 0} onClick={() => go(true)} data-testid="underlay-pdf-measure"
              className="cursor-pointer rounded border border-border bg-transparent px-3 py-1.5 text-[11px] font-medium text-foreground hover:bg-accent disabled:cursor-default disabled:opacity-40">
              {t('underlay.pdf.measure')}
            </button>
          )}
          <button type="submit" disabled={list.length === 0 || (!of && !valid)} data-testid="underlay-pdf-import"
            className="cursor-pointer rounded border-none bg-[var(--color-accent)] px-3 py-1.5 text-[11px] font-medium text-white hover:opacity-90 disabled:cursor-default disabled:opacity-40">
            {t(of ? 'underlay.pdf.add' : 'underlay.pdf.import')}
          </button>
        </div>
      </form>
    </div>,
    document.body,
  );
}
