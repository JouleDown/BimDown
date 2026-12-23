import { Suspense, useRef, useState } from 'react';
import { getProjectUnits, shownUnitLabel, unitsPerMetreOf } from '../utils/units.ts';
import { LengthInput } from '../components/LengthInput.tsx';
import { useTranslation } from 'react-i18next';
import { useCoreEditorState, useEditorDispatch } from '../state/EditorContext.tsx';
import type { ElevationDir, SectionDef } from './viewTypes.ts';
import { cn } from '../lib/utils';
import { usePhoneLayout } from '../hooks/usePhoneLayout.ts';
import { retryableLazy } from '../components/retryableLazy.tsx';
import View3DBoundary from '../three/View3DBoundary.tsx';

const OrthoView = retryableLazy(() => import('./OrthoView.tsx'));
const ViewDrawing = retryableLazy(() => import('./ViewDrawing.tsx'));

const DIRS: ElevationDir[] = ['north', 'south', 'east', 'west'];

const BTN = 'flex h-7 min-w-7 shrink-0 cursor-pointer items-center justify-center rounded-md border-none bg-transparent px-1.5 text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground';

/** Docked pane (right side of the canvas) showing the open elevation or section. */
export default function ViewPane({ width, onResize }: { width: number; onResize: (width: number) => void }) {
  const { t } = useTranslation();
  const { views, project, readonly } = useCoreEditorState();
  const unit = getProjectUnits({ project });
  const dispatch = useEditorDispatch();
  const resize = useRef<{ x: number; w: number } | null>(null);
  // Lines (the drawing, with notes and dimensions) or solid (the model itself)
  const [mode, setMode] = useState<'3d' | 'drawing'>('drawing');
  const open = views.open;
  const phone = usePhoneLayout();
  if (!open) return null;

  const sections = project?.sections ?? [];
  const section = open.kind === 'section' ? sections.find(s => s.id === open.id) : undefined;
  if (open.kind === 'section' && !section) return null;

  const updateSection = (next: SectionDef) => {
    dispatch({ type: 'UPDATE_SECTIONS', sections: sections.map(s => s.id === next.id ? next : s), persist: true });
  };
  const title = open.kind === 'elevation'
    ? t('views.elevationOf', { dir: t(`views.dir.${open.dir}`) })
    : t('views.sectionOf', { name: section!.name || section!.id });

  return (
    <div
      data-testid="view-pane"
      data-covers={phone || views.paneMaximized ? (mode === '3d' ? 'marks' : 'plan') : undefined}
      data-canvas-overlay={phone || views.paneMaximized ? undefined : 'right'}
      className={cn(
        'absolute top-[var(--bars-top)] z-30 flex flex-col overflow-hidden rounded-2xl border border-[var(--panel-border)] bg-[var(--bg-canvas)] shadow-[var(--shadow-panel)]',
        // Stay clear of the bottom tool bar (bottom-3, ~57 px tall) when editing; the view bar alone when read-only
        readonly ? 'bottom-[52px]' : 'bottom-[80px] compact:bottom-[var(--bars-bottom)] phone:bottom-[80px]',
        phone || views.paneMaximized ? phone ? 'left-3 right-3' : 'left-3 right-[var(--columns-right)]' : 'right-[var(--columns-right)]',
        // Over the view bar and the panel buttons; held sideways it needs the whole height
        'phone:z-[41] short:top-3',
      )}
      style={phone || views.paneMaximized ? undefined : { width }}
    >
      {!phone && !views.paneMaximized && (
        <div
          className="absolute inset-y-0 left-0 z-10 w-1.5 cursor-col-resize touch-none hover:bg-[var(--accent-dim)]"
          data-testid="view-pane-resize"
          onPointerDown={e => { resize.current = { x: e.clientX, w: width }; (e.target as Element).setPointerCapture(e.pointerId); }}
          onPointerMove={e => { if (resize.current) onResize(resize.current.w - (e.clientX - resize.current.x)); }}
          onPointerUp={() => { resize.current = null; }}
        />
      )}
      <div className="glass-panel @container shrink-0 border-b border-[var(--panel-border)] px-2 py-1">
       <div className="flex items-center gap-1 @max-[34rem]:flex-wrap">
        <span className="min-w-0 truncate @max-[34rem]:flex-1 px-1 text-sm font-semibold" data-testid="view-pane-title">{title}</span>
        {open.kind === 'elevation' && (
          <div className="ml-1 flex items-center gap-0.5 @max-[34rem]:order-2">
            {DIRS.map(d => (
              <button key={d} className={cn(BTN, open.dir === d && 'bg-[var(--accent-dim)] font-medium text-primary')}
                title={t(`views.dir.${d}`)}
                onClick={() => dispatch({ type: 'OPEN_VIEW', view: { kind: 'elevation', dir: d } })}>
                {t(`views.dirShort.${d}`)}
              </button>
            ))}
          </div>
        )}
        {section && !readonly && (
          <div className="ml-1 flex items-center gap-1 @max-[34rem]:order-2">
            <input
              key={section.id}
              className="h-7 w-16 rounded-md border border-transparent bg-transparent px-1 text-xs hover:bg-[var(--bg-input)] focus-visible:border-primary"
              defaultValue={section.name}
              title={t('views.sectionName')}
              onBlur={e => { const name = e.target.value.trim(); if (name !== section.name) updateSection({ ...section, name }); }}
              onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }}
            />
            <label className="flex items-center gap-0.5 text-2xs text-muted-foreground" title={t('views.depthTitle')}>
              {t('views.depth')}
              <LengthInput
                key={section.id} unit={unit} allowEmpty min={0} step={0.5}
                limit={{ positive: true, min: 0.001 * unitsPerMetreOf(unit), pointBelow: 100 }}
                className="h-7 w-14 rounded-md border border-transparent bg-transparent px-1 text-right text-xs tabular-nums hover:bg-[var(--bg-input)] focus-visible:border-primary"
                value={section.depth === undefined ? '' : String(section.depth)}
                placeholder="∞" testId="section-depth"
                onCommit={v => updateSection({ ...section, depth: v === '' ? undefined : Number(v) })}
              />
              <span>{shownUnitLabel(unit)}</span>
            </label>
            <button className={BTN} title={t('views.flip')}
              onClick={() => updateSection({ ...section, start: section.end, end: section.start })}>
              ⇄
            </button>
          </div>
        )}
        <div className="ml-2 flex items-center @max-[34rem]:order-2 rounded-md border border-border px-0.5 h-7 shrink-0 pointer-coarse:h-10" title={t('views.modeTitle')}>
          {(['drawing', '3d'] as const).map(m => (
            <button key={m} className={cn('h-6 cursor-pointer rounded-sm border-none px-2 text-xs pointer-coarse:h-9', mode === m ? 'bg-[var(--accent-dim)] text-primary' : 'bg-transparent text-muted-foreground')}
              data-testid={`view-mode-${m}`} onClick={() => setMode(m)}>
              {t(m === '3d' ? 'views.mode3d' : 'views.modeDrawing')}
            </button>
          ))}
        </div>
        <div className="ml-auto flex items-center gap-0.5">
          <button className={BTN} title={t('view.zoomToFit')} onClick={() => window.dispatchEvent(new Event('zoom-to-fit-view'))}>
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M2 6V2h4M14 6V2h-4M2 10v4h4M14 10v4h-4" /></svg>
          </button>
          <button className={cn(BTN, 'phone:hidden')} title={t(views.paneMaximized ? 'views.restore' : 'views.maximize')} onClick={() => dispatch({ type: 'TOGGLE_VIEW_PANE_MAX' })}>
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
              {views.paneMaximized ? <path d="M6 2v4H2M10 2v4h4M6 14v-4H2M10 14v-4h4" /> : <rect x="2.5" y="2.5" width="11" height="11" rx="1.5" />}
            </svg>
          </button>
          <button className={BTN} title={t('views.close')} data-testid="view-pane-close" onClick={() => dispatch({ type: 'OPEN_VIEW', view: null })}>
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round"><path d="M4 4l8 8M12 4l-8 8" /></svg>
          </button>
        </div>
        {/* Narrow (a phone, the pane made small): the title and the close button first, the rest on a second row */}
        <div className="hidden h-0 basis-full @max-[34rem]:order-1 @max-[34rem]:block" />
       </div>
      </div>
      <div className="relative min-h-0 flex-1">
        <Suspense fallback={null}>
          {mode === 'drawing'
            ? <ViewDrawing view={open.kind === 'elevation' ? { kind: 'elevation', id: open.dir } : { kind: 'section', id: open.id }} />
            : <View3DBoundary onUse2D={() => setMode('drawing')}><OrthoView view={open} /></View3DBoundary>}
        </Suspense>
      </div>
    </div>
  );
}
