/**
 * What the next click creates, drawn by the elements' own plan renderers (a
 * door with its leaf and swing, a stair with its treads, a device at its size
 * and turn), plus the distances beside it and a line of text at the cursor.
 */
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { CanonicalElement, Point } from '../model/elements.ts';
import type { DrawingState } from '../state/editorTypes.ts';
import type { ProjectUnit } from '../types.ts';
import type { Draw2DContext, GeometryContext } from '../elements/archetypes.ts';
import { getElementModule } from '../elements/registry.ts';
import { useGeometryContext } from '../adapters/svg/context.tsx';
import { textWidth, metre } from '../annotation/geometry.ts';
import { formatLength } from '../utils/units.ts';
import { badgeFit } from './badgeFit.ts';

const C = '#4fc3f7';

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

function Dimension({ a, b, side, scale, unit }: { a: Point; b: Point; side: 1 | -1; scale: number; unit: ProjectUnit }) {
  const l = Math.hypot(b.x - a.x, b.y - a.y);
  if (l < 1e-3 * metre()) return null;
  const u = { x: (b.x - a.x) / l, y: (b.y - a.y) / l };
  const n = { x: -u.y * side, y: u.x * side };
  const off = 1.6 / scale, tick = 0.3 / scale, fs = 0.8 / scale;
  const at = (p: Point, d: number) => ({ x: p.x + n.x * d, y: p.y + n.y * d });
  const A = at(a, off), B = at(b, off), M = at({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, off + 0.7 / scale);
  const line = (p: Point, q: Point, k: string, o = 1) => <line key={k} x1={p.x} y1={p.y} x2={q.x} y2={q.y} stroke={C} strokeWidth={0.05 / scale} opacity={o} />;
  return (
    <g>
      {line(A, B, 'l')}
      {line(at(a, off - tick), at(a, off + tick), 'a')}
      {line(at(b, off - tick), at(b, off + tick), 'b')}
      <text x={M.x} y={-M.y} transform="scale(1,-1)" fill={C} fontSize={fs} fontFamily="monospace" textAnchor="middle" dominantBaseline="central">{formatLength(l, unit)}</text>
    </g>
  );
}

/** A line of text below-right of the cursor (same place and look as a typed value). */
function Note({ at, text, warn, scale, row }: { at: Point; text: string; warn?: boolean; scale: number; row: number }) {
  const fs = 0.85 / scale;
  const x = at.x + 0.8 / scale, y = -at.y + (2.2 + row * 1.6) / scale;
  // As wide as the font makes it, and kept inside the canvas like a typed value
  const ref = useRef<SVGGElement>(null);
  const [fit, setFit] = useState({ em: 0, left: 0, stacked: false });
  const lines = fit.stacked ? text.split(' · ') : [text];
  const em = fit.em || Math.max(...lines.map(l => textWidth(l, 1)));
  const w = (em + 0.8) * fs;
  useLayoutEffect(() => {
    const widths = [...ref.current?.querySelectorAll('text') ?? []].map(el => el.getComputedTextLength() / fs);
    const em = Math.max(0, ...widths);
    const next = badgeFit(ref.current, x, (fit.stacked ? widths.reduce((a, b) => a + b, 0) + 1 : em) * fs + 0.8 * fs, (em + 0.8) * fs);
    if (next && (Math.abs(em - fit.em) > 0.01 || Math.abs(next.left - fit.left) > fs * 0.01 || next.stacked !== fit.stacked)) setFit({ em, ...next });
  });
  const left = x - fit.left;
  return (
    <g data-testid="placement-note" ref={ref}>
      <rect x={left} y={y - fs * 1.1} width={w} height={fs * (1.5 + 1.3 * (lines.length - 1))} rx={fs * 0.3}
        fill={warn ? '#7a3e00' : '#0b1724'} fillOpacity={0.88} />
      {lines.map((l, i) => <text key={i} x={left + fs * 0.4} y={y + i * fs * 1.3} fill="#fff" fontSize={fs} fontFamily="Inter, system-ui, sans-serif">{l}</text>)}
    </g>
  );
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
        {dims?.map((d, i) => <Dimension key={i} a={d.a} b={d.b} side={side} scale={scale} unit={unit} />)}
      </g>
      {note && cursor && <Note at={cursor} text={t(note.key, note.values)} warn={note.warn} scale={scale} row={typed ? 1 : 0} />}
    </g>
  );
}
