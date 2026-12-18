import { Component, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

/**
 * Catches a failing 3D view (most often "Error creating WebGL context": no
 * GPU, WebGL disabled, too many contexts) so it replaces only the 3D pane, not
 * the whole editor. The error still reaches window 'error' listeners
 * (telemetry) through window.reportError.
 */
export default class View3DBoundary extends Component<{ children: ReactNode; onUse2D?: () => void }, { error: Error | null }> {
  state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error) {
    try { globalThis.reportError?.(error); } catch { /* ignore */ }
  }

  render() {
    if (!this.state.error) return this.props.children;
    return <View3DFailed error={this.state.error} onUse2D={this.props.onUse2D} />;
  }
}

function View3DFailed({ error, onUse2D }: { error: Error; onUse2D?: () => void }) {
  const { t } = useTranslation();
  const webgl = /webgl|getShaderPrecisionFormat|shaderSource/i.test(error.message);
  return (
    <div className="flex h-full w-full items-center justify-center p-6" data-testid="view3d-failed">
      <div className="max-w-sm text-center">
        <p className="mb-1 text-sm font-semibold">{t(webgl ? 'view.noWebgl' : 'view.failed3d')}</p>
        <p className="mb-3 text-xs text-muted-foreground">{webgl ? t('view.noWebglHint') : error.message}</p>
        {onUse2D && (
          <button type="button" onClick={onUse2D} className="cursor-pointer rounded-md border border-border bg-transparent px-3 py-1 text-xs hover:bg-accent">
            {t('view.use2d')}
          </button>
        )}
      </div>
    </div>
  );
}
