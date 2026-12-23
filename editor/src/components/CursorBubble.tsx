import { useLayoutEffect, useRef, useState } from 'react';
import type { Point } from '../model/elements.ts';
import type { ProjectUnit } from '../types.ts';
import { textWidth } from '../annotation/geometry.ts';
import { formatLength } from '../utils/units.ts';
import { badgeFit } from './badgeFit.ts';

/**
 * The one label at the cursor while drawing: what is being typed, else the
 * length and angle, and the name of the point it snapped to. Always at the
 * same place beside `at` (SVG coordinates, y down), kept inside the canvas:
 * moved left there, and on several lines where one is wider than it (a phone).
 */
export function CursorBubble({ at, parts, scale, minWidth = 0, testId }: {
  at: Point; parts: string[]; scale: number; /** In characters, for a text that grows. */ minWidth?: number; testId: string;
}) {
  const px = 1 / (15 * scale), fs = 12 * px;
  const ref = useRef<SVGGElement>(null);
  const [fit, setFit] = useState({ left: 0, stacked: false });
  const widthOf = (text: string) => Math.max(minWidth * fs, textWidth(text, fs) + 12 * px);
  const line = parts.join('   ');
  const whole = widthOf(line);
  const lines = fit.stacked ? parts : [line];
  const w = Math.max(...lines.map(widthOf));
  const x = at.x + 14 * px, y = -at.y + 20 * px;
  useLayoutEffect(() => {
    const next = badgeFit(ref.current, x, whole, w);
    if (next && (Math.abs(next.left - fit.left) > px * 0.1 || next.stacked !== fit.stacked)) setFit(next);
  });
  return (
    <g pointerEvents="none" ref={ref} data-testid={testId}>
      <g transform={`translate(${x - fit.left},${y})`}>
        <rect width={w} height={(6 + 16 * lines.length) * px} rx={4 * px} fill="#0b1724" fillOpacity={0.88} />
        {lines.map((text, i) => (
          <text key={i} x={6 * px} y={(11 + 16 * i) * px} dominantBaseline="central" fill="#fff" fontSize={fs} fontFamily="Inter, sans-serif"
            style={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'pre' }}>{text}</text>
        ))}
      </g>
    </g>
  );
}

const degrees = (a: Point, b: Point) => {
  const d = Math.round((Math.atan2(b.y - a.y, b.x - a.x) * 1800 / Math.PI + 3600) % 3600) / 10;
  return `${d === 360 ? 0 : d}°`;
};

/** Length and angle of the line being drawn; `name`: what its end snapped to. */
export function LineBubble({ from, to, name, scale, unit }: { from: Point; to: Point; name?: string; scale: number; unit: ProjectUnit }) {
  const len = Math.hypot(to.x - from.x, to.y - from.y);
  if (len < 1e-6) return null;
  return <CursorBubble at={to} parts={[formatLength(len, unit), degrees(from, to), ...(name ? [name] : [])]} scale={scale} testId="cursor-bubble" />;
}

/** Width and height of the box being drawn. */
export function BoxBubble({ from, to, name, scale, unit }: { from: Point; to: Point; name?: string; scale: number; unit: ProjectUnit }) {
  return <CursorBubble at={to} parts={[`${formatLength(Math.abs(to.x - from.x), unit)} × ${formatLength(Math.abs(to.y - from.y), unit)}`, ...(name ? [name] : [])]} scale={scale} testId="cursor-bubble" />;
}
