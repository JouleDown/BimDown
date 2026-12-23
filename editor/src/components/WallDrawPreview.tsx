/**
 * Plan preview for the wall placement tool (tools/wallDrawTool.ts): the walls
 * the next click creates (true thickness, after location line / offset), the
 * clicked path, the chain start to close on, a length + angle readout and the
 * typed-dimension badge.
 */
import { BoxBubble, CursorBubble, LineBubble } from './CursorBubble.tsx';
import { useTranslation } from 'react-i18next';
import { readsAsBuilt } from '../tools/typedInput.ts';
import type { DrawingState, TypedInput } from '../state/editorTypes.ts';
import type { Point } from '../model/elements.ts';
import type { ProjectUnit } from '../types.ts';
import { tessellateArc, pointOnArc } from '../geometry/arc.ts';
import { metre } from '../annotation/geometry.ts';
import { typedReading } from '../utils/lengthText.ts';
import { wallDrawOptions } from '../tools/wallDrawTool.ts';

const C = '#4fc3f7';

function footprint(span: NonNullable<DrawingState['ghost']>[number], t: number): Point[] {
  const hw = Math.max(t, 0.02 * metre()) / 2;
  if (span.arc) {
    const pts = tessellateArc(span.start, span.end, span.arc, 0.15 * metre());
    const left: Point[] = [], right: Point[] = [];
    pts.forEach((p, i) => {
      const { tangent } = pointOnArc(span.start, span.end, span.arc!, i / (pts.length - 1));
      left.push({ x: p.x - tangent.y * hw, y: p.y + tangent.x * hw });
      right.push({ x: p.x + tangent.y * hw, y: p.y - tangent.x * hw });
    });
    return [...left, ...right.reverse()];
  }
  const dx = span.end.x - span.start.x, dy = span.end.y - span.start.y;
  const len = Math.hypot(dx, dy);
  if (len < 1e-9) return [];
  const nx = -dy / len * hw, ny = dx / len * hw;
  return [
    { x: span.start.x + nx, y: span.start.y + ny }, { x: span.end.x + nx, y: span.end.y + ny },
    { x: span.end.x - nx, y: span.end.y - ny }, { x: span.start.x - nx, y: span.start.y - ny },
  ];
}

/** Typed length / angle readout next to the cursor (also used by Move / Copy). */
export function TypedBadge({ at, typed, scale, labels, unit, lengths, built }: {
  at: Point; typed: TypedInput; scale: number; /** The second is empty where the tool takes one value. */
  labels: [string, string]; unit: ProjectUnit;
  /** Both values are lengths (else the second is an angle). */
  lengths?: boolean;
  /** The size of what is drawn (readTypedLength). */
  built?: boolean;
}) {
  if (typed.relative) { labels = ['ΔX', 'ΔY']; lengths = true; }
  const caret = (f: TypedInput['field']) => (typed.field === f ? '▏' : '');
  const asBuilt = readsAsBuilt(typed, unit, built);
  // The unit the number is read in; typed after it, it shows already
  const after = (raw: string) => typedReading(raw, unit, asBuilt);
  const parts = [`${labels[0]} ${typed.length}${caret('length')}${after(typed.length)}`,
    ...(labels[1] ? [`${labels[1]} ${typed.angle}${caret('angle')}${lengths ? after(typed.angle) : '°'}`] : [])];
  return <CursorBubble at={at} parts={parts} minWidth={6} scale={scale} testId="typed-badge" />;
}

export default function WallDrawPreview({ drawingState, drawingAttrs, thickness, scale, projectUnit, snapName }: {
  drawingState: DrawingState;
  drawingAttrs: Record<string, string>;
  thickness: number;
  scale: number;
  projectUnit: ProjectUnit;
  /** What the cursor snapped to. */
  snapName?: string;
}) {
  const { t } = useTranslation();
  const { points, cursor, ghost, chain, arcEnd, typed } = drawingState;
  const mode = wallDrawOptions(drawingAttrs).mode;
  const anchor = points[0];
  const sw = 0.08 / scale;
  const closeTarget = chain && chain.path.length >= 3 ? chain.path[0] : null;

  return (
    <g className="drawing-overlay" pointerEvents="none">
      <g transform="scale(1,-1)">
        {ghost?.map((g, i) => {
          const fp = footprint(g, thickness);
          return fp.length > 2 ? (
            <polygon key={i} points={fp.map(p => `${p.x},${p.y}`).join(' ')}
              fill={C} fillOpacity={0.3} stroke={C} strokeWidth={sw} />
          ) : null;
        })}
        {anchor && arcEnd && (
          <line x1={anchor.x} y1={anchor.y} x2={arcEnd.x} y2={arcEnd.y}
            stroke={C} strokeWidth={sw} strokeDasharray={`${0.4 / scale},${0.25 / scale}`} opacity={0.6} />
        )}
        {anchor && cursor && mode !== 'rect' && !arcEnd && (
          <line x1={anchor.x} y1={anchor.y} x2={cursor.x} y2={cursor.y}
            stroke={C} strokeWidth={sw} strokeDasharray={`${0.6 / scale},${0.3 / scale}`} />
        )}
        {closeTarget && (
          <circle cx={closeTarget.x} cy={closeTarget.y} r={0.6 / scale} fill="none" stroke={C} strokeWidth={sw} />
        )}
        {anchor && <circle cx={anchor.x} cy={anchor.y} r={0.4 / scale} fill={C} />}
        {cursor && <circle cx={cursor.x} cy={cursor.y} r={0.28 / scale} fill={C} opacity={0.6} />}
      </g>
      {anchor && cursor && !typed && (mode === 'rect'
        ? <BoxBubble from={anchor} to={cursor} name={snapName} scale={scale} unit={projectUnit} />
        : <LineBubble from={anchor} to={arcEnd ?? cursor} name={snapName} scale={scale} unit={projectUnit} />)}
      {typed && cursor && (
        <TypedBadge at={cursor} typed={typed} scale={scale} unit={projectUnit} built lengths={mode === 'rect'}
          labels={mode === 'rect'
            ? [t('drawing.typedLength', 'L'), t('drawing.typedWidth', 'W')]
            : [t('drawing.typedLength', 'L'), t('drawing.typedAngle', '∠')]} />
      )}
    </g>
  );
}
