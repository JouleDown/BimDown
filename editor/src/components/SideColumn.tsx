import { useRef, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { COLUMN_WIDTH, type ColumnId } from '../utils/sideColumns.ts';

/** One column on the right, with the edge that widens it (no width: a sheet over a phone's canvas). */
export default function SideColumn({ id, width, onResize, className, children }: {
  id: ColumnId; width: number | undefined; onResize: (id: ColumnId, width: number | null) => void; className?: string; children: ReactNode;
}) {
  return (
    <div className={`pointer-events-auto flex min-h-0 shrink-0 flex-col ${className ?? ''}`} style={{ width }}>
      {width !== undefined && <ColumnEdge id={id} width={width} onResize={onResize} />}
      {children}
    </div>
  );
}

/** The left edge of a column: drag it, or use the arrow keys; a double click gives the first width back. */
export function ColumnEdge({ id, width, onResize }: { id: ColumnId; width: number; onResize: (id: ColumnId, width: number | null) => void }) {
  const { t } = useTranslation();
  const from = useRef<{ x: number; w: number } | null>(null);
  return (
    <div
      role="separator" aria-orientation="vertical" tabIndex={0} data-testid={`resize-${id}`}
      aria-label={t('panel.resize')} title={t('panel.resize')}
      aria-valuenow={width} aria-valuemin={COLUMN_WIDTH[id].min} aria-valuemax={COLUMN_WIDTH[id].max}
      className="group absolute inset-y-0 -left-2 z-10 flex w-2 cursor-col-resize touch-none justify-center outline-none"
      onPointerDown={e => { e.preventDefault(); from.current = { x: e.clientX, w: width }; e.currentTarget.setPointerCapture(e.pointerId); }}
      onPointerMove={e => { if (from.current) onResize(id, from.current.w + from.current.x - e.clientX); }}
      onPointerUp={() => { from.current = null; }}
      onPointerCancel={() => { from.current = null; }}
      onDoubleClick={() => onResize(id, null)}
      onKeyDown={e => {
        if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
        e.preventDefault(); e.stopPropagation();
        onResize(id, width + (e.key === 'ArrowLeft' ? 16 : -16));
      }}
    >
      <span className="my-4 w-0.5 rounded-full transition-colors group-hover:bg-[var(--color-accent)] group-focus-visible:bg-[var(--color-accent)] group-active:bg-[var(--color-accent)]" />
    </div>
  );
}
