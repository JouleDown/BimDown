import { placeName } from '../model/displayNames.ts';
import { useTranslation } from 'react-i18next';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { CanonicalElement, LineElement, Point } from '../model/elements.ts';
import type { ProcessedLayer } from '../state/editorTypes.ts';
import { useCoreEditorState, useSelectionState } from '../state/EditorContext.tsx';
import { useGeometryContext } from '../adapters/svg/context.tsx';
import { getElementModule } from '../elements/registry.ts';
import type { SpaceFacts } from '../elements/space.tsx';
import type { TagFacts } from '../elements/tag.tsx';
import { isTagPinned } from '../annotation/model.ts';
import { isHostedOpening, metre, showArea, thicknessOf } from '../annotation/geometry.ts';
import { labelsPlaced, shownAt } from '../annotation/shownAt.ts';
import { useDisplayUnit } from '../utils/displayUnit.ts';
import { getProjectUnits } from '../utils/units.ts';
import { inside } from '../export/drawing/roomLabels.ts';
import { LEAD_PX, LINE_PX, NAME_PX, PAD_PX, labelSize, type ScreenLabel } from '../export/drawing/screenLabels.ts';

interface PlanLabelsProps {
  layers: ProcessedLayer[];
  activeFilter: string | null;
  activeDiscipline: string | null;
  /** Screen pixels per model unit, now. */
  pxPerUnit: () => number;
  subscribeTransform: (cb: () => void) => () => void;
}

interface Label extends ScreenLabel {
  table: string;
  /** Tags dragged off their element: a line back to it. */
  leader?: Point;
}

/** Placed again each time the zoom has changed by this much; in between the labels keep their spot. */
const STEP = 2 ** 0.25;
const stepOf = (pxPerUnit: number) => Math.round(Math.log(pxPerUnit) / Math.log(STEP));

/**
 * Room names and tags over the plan: one size on screen at every zoom, clear
 * of walls and of each other (export/drawing/screenLabels.ts), and only where
 * there is room for them. A selected one always shows.
 */
