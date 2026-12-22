import { Component, lazy, useEffect, useState, type ComponentProps, type ComponentType, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

const DOWNLOAD_ERROR = /dynamically imported module|importing a module script failed|unable to preload css|loading (css )?chunk/i;

/** The browser could not fetch a code chunk (offline, or it is gone after a deploy). */
export const isDownloadError = (e: unknown) => DOWNLOAD_ERROR.test(e instanceof Error ? e.message : String(e));

/**
 * React.lazy for a part of the editor that downloads on first use. When the
 * download fails, that part alone says a connection is needed, and tries again
 * on request or when the browser is back online; the rest of the editor stays.
 * `dismiss` picks the prop that closes the part, for a Close button.
 */
export function retryableLazy<C extends ComponentType<any>>( // eslint-disable-line @typescript-eslint/no-explicit-any
  load: () => Promise<{ default: C }>,
  dismiss?: (props: ComponentProps<C>) => (() => void) | undefined,
) {
  // React.lazy remembers a failure for good: after one, the next mount gets a new one
  let current = lazy(load);
  return function RetryableLazy(props: ComponentProps<C>) {
    const [attempt, setAttempt] = useState(0);
    const Part = current as ComponentType<ComponentProps<C>>;
    return (
      <DownloadBoundary key={attempt} onClose={dismiss?.(props)} onFailed={() => { current = lazy(load); }} onRetry={() => setAttempt(n => n + 1)}>
        <Part {...props} />
      </DownloadBoundary>
    );
  };
}

interface BoundaryProps { children: ReactNode; onFailed: () => void; onRetry: () => void; onClose?: () => void }

class DownloadBoundary extends Component<BoundaryProps, { error: Error | null }> {
  state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error) {
    if (isDownloadError(error)) this.props.onFailed();
  }

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    if (!isDownloadError(error)) throw error;
    return <DownloadFailed onRetry={this.props.onRetry} onClose={this.props.onClose} />;
  }
}

function DownloadFailed({ onRetry, onClose }: { onRetry: () => void; onClose?: () => void }) {
  const { t } = useTranslation();
  useEffect(() => {
    window.addEventListener('online', onRetry);
    return () => window.removeEventListener('online', onRetry);
  });
  return (
    <div className="absolute inset-0 z-20 flex items-center justify-center p-6" role="alert" data-testid="download-failed">
      <div className="glass-panel max-w-sm rounded-xl border border-border p-4 text-center shadow-[var(--shadow-panel)]">
        <p className="mb-1 text-sm font-semibold">{t('download.failed')}</p>
        <p className="mb-3 text-xs text-muted-foreground">{t('download.failedHint')}</p>
        <div className="flex justify-center gap-2">
          {onClose && (
            <button type="button" onClick={onClose} className="cursor-pointer rounded-md border border-border bg-transparent px-3 py-1 text-xs hover:bg-accent pointer-coarse:min-h-11">
              {t('panel.close')}
            </button>
          )}
          <button type="button" onClick={onRetry} data-testid="download-retry" className="cursor-pointer rounded-md border-none bg-[var(--color-accent)] px-3 py-1 text-xs font-medium text-white hover:opacity-90 pointer-coarse:min-h-11">
            {t('download.retry')}
          </button>
        </div>
      </div>
    </div>
  );
}
