import React, { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useCoreEditorState, useEditorDispatch } from '../state/EditorContext.tsx';
import type { SectionDef } from './viewTypes.ts';
import type { ToolContext } from '../tools/types.ts';
import type { Point } from '../model/elements.ts';
import { typedFrom } from '../tools/typedPoint.ts';
import { computePixelSize } from '../utils/snap.ts';
import { DATUM_AXIS_DEG, drawSnap, snapFrom } from '../tools/drawSnap.ts';
import { LineBubble } from '../components/CursorBubble.tsx';
import { useTouchInput } from '../hooks/useTouchInput.ts';
import { metre } from '../annotation/geometry.ts';
import { getProjectUnits } from '../utils/units.ts';
import { nextSectionName } from './sectionsIO.ts';
import { sectionFrame } from './viewGeometry.ts';

const COLOR = 'var(--plan-section)';
const ACTIVE = 'var(--primary)';
/** Screen pixels: the bubble, how far it stands off the end of the line, how near the line a press takes it. */
const HEAD_R = 9, HEAD_GAP = 6, REACH = 6, TOUCH_REACH = 18;
/** How far the pointer goes before a press is a drag, px. */
const DRAG_PX = 3;

type Part = 'line' | 'start' | 'end' | 'flip';
type Mark = Pick<SectionDef, 'start' | 'end' | 'name'>;

/** The section line at a point of the screen, and whether that is one of its heads. */
export function sectionAt(x: number, y: number): { id: string; head: boolean } | null {
  const node = document.elementFromPoint(x, y)?.closest('[data-section-part]');
  const id = node?.closest('[data-section-mark]')?.getAttribute('data-section-mark');
  return id ? { id, head: node!.getAttribute('data-section-part') !== 'line' } : null;
}

/** One section mark: dash-dot cut line, a head at each end (bubble with the name, arrow in the view direction). */
function SectionMark({ id = '', section, scale, active, selected, preview, touch, still, part }: {
  id?: string;
  section: Mark;
  scale: number;
  /** Its view is open. */
  active?: boolean;
  selected?: boolean;
  preview?: boolean;
  touch?: boolean;
  /** Only looked at: the heads open the view, the line is no handle. */
  still?: boolean;
  /** Handlers of a part that can be pressed. */
  part?: (p: Part) => React.SVGProps<SVGGElement>;
}) {
  const { t } = useTranslation();
  const [hover, setHover] = useState(false);
  const f = sectionFrame(section.start, section.end);
  if (!f) return null;
  const px = 1 / (15 * scale);
  const color = active || selected ? ACTIVE : COLOR;
  const at = (p: Point, right: number, dir: number) => ({ x: p.x + (f.right.x * right + f.dir.x * dir) * px, y: p.y + (f.right.y * right + f.dir.y * dir) * px });
  const d = (...pts: Point[]) => pts.map(p => `${p.x},${p.y}`).join(' ');
  const ends = [
    { key: 'start' as const, p: section.start, head: at(section.start, -(HEAD_R + HEAD_GAP), 0), out: at(section.start, -(2 * HEAD_R + HEAD_GAP + 9), 0) },
    { key: 'end' as const, p: section.end, head: at(section.end, HEAD_R + HEAD_GAP, 0), out: at(section.end, 2 * HEAD_R + HEAD_GAP + 9, 0) },
  ];
  const mid = { x: (section.start.x + section.end.x) / 2, y: (section.start.y + section.end.y) / 2 };
  const flip = at(mid, 0, 22), reach = touch ? TOUCH_REACH : REACH;
  // A name too long for the bubble stands outside it
  const named = [...section.name].length > 2;
  const wide = f.length / px > 60;
  return (
    <g opacity={preview ? 0.6 : 1} data-section-mark={id} data-selected={selected || undefined} pointerEvents={part ? undefined : 'none'}
      onPointerEnter={() => setHover(!!part)} onPointerLeave={() => setHover(false)}>
      <line x1={section.start.x} y1={section.start.y} x2={section.end.x} y2={section.end.y} pointerEvents="none"
        stroke={color} strokeWidth={(selected || hover ? 2.4 : 1.5) * px} strokeDasharray={[9, 2.5, 1.5, 2.5].map(v => v * px).join(',')} />
      {part && !still && (
        <g {...part('line')}>
          <line x1={section.start.x} y1={section.start.y} x2={section.end.x} y2={section.end.y} stroke="transparent" strokeWidth={2 * reach * px} />
        </g>
      )}
      {ends.map(({ key, p, head, out }) => (
        <g key={key} {...part?.(key)}>
          <line x1={p.x} y1={p.y} x2={head.x} y2={head.y} stroke={color} strokeWidth={1.5 * px} />
          <polygon points={d(at(head, 0, HEAD_R + 8), at(head, HEAD_R * 0.85, HEAD_R * 0.5), at(head, -HEAD_R * 0.85, HEAD_R * 0.5))} fill={color} />
          <circle cx={head.x} cy={head.y} r={HEAD_R * px} fill="var(--plan-paper)" stroke={color} strokeWidth={(selected || hover ? 2 : 1.2) * px} />
          <text x={named ? out.x : head.x} y={-(named ? out.y : head.y)} transform="scale(1,-1)" fontSize={11 * px} fontWeight={600} fontFamily="Inter, sans-serif"
            textAnchor={!named || Math.abs(f.right.x) < 0.5 ? 'middle' : (f.right.x > 0) === (key === 'end') ? 'start' : 'end'} dominantBaseline="central" fill={color}
            stroke={named ? 'var(--plan-halo)' : undefined} strokeWidth={3 * px} strokeLinejoin="round" paintOrder="stroke" style={{ userSelect: 'none' }}>
            {section.name || '?'}
          </text>
          {selected && <circle cx={p.x} cy={p.y} r={4.5 * px} fill={color} stroke="var(--plan-paper)" strokeWidth={1.5 * px} />}
          {part && touch && <circle cx={head.x} cy={head.y} r={TOUCH_REACH * px} fill="transparent" />}
        </g>
      ))}
      {selected && part && wide && (
        <g {...part('flip')} data-testid="section-flip">
          <title>{t('views.flip')}</title>
          <circle cx={flip.x} cy={flip.y} r={(touch ? 18 : 10) * px} fill="var(--plan-paper)" fillOpacity={0.95} stroke={color} strokeWidth={px} />
          <path fill="none" stroke={color} strokeWidth={1.6 * px} strokeLinecap="round" strokeLinejoin="round"
            d={[1, -1].map(s => `M${d(at(flip, 0, 0))} L${d(at(flip, 0, 6 * s))} M${d(at(flip, -2.8, 3 * s))} L${d(at(flip, 0, 6 * s))} L${d(at(flip, 2.8, 3 * s))}`).join(' ')} />
        </g>
      )}
    </g>
  );
}

