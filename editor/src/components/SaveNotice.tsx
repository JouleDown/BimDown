import { useEffect, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { useDataSource } from '../utils/DataSourceContext.tsx';
import { saveQueue } from '../utils/saveQueue.ts';

/** Says when edits can't be saved (nothing while saving works), and keeps the page from closing on them. */
export default function SaveNotice() {
  const { t } = useTranslation();
  const queue = saveQueue(useDataSource());
  const status = useSyncExternalStore(queue.subscribe, queue.status);

  useEffect(() => {
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      queue.flushEdits();
      if (queue.waiting) e.preventDefault();
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    window.addEventListener('online', queue.retry);
    return () => {
      window.removeEventListener('beforeunload', onBeforeUnload);
      window.removeEventListener('online', queue.retry);
    };
  }, [queue]);

  if (status === 'ok') return null;
  return (
    <div role="alert" data-testid="save-notice"
      className="absolute left-1/2 top-[108px] z-40 compact:top-[calc(var(--bars-top)+52px)] flex w-max max-w-[calc(100%-24px)] -translate-x-1/2 items-center gap-3 rounded-lg border border-destructive/40 bg-card px-3 py-2 text-[12px] text-destructive shadow-lg">
      <span>{t(status === 'stopped' ? 'save.stopped' : 'save.retrying')}</span>
      <button type="button" onClick={queue.retry} className="shrink-0 cursor-pointer font-semibold underline pointer-coarse:py-2">{t('save.retry')}</button>
    </div>
  );
}
