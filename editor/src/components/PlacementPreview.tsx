/**
 * What the next click creates, drawn by the elements' own plan renderers (a
 * door with its leaf and swing, a stair with its treads, a device at its size
 * and turn), plus the distances beside it and a line of text at the cursor.
 */
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import type { CanonicalElement } from '../model/elements.ts';
import type { DrawingState } from '../state/editorTypes.ts';
import type { ProjectUnit } from '../types.ts';
import type { Draw2DContext, GeometryContext } from '../elements/archetypes.ts';
import { getElementModule } from '../elements/registry.ts';
import { useGeometryContext } from '../adapters/svg/context.tsx';
import { metre } from '../annotation/geometry.ts';
import { formatLength } from '../utils/units.ts';
import { OverlayDim } from './AnnotationOverlay.tsx';
import { CursorBubble } from './CursorBubble.tsx';


/** The canvas's geometry context with `extra` elements in it, without rebuilding its indexes. */
function withElements(base: GeometryContext, extra: readonly CanonicalElement[]): GeometryContext {
  const byId = new Map(extra.map(el => [el.id, el]));
  const memo = new Map<string, unknown>();
  return {
    ...base,
    elementById: id => byId.get(id) ?? base.elementById(id),
    hostedOf: id => {
      const own = extra.filter(el => (el.attrs.host_id || el.hostId) === id);
      return byId.has(id) ? own : [...base.hostedOf(id), ...own];
    },
    memo<T>(key: string, factory: () => T): T {
      if (!memo.has(key)) memo.set(key, factory());
      return memo.get(key) as T;
    },
  };
}

export default function PlacementPreview({ drawingState, scale, unit }: { drawingState: DrawingState; scale: number; unit: ProjectUnit }) {
  const { t } = useTranslation();
  const base = useGeometryContext();
  const { preview, dims, note, cursor, typed } = drawingState;
  const body = useMemo(() => {
    if (!base || !preview?.length) return null;
    const ctx = withElements(base, preview);
    return preview
      .map(el => ({ el, mod: getElementModule(el.tableName) }))
      .sort((a, b) => (a.mod?.renderZIndex ?? 0) - (b.mod?.renderZIndex ?? 0))
      .map(({ el, mod }) => {
        const facts = mod?.geometry(el, ctx);
        if (!mod || facts === null || facts === undefined) return null;
        const draw: Draw2DContext = {
          elementId: el.id, selected: true, hovered: false, scale: 1, levelElevation: ctx.levelElevation,
          hostSelected: false, hostHovered: false, mepToolActive: false, showNumbers: false, gridBubblesBothEnds: false,
        };
        return <g key={el.id}>{mod.draw2D(facts, draw)}</g>;
      });
  }, [base, preview]);
  // Clear of a door's swing
  const side = preview?.[0]?.tableName === 'door' && preview[0].attrs.swing_side !== 'right' ? -1 : 1;
  if (!body && !dims && !note) return null;
  return (
    <g className="placement-preview" pointerEvents="none" data-testid="placement-preview">
      <g transform="scale(1,-1)">
        <g opacity={0.8}>{body}</g>
        {dims?.map((d, i) => {
          const l = Math.hypot(d.b.x - d.a.x, d.b.y - d.a.y);
          return l > 1e-3 * metre() && <OverlayDim key={i} p1={d.a} p2={d.b} offset={side * 1.6 / scale} label={formatLength(l, unit)} px={1 / (15 * scale)} />;
        })}
      </g>
      {note && cursor && <CursorBubble at={cursor} parts={t(note.key, note.values).split(' · ')} separator=" · " warn={note.warn} scale={scale} row={typed ? 1 : 0} testId="placement-note" />}
    </g>
  );
}
