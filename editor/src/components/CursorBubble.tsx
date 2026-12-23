import { useLayoutEffect, useRef, useState } from 'react';
import type { Point } from '../model/elements.ts';
import type { ProjectUnit } from '../types.ts';
import { formatLength } from '../utils/units.ts';
import { bubbleTextWidth } from '../utils/bubbleText.ts';
import { freeSpot, freeWidth, roomOf, useRoomChange } from '../utils/freeSpot.ts';

/**
 * The one label at the cursor while drawing: what is being typed, else the
 * length and angle, and the name of the point it snapped to. Below right of
 * `at` (plan coordinates); where a panel, a bar or the edge is in the
 * way, on another side of it, and on several lines where one is wider than the
 * room there is (a phone).
 */
export function CursorBubble({ at, parts, scale, minWidth = 0, separator = '   ', row = 0, warn, testId }: {
  at: Point; parts: string[]; scale: number; /** In characters, for a text that grows. */ minWidth?: number;
  separator?: string; /** 1: under another bubble at the same place. */ row?: number; warn?: boolean; testId: string;
}) {
  const px = 1 / (15 * scale);
  const ref = useRef<SVGGElement>(null);
  /** From `at` to its top left corner, on screen. */
  const [fit, setFit] = useState({ x: 14, y: 20 + 26 * row, stacked: false });
  const sizeOf = (lines: string[]) => ({ w: Math.max(12 * minWidth, ...lines.map(bubbleTextWidth)) + 12, h: 6 + 16 * lines.length });
  const line = [parts.join(separator)];
  const lines = fit.stacked ? parts : line;
  const { w, h } = sizeOf(lines);
  const place = () => {
    const m = ref.current?.getScreenCTM(), canvas = ref.current?.closest('.canvas');
    if (!m || !canvas) return;
    const room = roomOf(canvas), stacked = parts.length > 1 && sizeOf(line).w > freeWidth(room);
    const { w, h } = sizeOf(stacked ? parts : line);
    const x = m.a * at.x + m.e, y = m.f - m.d * at.y, below = y + 20 + 26 * row, above = y - 20 - 26 * row - h;
    const spot = freeSpot(room, w, h, [below, above].flatMap(y => [x + 14, x - 14 - w].map(x => ({ x, y }))));
    const next = { x: spot.x - x, y: spot.y - y, stacked };
    if (Math.abs(next.x - fit.x) > 0.5 || Math.abs(next.y - fit.y) > 0.5 || stacked !== fit.stacked) setFit(next);
  };
  useLayoutEffect(place);
  useRoomChange(place);
  return (
    <g pointerEvents="none" ref={ref} data-testid={testId}>
      <g transform={`translate(${at.x + fit.x * px},${-at.y + fit.y * px}) scale(${px})`}>
        <rect width={w} height={h} rx={4} fill={warn ? '#7a3e00' : '#0b1724'} fillOpacity={0.88} />
        {lines.map((text, i) => (
          <text key={i} x={6} y={11 + 16 * i} dominantBaseline="central" fill="#fff" fontSize={12} fontFamily="Inter, sans-serif"
            style={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'pre' }}>{text}</text>
        ))}
      </g>
    </g>
  );
}

/** The same bubble with its middle at `at` (SVG coordinates, y down): the length of what is selected. */
export function LengthBubble({ at, text, scale }: { at: Point; text: string; scale: number }) {
  const px = 1 / (15 * scale), { w, h } = lengthBubbleSize(text);
  return (
    <g pointerEvents="none" data-testid="length-bubble" transform={`translate(${at.x},${at.y}) scale(${px})`}>
      <rect x={-w / 2} y={-h / 2} width={w} height={h} rx={4} fill="#0b1724" fillOpacity={0.88} />
      <text textAnchor="middle" dominantBaseline="central" fill="#fff" fontSize={12} fontFamily="Inter, sans-serif" style={{ fontVariantNumeric: 'tabular-nums' }}>{text}</text>
    </g>
  );
}
/** On screen, px. */
export const lengthBubbleSize = (text: string) => ({ w: bubbleTextWidth(text) + 12, h: 20 });

const degrees = (a: Point, b: Point) => {
  const d = Math.round((Math.atan2(b.y - a.y, b.x - a.x) * 1800 / Math.PI + 3600) % 3600) / 10;
  return `${d === 360 ? 0 : d}°`;
};

/** What the bubble of a line being drawn says. */
export const lineParts = (from: Point, to: Point, unit: ProjectUnit) => [formatLength(Math.hypot(to.x - from.x, to.y - from.y), unit), degrees(from, to)];

/** Length and angle of the line being drawn; `extra`: what else to know of it (a ramp's slope); `name`: what its end snapped to. */
export function LineBubble({ from, to, extra, name, scale, unit }: { from: Point; to: Point; extra?: string; name?: string; scale: number; unit: ProjectUnit }) {
  if (Math.hypot(to.x - from.x, to.y - from.y) < 1e-6) return null;
  return <CursorBubble at={to} parts={[...lineParts(from, to, unit), ...(extra ? [extra] : []), ...(name ? [name] : [])]} scale={scale} testId="cursor-bubble" />;
}

/** Width and height of the box being drawn. */
export function BoxBubble({ from, to, name, scale, unit }: { from: Point; to: Point; name?: string; scale: number; unit: ProjectUnit }) {
  return <CursorBubble at={to} parts={[`${formatLength(Math.abs(to.x - from.x), unit)} × ${formatLength(Math.abs(to.y - from.y), unit)}`, ...(name ? [name] : [])]} scale={scale} testId="cursor-bubble" />;
}