interface Drag { id: string; part: Part; x: number; y: number; from: Point; was: SectionDef; moved: boolean }

/**
 * Saved section lines in the plan, plus the one being drawn. With the select
 * tool a click on a line selects it and one on a head opens the view; the line
 * is dragged as a whole, a head takes its end along. One undo step each.
 */
export default function SectionMarks2D({ scale, ctx }: { scale: number; ctx: ToolContext }) {
  const state = useCoreEditorState();
  const { project, views, activeTool, drawingState, readonly } = state;
  const dispatch = useEditorDispatch();
  const touch = useTouchInput();
  const drag = useRef<Drag | null>(null);
  /** The dragged section as it would be. */
  const [draft, setDraft] = useState<SectionDef | null>(null);
  const sections = project?.sections ?? [];

  const stop = () => { drag.current = null; setDraft(null); ctx.setSnap(null); };
  const stopRef = useRef(stop);
  stopRef.current = stop;
  useEffect(() => {
    if (!draft) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' && !((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z')) return;
      e.stopPropagation(); e.preventDefault();
      stopRef.current();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [draft]);

  const drawing = activeTool === 'draw_section' && drawingState?.points.length === 1 && drawingState.cursor;
  if (sections.length === 0 && !drawing) return null;
  const openId = views.open?.kind === 'section' ? views.open.id : null;

  const save = (next: SectionDef) => dispatch({ type: 'UPDATE_SECTIONS', sections: sections.map(s => (s.id === next.id ? next : s)), persist: true });

  const dragged = (e: React.PointerEvent, g: Drag): SectionDef | null => {
    if (g.part === 'line') {
      const p = ctx.screenToSvg(e.clientX, e.clientY);
      if (!p) return null;
      // By round distances and past walls and columns: a cut is wanted beside their middle, not on it
      const to = snapFrom({ x: g.was.start.x + p.x - g.from.x, y: g.was.start.y + p.y - g.from.y }, computePixelSize(ctx.screenToSvg, e.clientX, e.clientY), null,
        { ...ctx.getState(), grids: [] }, { anchor: g.was.start, move: true, free: true }, e.shiftKey);
      const dx = to.point.x - g.was.start.x, dy = to.point.y - g.was.start.y;
      return { ...g.was, start: to.point, end: { x: g.was.end.x + dx, y: g.was.end.y + dy } };
    }
    const side = g.part === 'start' ? 'start' : 'end', fixed = g.was[side === 'start' ? 'end' : 'start'];
    const p = ctx.screenToSvg(e.clientX, e.clientY);
    // The end follows by as much as the pointer went: the head stands off it
    const to = p && drawSnap(ctx, e, { anchor: fixed, axisWithin: DATUM_AXIS_DEG }, { x: g.was[side].x + p.x - g.from.x, y: g.was[side].y + p.y - g.from.y });
    if (!to || Math.hypot(to.point.x - fixed.x, to.point.y - fixed.y) < 0.1 * metre()) return null;
    // (the bubble at the head has the numbers)
    ctx.setSnap({ ...to, nearestGridX: undefined, nearestGridY: undefined, guides: to.guides.map(x => ({ ...x, label: undefined })) });
    return { ...g.was, [side]: to.point };
  };

  const partOf = (s: SectionDef, selected: boolean) => (part: Part): React.SVGProps<SVGGElement> => ({
    'data-section-part': part,
    style: { cursor: readonly || part === 'flip' ? 'pointer' : part === 'line' ? 'move' : 'grab' },
    onPointerDown: e => {
      // A finger on one that isn't selected pans; its tap comes through the canvas (sectionAt)
      if (e.button !== 0 || (e.pointerType === 'touch' && !selected)) return;
      e.stopPropagation();
      const from = ctx.screenToSvg(e.clientX, e.clientY);
      if (!from) return;
      e.currentTarget.setPointerCapture(e.pointerId);
      drag.current = { id: s.id, part, x: e.clientX, y: e.clientY, from, was: s, moved: false };
    },
    onPointerMove: e => {
      const g = drag.current;
      if (!g) { if (e.buttons === 0) { e.stopPropagation(); dispatch({ type: 'SET_HOVER', id: null }); } return; }
      e.stopPropagation();
      if (readonly || part === 'flip' || (!g.moved && Math.hypot(e.clientX - g.x, e.clientY - g.y) <= DRAG_PX)) return;
      if (!g.moved && !selected) dispatch({ type: 'SELECT_SECTION', id: s.id });
      g.moved = true;
      const next = dragged(e, g);
      if (next) setDraft(next);
    },
    onPointerUp: e => {
      const g = drag.current;
      if (!g) return;
      e.stopPropagation();
      if (g.moved) { if (draft) save(draft); } else if (part === 'flip') save({ ...s, start: s.end, end: s.start });
      else {
        if (!readonly) dispatch({ type: 'SELECT_SECTION', id: s.id });
        if (part !== 'line') dispatch({ type: 'OPEN_VIEW', view: { kind: 'section', id: s.id } });
      }
      stop();
    },
    onPointerCancel: stop,
  } as React.SVGProps<SVGGElement>);

  const unit = getProjectUnits(state);
  const g = drag.current;
  return (
    <g className="section-marks">
      <g transform="scale(1,-1)">
        {sections.map(s => {
          const selected = views.section === s.id && !readonly;
          return (
            <SectionMark key={s.id} id={s.id} section={draft?.id === s.id ? draft : s} scale={scale} active={s.id === openId} selected={selected} touch={touch} still={readonly}
              part={activeTool === 'select' || g?.id === s.id ? partOf(s, selected) : undefined} />
          );
        })}
        {drawing && (
          <SectionMark section={{ start: drawingState!.points[0], end: typedFrom(drawingState!.points[0], drawing, drawingState!.typed, unit, true), name: nextSectionName(sections) }} scale={scale} preview />
        )}
      </g>
      {draft && g && g.part !== 'line' && (g.part === 'start'
        ? <LineBubble from={draft.end} to={draft.start} scale={scale} unit={unit} />
        : <LineBubble from={draft.start} to={draft.end} scale={scale} unit={unit} />)}
    </g>
  );
}
