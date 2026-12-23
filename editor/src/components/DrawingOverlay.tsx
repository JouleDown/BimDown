import { useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { getRouteSnapshot, isRouteTool, subscribeRoute, typedSegment, typedSegmentEnd } from '../mep/routeTool.ts';
import type { DrawingState, Tool } from '../state/editorTypes.ts';
import type { CanonicalElement, Point } from '../model/elements.ts';
import type { ProjectUnit } from '../types.ts';
import { resolveLineStrokeWidth } from '../utils/geometry.ts';
import { layoutPlan } from '../geometry/stair.ts';
import { sketchToLayout } from '../geometry/stairSketch.ts';
import { gatherConnectorSnapPoints, isMepLineTable } from '../utils/connectorSnap.ts';
import { formatLength } from '../utils/units.ts';
import { isWallDrawTable } from '../tools/wallDrawTool.ts';
import WallDrawPreview, { TypedBadge } from './WallDrawPreview.tsx';
import { offsetFrom } from '../tools/typedInput.ts';
import { typedFrom } from '../tools/typedPoint.ts';
import PlacementPreview from './PlacementPreview.tsx';
import { pointSizeAttrsForTable } from '../model/tableRegistry.ts';
import { getElementModule } from '../elements/registry.ts';
import { mepDrawingPreview } from '../mep/MepDrawingPreview.tsx';
import { rampSpan, slopeText, tooSteep } from '../geometry/rampSlope.ts';
import { lengthOr, metre } from '../annotation/geometry.ts';

/** The segment length being typed for a duct or pipe run (kept by the route tool). */
function RouteTyped({ at, scale, unit }: { at: Point; scale: number; unit: ProjectUnit }) {
  const { t } = useTranslation();
  const { typed } = useSyncExternalStore(subscribeRoute, getRouteSnapshot, getRouteSnapshot);
  if (!typed) return null;
  const value = typedSegment(typed);
  return <g transform="scale(1,-1)"><TypedBadge at={at} typed={value} scale={scale} unit={unit} built labels={[t('drawing.typedLength'), value.field === 'angle' ? t('drawing.typedAngle') : '']} /></g>;
}

/** Length label positioned at the midpoint of a line, offset perpendicular to it */
function LengthLabel({ from, to, scale, projectUnit, note = '', color = '#4fc3f7' }: { from: Point; to: Point; scale: number; projectUnit: ProjectUnit; note?: string; color?: string }) {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const len = Math.sqrt(dx * dx + dy * dy);
  if (len < 1e-6) return null;

  const mx = (from.x + to.x) / 2;
  const my = (from.y + to.y) / 2;
  // Offset perpendicular to line
  const nx = -dy / len;
  const ny = dx / len;
  const offset = 0.8 / scale;
  const lx = mx + nx * offset;
  const ly = my + ny * offset;
  const fontSize = 1.0 / scale;

  return (
    <text
      x={lx} y={-ly}
      fill={color}
      fontSize={fontSize}
      fontFamily="monospace"
      textAnchor="middle"
      transform="scale(1,-1)"
      opacity={0.9}
    >
      {formatLength(len, projectUnit)}{note}
    </text>
  );
}

/** The region a room would take; an open one along its walls, with its gaps in red. */
function RegionPreview({ region, scale }: { region: NonNullable<DrawingState['region']>; scale: number }) {
  const open = region.gaps.length > 0;
  return (
    <g className="drawing-overlay" transform="scale(1,-1)" pointerEvents="none" data-testid="room-region">
      <polygon points={region.polygon.map(p => `${p.x},${p.y}`).join(' ')}
        fill={open ? 'var(--destructive)' : '#4fc3f7'} fillOpacity={open ? 0.05 : 0.18}
        stroke={open ? 'none' : '#4fc3f7'} strokeWidth={0.12 / scale} />
      {region.gaps.map(([a, b], i) => (
        <g key={i} data-testid="room-gap">
          <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke="var(--destructive)" strokeWidth={0.3 / scale} strokeLinecap="round" />
          {/* A gap too small to see still shows */}
          <circle cx={(a.x + b.x) / 2} cy={(a.y + b.y) / 2} r={0.9 / scale} fill="none" stroke="var(--destructive)" strokeWidth={0.12 / scale} />
        </g>
      ))}
    </g>
  );
}

/** Stair by sketch in progress (tools/stairSketchTool.ts). */
function StairSketchPreview({ drawingState, drawingAttrs, scale }: { drawingState: DrawingState; drawingAttrs: Record<string, string>; scale: number }) {
  const sk = drawingState.stairSketch ?? { boundary: [], risers: [] };
  const pts = drawingState.points;
  const cursor = drawingState.cursor;
  const riserMode = drawingAttrs.__sketch_mode === 'riser';
  const boundaryOpen = !riserMode ? [...pts, ...(cursor ? [cursor] : [])] : [];
  const boundary = sk.boundary.length >= 3 ? sk.boundary : [];
  const layout = sketchToLayout({ boundary: boundary.length ? boundary : pts.length >= 3 && !riserMode ? pts : [], risers: sk.risers }, 0, 3);
  const plan = 'error' in layout ? null : layoutPlan(layout, 1.2 * metre());
  const sw = 0.08 / scale;
  const poly = (p: { x: number; y: number }[]) => p.map(v => `${v.x},${v.y}`).join(' ');
  return (
    <g className="drawing-overlay" transform="scale(1,-1)" data-testid="stair-sketch-preview">
      {plan?.runs.map((r, i) => <polygon key={`r${i}`} points={poly(r.outline)} fill="rgba(79,195,247,0.15)" stroke="none" />)}
      {plan?.landings.map((l, i) => <polygon key={`l${i}`} points={poly(l.vertices)} fill="rgba(123,104,238,0.15)" stroke="none" />)}
      {boundary.length > 0 && <polygon points={poly(boundary)} fill="none" stroke="#22c55e" strokeWidth={sw * 1.4} />}
      {boundaryOpen.length > 1 && <polyline points={poly(boundaryOpen)} fill="none" stroke="#22c55e" strokeWidth={sw * 1.4} strokeDasharray={`${sw * 4},${sw * 2}`} />}
      {sk.risers.map(([a, b], i) => <line key={`s${i}`} x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke="#111827" strokeWidth={sw} />)}
      {riserMode && pts.length === 1 && cursor && <line x1={pts[0].x} y1={pts[0].y} x2={cursor.x} y2={cursor.y} stroke="#111827" strokeWidth={sw} strokeDasharray={`${sw * 4},${sw * 2}`} />}
      {[...pts].map((p, i) => <circle key={`p${i}`} cx={p.x} cy={p.y} r={sw * 2.5} fill={riserMode ? '#111827' : '#22c55e'} />)}
    </g>
  );
}

interface DrawingOverlayProps {
  drawingState: DrawingState;
  activeTool: Tool;
  scale: number;
  drawingAttrs: Record<string, string>;
  tableName: string | null;
  /** Document elements — used to surface connector dots as snap targets. */
  elements?: ReadonlyMap<string, CanonicalElement> | null;
  /** Project unit so length previews honor ft / in / mm. */
  projectUnit: ProjectUnit;
  /** draw_region: members the box would create (columns / beams). */
  regionPreview?: { points: Point[]; lines: [Point, Point][] } | null;
}

/** Subtle preview ring for an available connector port. Rendered when the
 *  MEP line tool is active so the user can see snap targets ahead of time. */
function ConnectorHints({
  elements, scale,
}: { elements: ReadonlyMap<string, CanonicalElement> | null | undefined; scale: number }) {
  const ports = gatherConnectorSnapPoints(elements);
  if (ports.length === 0) return null;
  const r = 0.07 * metre();
  const tickLen = 0.13 * metre();
  const sw = 0.025 / Math.max(scale, 0.01 / metre());
  return (
    <g opacity={0.5}>
      {ports.map((p, i) => (
        <g key={i}>
          <circle
            cx={p.pos.x} cy={p.pos.y} r={r}
            fill="none" stroke="#4fc3f7" strokeWidth={sw}
          />
          <line
            x1={p.pos.x} y1={p.pos.y}
            x2={p.pos.x + p.dir.x * tickLen}
            y2={p.pos.y + p.dir.y * tickLen}
            stroke="#4fc3f7" strokeWidth={sw}
          />
        </g>
      ))}
    </g>
  );
}

/** Tools whose next point can be typed from the last one (walls resolve it themselves). */
const TYPES_POINTS = new Set<Tool>(['draw_line', 'draw_polygon', 'draw_grid', 'draw_section', 'draw_slope_arrow', 'relocate']);

export default function DrawingOverlay({ drawingState, activeTool, scale, drawingAttrs, tableName, elements, projectUnit, regionPreview }: DrawingOverlayProps) {
  const { t } = useTranslation();
  const { points } = drawingState;
  const { typed: routeTyped } = useSyncExternalStore(subscribeRoute, getRouteSnapshot, getRouteSnapshot);
  const last = points[points.length - 1];
  const routed = routeTyped && last && tableName && isRouteTool({ drawingTarget: { tableName, discipline: '' }, drawingAttrs })
    ? typedSegmentEnd(last, drawingState.cursor, routeTyped, projectUnit ?? 'm') : null;
  // With a value typed, the preview ends where it says
  const cursor = routed ?? (drawingState.cursor && TYPES_POINTS.has(activeTool)
    ? typedFrom(last, drawingState.cursor, drawingState.typed, projectUnit ?? 'm', activeTool !== 'relocate') : drawingState.cursor);
  const showConnectorHints = activeTool === 'draw_line' && isMepLineTable(tableName);

  // When drawing an MEP line, render connector hint dots as a background
  // layer underneath whatever per-mode preview the rest of this function
  // builds. The hints layer stays on screen even when no start point has
  // been clicked yet, so the user can see ports before placing the first
  // point.
  const connectorHintsLayer = showConnectorHints ? (
    <g className="drawing-overlay drawing-overlay-connector-hints" transform="scale(1,-1)">
      <ConnectorHints elements={elements} scale={scale} />
    </g>
  ) : null;

  const wrap = (body: React.ReactNode): React.ReactNode => {
    if (!connectorHintsLayer) return body;
    return <>{connectorHintsLayer}{body}</>;
  };

  if (activeTool === 'draw_line' && isWallDrawTable(tableName)) {
    const thickness = (tableName ? resolveLineStrokeWidth(tableName, drawingAttrs) : null) ?? (tableName === 'curtain_wall' ? 0.05 * metre() : 0.1 * metre());
    return <WallDrawPreview drawingState={drawingState} drawingAttrs={drawingAttrs} thickness={thickness} scale={scale} projectUnit={projectUnit} />;
  }

  if (activeTool === 'draw_line') {
    // Stair by sketch: boundary (green), risers (black), the stair they make (blue)
    if (tableName === 'stair' && (drawingState.stairSketch !== undefined || drawingAttrs.__sketch_mode)) {
      return wrap(<StairSketchPreview drawingState={drawingState} drawingAttrs={drawingAttrs} scale={scale} />);
    }
    // Stair: the runs, landings and railings as they will be built, over the clicked walking line
    if (tableName === 'stair') {
      const c = drawingState.cursor;
      return wrap(
        <>
          <PlacementPreview drawingState={{ ...drawingState, cursor: c }} scale={scale} unit={projectUnit ?? 'm'} />
          <g className="drawing-overlay" transform="scale(1,-1)">
            {points.map((p, i) => {
              const next = points[i + 1] ?? c;
              return next && <line key={i} x1={p.x} y1={p.y} x2={next.x} y2={next.y} stroke="#4fc3f7" strokeWidth={0.06 / scale} strokeDasharray={`${0.5 / scale},${0.3 / scale}`} />;
            })}
            {points.map((p, i) => <circle key={`p${i}`} cx={p.x} cy={p.y} r={0.35 / scale} fill="#4fc3f7" />)}
            {c && <circle cx={c.x} cy={c.y} r={0.25 / scale} fill="#4fc3f7" opacity="0.6" />}
            {drawingState.typed && c && <g transform="scale(1,-1)"><TypedBadge at={c} typed={drawingState.typed} scale={scale} unit={projectUnit ?? 'm'} built labels={['L', '∠']} /></g>}
          </g>
        </>
      );
    }

    // Vertical-pipe single-click mode: render a single cursor circle marker
    // (cross-section of the vertical pipe) instead of the 2-point preview.
    if (drawingAttrs.__vertical_mode === 'true' && cursor) {
      const thickness = tableName ? (resolveLineStrokeWidth(tableName, drawingAttrs) ?? 0) : 0;
      const r = thickness > 0 ? thickness / 2 : Math.max(0.4 / scale, 0.05 * metre());
      return wrap(
        <g className="drawing-overlay" transform="scale(1,-1)">
          <circle
            cx={cursor.x} cy={cursor.y} r={r}
            fill="#4fc3f7" fillOpacity="0.25"
            stroke="#4fc3f7" strokeWidth={0.08 / scale}
          />
          <circle cx={cursor.x} cy={cursor.y} r={0.18 / scale} fill="#4fc3f7" />
          <line x1={cursor.x - r - (0.3 / scale)} y1={cursor.y} x2={cursor.x + r + (0.3 / scale)} y2={cursor.y} stroke="#4fc3f7" strokeWidth={0.06 / scale} opacity="0.5" />
          <line x1={cursor.x} y1={cursor.y - r - (0.3 / scale)} x2={cursor.x} y2={cursor.y + r + (0.3 / scale)} stroke="#4fc3f7" strokeWidth={0.06 / scale} opacity="0.5" />
        </g>
      );
    }
    if (points.length === 1 && cursor) {
      // A ramp by its width, with its slope; one too steep for a wheelchair in the warning colour
      const run = Math.hypot(cursor.x - points[0].x, cursor.y - points[0].y);
      const ramp = tableName === 'ramp' && run > 0 ? rampSpan(drawingAttrs, run) : null;
      const ink = ramp && tooSteep(ramp.end - ramp.start, run) ? 'var(--warning)' : '#4fc3f7';
      // Show real thickness for walls/ducts/pipes
      const thickness = tableName === 'ramp' ? lengthOr(drawingAttrs.width, 1.2) : tableName ? (resolveLineStrokeWidth(tableName, drawingAttrs) ?? 0) : 0;
      const showThick = thickness > 0;
      return wrap(
        <g className="drawing-overlay" transform="scale(1,-1)">
          {showThick ? (
            <line
              x1={points[0].x} y1={points[0].y}
              x2={cursor.x} y2={cursor.y}
              stroke={ink} strokeWidth={thickness} strokeLinecap="butt"
              opacity="0.35"
            />
          ) : null}
          <line
            x1={points[0].x} y1={points[0].y}
            x2={cursor.x} y2={cursor.y}
            stroke={ink} strokeWidth={0.12 / scale} strokeDasharray={`${0.6 / scale},${0.3 / scale}`}
          />
          <circle cx={points[0].x} cy={points[0].y} r={0.45 / scale} fill={ink} />
          <circle cx={cursor.x} cy={cursor.y} r={0.3 / scale} fill={ink} opacity="0.6" />
          <LengthLabel from={points[0]} to={cursor} scale={scale} projectUnit={projectUnit}
            note={ramp ? ` · ${slopeText(ramp.end - ramp.start, run)}` : ''} color={ink} />
          <RouteTyped at={cursor} scale={scale} unit={projectUnit ?? 'm'} />
          {drawingState.typed && <g transform="scale(1,-1)"><TypedBadge at={cursor} typed={drawingState.typed} scale={scale} unit={projectUnit ?? 'm'} built labels={['L', '∠']} /></g>}
        </g>
      );
    }
    // Even with no points placed and no cursor preview, surface the
    // connector hints so the user sees ports right after activating the tool.
    return wrap(null);
  }

  // The line itself is drawn as a section mark (SectionMarks2D)
  if (activeTool === 'draw_section') {
    if (points.length !== 1 || !cursor) return null;
    return (
      <g className="drawing-overlay" transform="scale(1,-1)">
        <LengthLabel from={points[0]} to={cursor} scale={scale} projectUnit={projectUnit} />
        {drawingState.typed && <g transform="scale(1,-1)"><TypedBadge at={cursor} typed={drawingState.typed} scale={scale} unit={projectUnit ?? 'm'} built labels={['L', '∠']} /></g>}
      </g>
    );
  }

  if (activeTool === 'draw_slope_arrow') {
    // Slope arrow: tail dot, rubber shaft to the cursor with its head
    if (points.length !== 1 || !cursor) return null;
    const tail = points[0];
    const l = Math.hypot(cursor.x - tail.x, cursor.y - tail.y);
    if (l < 1e-6) return null;
    const ux = (cursor.x - tail.x) / l, uy = (cursor.y - tail.y) / l;
    const h = Math.min(0.35 * metre(), l * 0.3);
    const head = `${cursor.x - ux * h - uy * h * 0.45},${cursor.y - uy * h + ux * h * 0.45} ${cursor.x},${cursor.y} ${cursor.x - ux * h + uy * h * 0.45},${cursor.y - uy * h - ux * h * 0.45}`;
    return (
      <g className="drawing-overlay" transform="scale(1,-1)" data-testid="slope-arrow-preview">
        <circle cx={tail.x} cy={tail.y} r={0.12 / scale} fill="#4fc3f7" />
        <LengthLabel from={tail} to={cursor} scale={scale} projectUnit={projectUnit} />
        {drawingState.typed && <g transform="scale(1,-1)"><TypedBadge at={cursor} typed={drawingState.typed} scale={scale} unit={projectUnit ?? 'm'} built labels={['L', '∠']} /></g>}
        <line x1={tail.x} y1={tail.y} x2={cursor.x} y2={cursor.y} stroke="#4fc3f7" strokeWidth={0.08 / scale} />
        <polyline points={head} fill="none" stroke="#4fc3f7" strokeWidth={0.08 / scale} />
      </g>
    );
  }

  if (activeTool === 'rotate') {
    if (points.length === 1 && cursor) {
      const center = points[0];
      const dx = cursor.x - center.x;
      const dy = cursor.y - center.y;
      const rawAngle = Math.atan2(dy, dx) * 180 / Math.PI;
      const angleDeg = Math.round(rawAngle / 15) * 15;
      // Radius of the guide circle
      const r = 0.8 / scale;
      // Endpoint on guide circle for angle indicator
      const rad = angleDeg * Math.PI / 180;
      const ex = center.x + r * Math.cos(rad);
      const ey = center.y + r * Math.sin(rad);
      const fontSize = 0.9 / scale;
      return (
        <g className="drawing-overlay" transform="scale(1,-1)">
          <circle cx={center.x} cy={center.y} r={r} fill="none" stroke="#4fc3f7" strokeWidth={0.06 / scale} strokeDasharray={`${0.3 / scale},${0.15 / scale}`} opacity="0.5" />
          <line x1={center.x} y1={center.y} x2={ex} y2={ey} stroke="#4fc3f7" strokeWidth={0.1 / scale} />
          <circle cx={center.x} cy={center.y} r={0.15 / scale} fill="#4fc3f7" />
          <circle cx={ex} cy={ey} r={0.2 / scale} fill="#4fc3f7" opacity="0.7" />
          <text
            x={center.x} y={-(center.y + r + 0.4 / scale)}
            fill="#4fc3f7" fontSize={fontSize} fontFamily="monospace"
            textAnchor="middle" transform="scale(1,-1)" opacity="0.9"
          >
            {angleDeg}°
          </text>
        </g>
      );
    }
    return null;
  }

  if (activeTool === 'relocate_hosted' || activeTool === 'draw_hosted' || activeTool === 'split') {
    const at = drawingState.dims?.[0]?.b;
    const wall = drawingState.dims?.[1]?.b;
    const k = at && wall ? 0.7 / scale / (Math.hypot(wall.x - at.x, wall.y - at.y) || 1) : 0;
    return (
      <>
        <PlacementPreview drawingState={drawingState} scale={scale} unit={projectUnit ?? 'm'} />
        {/* Where the wall is cut */}
        {activeTool === 'split' && at && wall && (
          <line transform="scale(1,-1)" x1={at.x - (wall.y - at.y) * k} y1={at.y + (wall.x - at.x) * k} x2={at.x + (wall.y - at.y) * k} y2={at.y - (wall.x - at.x) * k}
            stroke="#e5484d" strokeWidth={0.14 / scale} data-testid="split-mark" />
        )}
        {drawingState.typed && drawingState.cursor && (
          <TypedBadge at={drawingState.cursor} typed={drawingState.typed} scale={scale} unit={projectUnit ?? 'm'} built={activeTool === 'split'} labels={[t('drawing.typedGap'), '']} />
        )}
      </>
    );
  }

  if (activeTool === 'relocate') {
    if (points.length === 1 && cursor) {
      return (
        <g className="drawing-overlay" transform="scale(1,-1)">
          <line
            x1={points[0].x} y1={points[0].y}
            x2={cursor.x} y2={cursor.y}
            stroke="#ffa726" strokeWidth={0.12 / scale} strokeDasharray={`${0.6 / scale},${0.3 / scale}`}
          />
          <circle cx={points[0].x} cy={points[0].y} r={0.45 / scale} fill="#ffa726" />
          <circle cx={cursor.x} cy={cursor.y} r={0.3 / scale} fill="#ffa726" opacity="0.6" />
          <LengthLabel from={points[0]} to={cursor} scale={scale} projectUnit={projectUnit} />
          {drawingState.typed && (
            <g transform="scale(1,-1)"><TypedBadge at={cursor} typed={drawingState.typed} scale={scale} unit={projectUnit ?? 'm'} labels={['L', '∠']} /></g>
          )}
        </g>
      );
    }
    return null;
  }

  if ((activeTool === 'trim_corner' || activeTool === 'trim_single') && drawingState.pick?.line) {
    const { start, end } = drawingState.pick.line;
    return (
      <g className="drawing-overlay" transform="scale(1,-1)" pointerEvents="none">
        <line x1={start.x} y1={start.y} x2={end.x} y2={end.y}
          stroke="#ffa726" strokeWidth={0.14 / scale} strokeDasharray={`${0.5 / scale},${0.25 / scale}`} />
        <circle cx={drawingState.pick.point.x} cy={drawingState.pick.point.y} r={0.3 / scale} fill="#ffa726" />
      </g>
    );
  }

  if (activeTool === 'draw_pick') {
    // Boundary the click would create (floor / roof / ceiling from walls or a room).
    const note = drawingState.note && <PlacementPreview drawingState={drawingState} scale={scale} unit={projectUnit ?? 'm'} />;
    if (points.length < 3) return note ?? null;
    const ink = drawingState.note?.warn ? 'var(--destructive)' : '#4fc3f7';
    return (
      <><g className="drawing-overlay" transform="scale(1,-1)" pointerEvents="none" data-testid="pick-preview">
        <polygon points={points.map(p => `${p.x},${p.y}`).join(' ')}
          fill={ink} fillOpacity="0.1"
          stroke={ink} strokeWidth={0.1 / scale} strokeDasharray={`${0.5 / scale},${0.25 / scale}`} />
      </g>{note}</>
    );
  }

  if (activeTool === 'draw_region') {
    if (points.length === 1 && cursor) {
      const a = points[0];
      const x = Math.min(a.x, cursor.x), y = Math.min(a.y, cursor.y);
      const w = Math.abs(cursor.x - a.x), h = Math.abs(cursor.y - a.y);
      const r = 0.25 / scale;
      return (
        <g className="drawing-overlay" transform="scale(1,-1)">
          <rect x={x} y={y} width={w} height={h}
            fill="#4fc3f7" fillOpacity="0.08"
            stroke="#4fc3f7" strokeWidth={0.08 / scale} strokeDasharray={`${0.5 / scale},${0.25 / scale}`} />
          {regionPreview?.lines.map(([s, e], i) => (
            <line key={`l${i}`} x1={s.x} y1={s.y} x2={e.x} y2={e.y}
              stroke="#e07a2f" strokeWidth={0.12 / scale} opacity="0.8" />
          ))}
          {regionPreview?.points.map((p, i) => (
            <rect key={`p${i}`} x={p.x - r} y={p.y - r} width={2 * r} height={2 * r}
              fill="#e07a2f" opacity="0.8" />
          ))}
        </g>
      );
    }
    return null;
  }

  if (activeTool === 'draw_point') {
    const devices = drawingState.preview && <PlacementPreview drawingState={drawingState} scale={scale} unit={projectUnit ?? 'm'} />;
    const mepPreview = mepDrawingPreview({ activeTool, tableName, points, cursor, drawingAttrs, scale, dots: !devices });
    if (mepPreview) return <>{mepPreview}{devices}</>;
    const Preview = tableName ? getElementModule(tableName)?.placementPreview : undefined;
    // Typed placement: absolute X / Y badge at the cursor, or ('@') ΔX / ΔY from the reference with the preview at the offset.
    const typed = drawingState.typed;
    const ref = typed?.relative ? points[0] : undefined;
    const at = ref && typed ? offsetFrom(ref, typed, projectUnit ?? 'm') : cursor;
    const typedLayer = typed && cursor ? (ref ? (
      <g className="drawing-overlay" transform="scale(1,-1)">
        <line x1={ref.x} y1={ref.y} x2={at!.x} y2={at!.y} stroke="#ffa726" strokeWidth={0.06 / scale} strokeDasharray={`${0.4 / scale},${0.2 / scale}`} />
        <circle cx={ref.x} cy={ref.y} r={0.3 / scale} fill="#ffa726" />
        <g transform="scale(1,-1)"><TypedBadge at={ref} typed={typed} scale={scale} unit={projectUnit ?? 'm'} lengths labels={['ΔX', 'ΔY']} /></g>
      </g>
    ) : (
      <g className="drawing-overlay" transform="scale(1,-1)"><g transform="scale(1,-1)"><TypedBadge at={cursor} typed={typed} scale={scale} unit={projectUnit ?? 'm'} lengths labels={['X', 'Y']} /></g></g>
    )) : null;
    if (at && Preview) {
      return <>{typedLayer}<Preview cursor={at} rotation={drawingState.rotation} attrs={drawingAttrs} scale={scale} /></>;
    }
    if (tableName === 'space') {
      const { region, note } = drawingState;
      return (
        <>
          {region && <RegionPreview region={region} scale={scale} />}
          {typedLayer}
          {note && !typed && <PlacementPreview drawingState={drawingState} scale={scale} unit={projectUnit ?? 'm'} />}
        </>
      );
    }
    if (devices) return <>{typedLayer}{devices}</>;
    if (at) {
      const cursor = at;
      // Plan size attrs: size_x/size_y, foundation width/length.
      const [sxKey, syKey] = tableName ? pointSizeAttrsForTable(tableName) : ['size_x', 'size_y'];
      const w = lengthOr(drawingAttrs[sxKey], 0.3);
      const h = parseFloat(drawingAttrs[syKey] || '') || w;
      const hw = w / 2;
      const hh = h / 2;
      return (
        <g className="drawing-overlay" transform="scale(1,-1)">
          <rect
            x={cursor.x - hw} y={cursor.y - hh}
            width={w} height={h}
            fill="#4fc3f7" opacity="0.25"
            stroke="#4fc3f7" strokeWidth={0.09 / scale}
          />
          <line x1={cursor.x - hw - (0.3 / scale)} y1={cursor.y} x2={cursor.x + hw + (0.3 / scale)} y2={cursor.y} stroke="#4fc3f7" strokeWidth={0.06 / scale} opacity="0.5" />
          <line x1={cursor.x} y1={cursor.y - hh - (0.3 / scale)} x2={cursor.x} y2={cursor.y + hh + (0.3 / scale)} stroke="#4fc3f7" strokeWidth={0.06 / scale} opacity="0.5" />
          {typedLayer && <g transform="scale(1,-1)">{typedLayer}</g>}
        </g>
      );
    }
    return null;
  }

  if (activeTool === 'draw_grid') {
    if (points.length === 1 && cursor) {
      return (
        <g className="drawing-overlay" transform="scale(1,-1)">
          <LengthLabel from={points[0]} to={cursor} scale={scale} projectUnit={projectUnit} />
          {drawingState.typed && <g transform="scale(1,-1)"><TypedBadge at={cursor} typed={drawingState.typed} scale={scale} unit={projectUnit ?? 'm'} built labels={['L', '∠']} /></g>}
          <line
            x1={points[0].x} y1={points[0].y}
            x2={cursor.x} y2={cursor.y}
            stroke="#ef476f" strokeWidth={0.12 / scale} strokeDasharray={`${0.45 / scale},${0.3 / scale}`}
            opacity="0.6"
          />
          {/* The head (bubble) lands at the second click */}
          <circle cx={points[0].x} cy={points[0].y} r={0.3 / scale} fill="#ef476f" opacity="0.4" />
          <circle cx={cursor.x} cy={cursor.y} r={0.45 / scale} fill="none" stroke="#ef476f" strokeWidth={0.08 / scale} opacity="0.6" />
        </g>
      );
    }
    return null;
  }

  if (activeTool === 'draw_polygon') {
    if (points.length === 0 && !cursor) return null;

    const allPts = cursor ? [...points, cursor] : points;
    if (allPts.length < 2 && !cursor) return null;

    const polyPoints = allPts.map(p => `${p.x},${p.y}`).join(' ');

    return (
      <g className="drawing-overlay" transform="scale(1,-1)">
        {/* Fill preview */}
        {allPts.length >= 3 && (
          <polygon
            points={polyPoints}
            fill="#4fc3f7" fillOpacity="0.15"
            stroke="#4fc3f7" strokeWidth={0.15 / scale} strokeDasharray={`${0.6 / scale},${0.3 / scale}`}
          />
        )}
        {/* Lines between placed points */}
        {points.map((p, i) => {
          const next = i < points.length - 1 ? points[i + 1] : cursor;
          if (!next) return null;
          return (
            <line
              key={i}
              x1={p.x} y1={p.y} x2={next.x} y2={next.y}
              stroke="#4fc3f7" strokeWidth={0.24 / scale}
            />
          );
        })}
        {/* Closing line preview */}
        {cursor && points.length >= 2 && (
          <line
            x1={allPts[allPts.length - 1].x} y1={allPts[allPts.length - 1].y}
            x2={points[0].x} y2={points[0].y}
            stroke="#4fc3f7" strokeWidth={0.15 / scale} strokeDasharray={`${0.45 / scale},${0.3 / scale}`} opacity="0.5"
          />
        )}
        {/* Vertex dots */}
        {points.map((p, i) => (
          <circle key={i} cx={p.x} cy={p.y} r={0.36 / scale} fill="#4fc3f7" />
        ))}
        {/* Cursor dot */}
        {cursor && (
          <circle cx={cursor.x} cy={cursor.y} r={0.24 / scale} fill="#4fc3f7" opacity="0.6" />
        )}
        {cursor && last && !drawingState.typed && <LengthLabel from={last} to={cursor} scale={scale} projectUnit={projectUnit} />}
        {/* Typed vertex: X / Y (first), length / angle or ΔX / ΔY from the last vertex */}
        {drawingState.typed && (cursor || points.length > 0) && (
          <g transform="scale(1,-1)"><TypedBadge at={points.length ? points[points.length - 1] : cursor!} typed={drawingState.typed} scale={scale} unit={projectUnit ?? 'm'} built={points.length > 0} lengths={points.length === 0}
            labels={points.length === 0 ? ['X', 'Y'] : ['L', '∠']} /></g>
        )}
      </g>
    );
  }

  return null;
}
