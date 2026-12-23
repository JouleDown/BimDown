import { useTranslation } from 'react-i18next';
import { setTempHide, tempHideCss, useTempHide, type TempHide } from '../state/tempHide.ts';

/** "1 element hidden for now", "Only 3 elements shown". */
export function useTempHideText(th: TempHide | null): string {
  const { t } = useTranslation();
  if (!th) return '';
  const what = th.layers.length > 0 ? 'layers' : 'elements';
  return t(`tempHide.${th.mode}.${what}`, { count: th.layers.length || th.ids.length });
}

/** Temporary hide / isolate in effect: its CSS, a cyan frame, and what is hidden with the way back. */
export default function TempHideFrame() {
  const { t } = useTranslation();
  const th = useTempHide();
  const text = useTempHideText(th);
  if (!th) return null;
  return (
    <>
      <style>{tempHideCss(th)}</style>
      <div data-testid="temp-hide-frame" className="pointer-events-none absolute inset-1 z-10 rounded-md border-2 border-cyan-500/80" />
      <button type="button" data-testid="temp-hide-reset" onPointerDown={e => e.stopPropagation()} onClick={() => setTempHide(null)}
        className="absolute bottom-[84px] left-1/2 z-20 -translate-x-1/2 cursor-pointer whitespace-nowrap rounded-xl border-none bg-primary px-3 py-1.5 text-2xs font-medium text-primary-foreground shadow-[var(--shadow-panel)] hover:bg-cyan-800 compact:bottom-[calc(var(--bars-bottom)+8px)] pointer-coarse:min-h-10">
        {text} · {t('tempHide.reset')}
      </button>
    </>
  );
}