export default function PlanLabels({ layers, activeFilter, activeDiscipline, pxPerUnit, subscribeTransform }: PlanLabelsProps) {
  const ctx = useGeometryContext();
  const core = useCoreEditorState();
  const { selectedRawIds } = useSelectionState();
  const projectUnit = getProjectUnits(core);
  const unit = useDisplayUnit(projectUnit);
  const lang = useTranslation().i18n.language;
  const { planScale } = core.views;
  const dragging = !!core.preview;

  const labels = useMemo(() => {
    const out: Label[] = [];
    if (!ctx) return out;
    const factsOf = (el: CanonicalElement) => { try { return getElementModule(el.tableName)?.geometry(el, ctx) ?? null; } catch { return null; } };
    for (const layer of layers) {
      if (layer.tableName !== 'space' && layer.tableName !== 'tag') continue;
      for (const el of layer.elements) {
        if (el.tableName === 'space') {
          const f = factsOf(el) as SpaceFacts | null;
          const lines = f && [placeName(f.name), f.number, f.area ? showArea(f.area) : ''].filter(Boolean);
          if (f && !f.tagged && (f.name || f.number)) out.push({ id: el.id, table: 'space', at: f.anchor, lines: lines!, room: f.vertices ?? [] });
          continue;
        }
        const f = factsOf(el) as TagFacts | null;
        if (!f) continue;
        const host = ctx.elementById(el.attrs.host_id ?? '');
        // Pinned on the very spot it has by itself (the AI does): not a place somebody chose
        const pinned = isTagPinned(el) && Math.hypot(f.position.x - f.anchor.x, f.position.y - f.anchor.y) > 0.05 * metre();
        const label: Label = { id: el.id, table: 'tag', at: f.position, lines: f.lines, ...(f.leader ? { leader: f.anchor } : {}) };
        if (f.room) {
          label.room = (host && factsOf(host) as SpaceFacts | null)?.vertices ?? [];
          if (pinned && inside(label.room, label.at)) label.kept = true;
          else label.fixed = pinned;
        } else if (isTagPinned(el)) label.fixed = true;
        else if (host && isHostedOpening(host) && host.geometry === 'line') {
          const { start, end } = host as LineElement;
          const l = Math.hypot(end.x - start.x, end.y - start.y) || 1, half = thicknessOf(host, id => ctx.elementById(id)) / 2;
          label.opening = {
            centre: { x: (start.x + end.x) / 2, y: (start.y + end.y) / 2 },
            along: { x: (end.x - start.x) / 2, y: (end.y - start.y) / 2 },
            across: { x: (-(end.y - start.y) / l) * half, y: ((end.x - start.x) / l) * half },
          };
        }
        out.push(label);
      }
    }
    // A room without walls round it has no edges to keep inside of
    for (const l of out) if (l.room?.length === 0) l.fixed = true;
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- unit, lang: areas, sizes and built-in names are written in them
  }, [layers, ctx, unit, lang]);

  // The size on screen: one variable on the group, so a zoom step draws nothing again
  const group = useRef<SVGGElement>(null);
  const [step, setStep] = useState(() => stepOf(pxPerUnit()));
  useLayoutEffect(() => {
    const apply = () => {
      const k = pxPerUnit();
      group.current?.style.setProperty('--k', String(1 / k));
      setStep(stepOf(k));
    };
    apply();
    return subscribeTransform(apply);
  }, [pxPerUnit, subscribeTransform]);

  // Placed after the plan is drawn, and not while something is dragged: the labels go along until it is let go
  const [placed, setPlaced] = useState<Map<string, { lines: string[]; dx: number; dy: number; crowded: boolean }>>(new Map());
  const linework = useRef<{ key: unknown[]; items: import('../export/drawing/types.ts').DrawItem[] } | null>(null);
  useEffect(() => {
    if (dragging || !ctx || labels.length === 0) return;
    let live = true;
    void Promise.all([import('../export/drawing/plan.ts'), import('../export/drawing/screenLabels.ts')]).then(([{ planLinework }, { placeScreenLabels }]) => {
      if (!live) return;
      const key = [ctx, layers, planScale];
      if (!linework.current || key.some((k, i) => k !== linework.current!.key[i])) {
        linework.current = { key, items: planLinework(ctx, layers.flatMap(l => l.elements), projectUnit, planScale) };
      }
      const spots = placeScreenLabels(labels, linework.current.items, 1 / STEP ** step);
      const next = new Map(labels.map(l => {
        const s = spots.get(l.id)!;
        return [l.id, { lines: s.lines, dx: s.at.x - l.at.x, dy: s.at.y - l.at.y, crowded: s.crowded }];
      }));
      shownAt.clear();
      for (const l of labels) {
        const p = next.get(l.id)!;
        shownAt.set(l.id, { of: l.at, by: { x: p.dx, y: p.dy }, height: p.lines.length * LEAD_PX });
      }
      labelsPlaced();
      setPlaced(next);
    });
    return () => { live = false; };
  }, [labels, step, dragging, ctx, layers, planScale, projectUnit]);
  useEffect(() => () => shownAt.clear(), []);

  const faded = activeDiscipline !== 'architecture';
  return (
    <g ref={group} data-testid="plan-labels" style={{ fontFamily: 'Inter, sans-serif' }} textAnchor="middle" dominantBaseline="central">
      {labels.map(l => {
        const p = placed.get(l.id), selected = selectedRawIds.has(l.id);
        if (!p || (p.crowded && !selected)) return null;
        const x = l.at.x + p.dx, y = -(l.at.y + p.dy);
        const { w, h } = labelSize(p.lines, !!l.room);
        const ink = selected ? 'var(--plan-selected)' : l.room ? 'var(--plan-room)' : 'var(--plan-note)';
        const context = l.table === 'space' && faded;
        return (
          <g key={l.id} data-id={l.id} data-label={l.table} opacity={activeFilter && l.table !== activeFilter ? 0.12 : context ? 0.35 : undefined}
            pointerEvents={context ? 'none' : undefined}>
            {l.leader && <line x1={l.leader.x} y1={-l.leader.y} x2={x} y2={y} stroke={ink} strokeWidth={1} vectorEffect="non-scaling-stroke" />}
            <g transform={`translate(${x},${y})`}>
              <g style={{ transform: 'scale(var(--k))' }}>
                {!l.room && <rect x={-w / 2 - PAD_PX} y={-h / 2 - 1} width={w + 2 * PAD_PX} height={h + 2} rx={3} fill="var(--plan-paper)" stroke={ink} data-id={l.id} />}
                {p.lines.map((line, i) => {
                  // The name takes a second line when it needs one
                  const name = !!l.room && (i === 0 || (i === 1 && l.lines[0] === `${p.lines[0]} ${line}`));
                  return (
                    <text key={i} y={(i - (p.lines.length - 1) / 2) * LEAD_PX} fontSize={name ? NAME_PX : LINE_PX} fontWeight={name ? 600 : 400} fill={ink}
                      stroke={l.room ? 'var(--plan-halo)' : undefined} strokeWidth={l.room ? 3 : undefined} strokeLinejoin="round" paintOrder="stroke" data-id={l.id}>
                      {line}
                    </text>
                  );
                })}
              </g>
            </g>
          </g>
        );
      })}
    </g>
  );
}
