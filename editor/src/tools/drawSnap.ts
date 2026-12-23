/**
 * Where a click lands while drawing, the same for every tool that draws from
 * point to point:
 *   1. a point of the model under the pointer (vertex, port, grid crossing);
 *   2. the direction: 0 / 45 / 90° near them, or always with Shift; a box
 *      becomes a square with Shift;
 *   3. along it, the wall face, grid line or far point it meets;
 *   4. else a round length, in a step that follows the zoom.
 * Alt takes the pointer as it is.
 */
import { metre } from '../annotation/geometry.ts';
import type { ToolContext } from './types.ts';
import type { GridData, ProjectUnit } from '../types.ts';
import type { CanonicalElement, Point } from '../model/elements.ts';
import { computeSnap, gridDistances, type ConnectorSnapPoint, type SnapGuide, type SnapResult, type SnapType } from '../utils/snap.ts';
import { snapElements } from '../model/globalHosts.ts';
import { getProjectUnits, unitsPerMetreOf } from '../utils/units.ts';
import { displayUnitOf } from '../utils/displayUnit.ts';

export interface DrawSnapOptions {
  /** The last point placed: directions and lengths are measured from it. */
  anchor?: Point;
  /** The point is the opposite corner of a box from `anchor`. */
  box?: boolean;
  /** Only this direction (unit vector; the router's axis). */
  dir?: Point;
  /** Within this many degrees of horizontal / vertical the line locks to it (grids, sections). */
  axisWithin?: number;
  /** Points drawn but not in the model yet. */
  extra?: readonly Point[];
  connectors?: readonly ConnectorSnapPoint[];
  exclude?: Set<string>;
  /** A move: round across and up, so what stood on round coordinates still does. */
  move?: boolean;
  /** No direction of its own: what is dragged goes where the pointer goes. */
  free?: boolean;
  /** The rounding step stays at or under this (metres). */
  maxStep?: number;
  /** Off for a point that only shapes a curve. */
  round?: boolean;
}

/** A grid or section line this close to horizontal / vertical locks to it. */
export const DATUM_AXIS_DEG = 8;

const STEPS_M = [0.001, 0.005, 0.01, 0.05, 0.1, 0.5, 1, 5, 10, 50];
const STEPS_IN = [1 / 8, 1 / 4, 1 / 2, 1, 3, 6, 12, 60, 120, 600];
/** A step is at least this wide on screen: 100 mm at 100 %, 10 mm close up. */
const STEP_MIN_PX = 1.6;
const REACH_PX = 10;
const INCH = 0.0254;

/** Round lengths go in this step (project units) when a pixel is `px` project units. */
export function drawStep(px: number, project: ProjectUnit): number {
  const upm = unitsPerMetreOf(project);
  const shown = displayUnitOf(project);
  const steps = shown === 'ft' || shown === 'in' ? STEPS_IN.map(i => i * INCH) : STEPS_M;
  return (steps.find(s => s * upm / px >= STEP_MIN_PX - 1e-9) ?? steps[steps.length - 1]) * upm;
}

const D = Math.SQRT1_2;
const COMPASS: Point[] = [
  { x: 1, y: 0 }, { x: D, y: D }, { x: 0, y: 1 }, { x: -D, y: D }, { x: -1, y: 0 }, { x: -D, y: -D }, { x: 0, y: -1 }, { x: D, y: -D },
];

/** The 0 / 45 / 90° direction nearest to `v`. */
export function compass(v: Point): Point {
  const i = Math.round(Math.atan2(v.y, v.x) / (Math.PI / 4));
  return COMPASS[(i + 8) % 8];
}

const clean = (v: number) => Math.round(v * 1e9) / 1e9;

/** Where the line through `a`, `b` crosses the ray from `o` along `u`: the distance along the ray. */
function crossing(o: Point, u: Point, a: Point, b: Point): number | null {
  const vx = b.x - a.x, vy = b.y - a.y;
  const den = u.x * vy - u.y * vx;
  if (Math.abs(den) < 1e-6 * Math.hypot(vx, vy)) return null;
  return ((a.x - o.x) * vy - (a.y - o.y) * vx) / den;
}

export interface SettleContext {
  px: number;
  unit: ProjectUnit;
  grids: readonly GridData[];
  disabled: ReadonlySet<SnapType>;
  shift?: boolean;
}

/** Settle the pointer (`raw`), given what the model offers there (`obj`: object snaps only). */
export function settle(raw: Point, obj: SnapResult, o: DrawSnapOptions, c: SettleContext): SnapResult {
  const { anchor } = o;
  const step = Math.min(drawStep(c.px, c.unit), (o.maxStep ?? Infinity) * unitsPerMetreOf(c.unit));
  const reach = c.px * REACH_PX;
  const rounds = o.round !== false && !c.disabled.has(anchor ? 'length' : 'grid');
  const toStep = (v: number) => (rounds ? Math.round(v / step) * step : v);

  const done = (p: Point, held: 'all' | 'x' | 'y' | 'none', dir?: Point): SnapResult => {
    const point = { x: clean(p.x), y: clean(p.y) };
    const guides: SnapGuide[] = held === 'none' ? [] : obj.guides.filter(g => g.type !== 'point'
      && (held === 'all' || (held === 'x' ? g.type === 'vline' : g.type === 'hline')));
    if (dir && anchor) {
      const far = 500 * c.px;
      guides.push({
        type: 'angle_line', x: anchor.x, y: anchor.y, x2: anchor.x + dir.x * far, y2: anchor.y + dir.y * far, snapType: 'angle',
        label: `${Math.round((Math.atan2(dir.y, dir.x) * 180 / Math.PI + 360) % 360)}°`,
      });
    }
    if (held !== 'none') guides.push({ type: 'point', ...point, snapType: held === 'x' ? obj.snapX?.type : held === 'y' ? obj.snapY?.type : obj.dominantType });
    return {
      point, guides,
      snapX: held === 'all' || held === 'x' ? obj.snapX : null,
      snapY: held === 'all' || held === 'y' ? obj.snapY : null,
      dominantType: held === 'none' ? undefined : obj.dominantType,
      ...gridDistances(point, c.grids),
      ...(obj.onPoint && held === 'all' ? { onPoint: true } : {}),
      ...(obj.connectorHit && held === 'all' ? { connectorHit: obj.connectorHit } : {}),
    };
  };

  /** Distance rounded off the nearest grid line parallel to the other axis, else off the origin. */
  const roundCoord = (axis: 'x' | 'y', v: number): number => {
    let from = 0, best = Infinity;
    for (const g of c.grids) {
      const [a, b] = axis === 'x' ? [g.x1, g.x2] : [g.y1, g.y2];
      if (Math.abs(a - b) < 1e-6 && (axis === 'x' ? g.y1 !== g.y2 : g.x1 !== g.x2) && Math.abs(v - a) < best) { best = Math.abs(v - a); from = a; }
    }
    return from + toStep(v - from);
  };

  /** A point free to slide along an edge or grid line: a round distance from its nearer end or crossing. */
  const alongLine = (l: NonNullable<SnapResult['line']>, p: Point): Point => {
    const len = Math.hypot(l.b.x - l.a.x, l.b.y - l.a.y);
    if (len < 1e-9) return p;
    const u = { x: (l.b.x - l.a.x) / len, y: (l.b.y - l.a.y) / len };
    const t = (p.x - l.a.x) * u.x + (p.y - l.a.y) * u.y;
    const marks = l.grid
      ? c.grids.map(g => crossing(l.a, u, { x: g.x1, y: g.y1 }, { x: g.x2, y: g.y2 })).filter((v): v is number => v !== null)
      : [0, len];
    if (marks.length === 0) return p;
    const from = marks.reduce((m, v) => (Math.abs(v - t) < Math.abs(m - t) ? v : m));
    let at = from + toStep(t - from);
    if (!l.grid) at = Math.max(0, Math.min(len, at));
    return { x: l.a.x + u.x * at, y: l.a.y + u.y * at };
  };

  // A grid line met at a slant to it, with the other axis taken from elsewhere, holds only its own axis
  const holds = (axis: 'x' | 'y', s: SnapResult['snapX']) => !!s && (s.type !== 'gridline' || !!obj.onPoint || !!obj.line
    || c.grids.some(g => (axis === 'x' ? [g.x1, g.x2] : [g.y1, g.y2]).every(v => Math.abs(v - s.value) < 1e-6)));
  const heldX = holds('x', obj.snapX), heldY = holds('y', obj.snapY);

  if (!anchor) {
    if (obj.onPoint) return done(obj.point, 'all');
    if (obj.line) return done(alongLine(obj.line, obj.point), 'all');
    if (heldX && heldY) return done(obj.point, 'all');
    return done({ x: heldX ? obj.point.x : roundCoord('x', raw.x), y: heldY ? obj.point.y : roundCoord('y', raw.y) }, heldX ? 'x' : heldY ? 'y' : 'none');
  }

  const v = { x: raw.x - anchor.x, y: raw.y - anchor.y };

  if (o.box) {
    const vertical = (l: NonNullable<SnapResult['line']>) => Math.abs(l.a.x - l.b.x) < 1e-6;
    const level = (l: NonNullable<SnapResult['line']>) => Math.abs(l.a.y - l.b.y) < 1e-6;
    const hx = heldX && (!obj.line || vertical(obj.line)), hy = heldY && (!obj.line || level(obj.line));
    let dx = hx ? obj.point.x - anchor.x : toStep(v.x), dy = hy ? obj.point.y - anchor.y : toStep(v.y);
    if (c.shift) {
      const side = Math.abs(v.x) >= Math.abs(v.y) ? Math.abs(dx) : Math.abs(dy);
      dx = Math.sign(v.x || 1) * side;
      dy = Math.sign(v.y || 1) * side;
    }
    return done({ x: anchor.x + dx, y: anchor.y + dy }, c.shift ? 'none' : hx && hy ? 'all' : hx ? 'x' : hy ? 'y' : 'none');
  }

  // ── Direction ──
  let forced = o.dir ?? null;
  if (!forced && c.shift) forced = compass(v);
  if (!forced && o.axisWithin && Math.hypot(v.x, v.y) > 1e-9) {
    const off = Math.atan2(Math.min(Math.abs(v.x), Math.abs(v.y)), Math.max(Math.abs(v.x), Math.abs(v.y))) * 180 / Math.PI;
    if (off <= o.axisWithin) forced = Math.abs(v.x) >= Math.abs(v.y) ? { x: Math.sign(v.x), y: 0 } : { x: 0, y: Math.sign(v.y) };
  }
  if (!forced && obj.onPoint) return done(obj.point, 'all');
  let dir = forced;
  if (!dir && !o.free && !c.disabled.has('angle')) {
    const near = compass(v);
    if (Math.abs(v.x * near.y - v.y * near.x) < reach) dir = near;
  }

  if (dir) {
    const u = dir;
    const t0 = v.x * u.x + v.y * u.y;
    const on = (t: number): Point => ({ x: anchor.x + u.x * t, y: anchor.y + u.y * t });
    if (obj.onPoint) return done(on((obj.point.x - anchor.x) * u.x + (obj.point.y - anchor.y) * u.y), 'all', u);
    if (obj.line) {
      const t = crossing(anchor, u, obj.line.a, obj.line.b);
      if (t !== null && Math.abs(t - t0) <= 2 * reach) return done(on(t), 'all', u);
      // Beside a parallel line: the one the pointer is closer to, unless the direction is asked for
      const toRay = Math.abs(v.x * u.y - v.y * u.x);
      if (!forced && toRay > 1e-9 && Math.hypot(obj.point.x - raw.x, obj.point.y - raw.y) < toRay - 1e-9) return done(alongLine(obj.line, obj.point), 'all');
    } else {
      const meets: { t: number; axis: 'x' | 'y' }[] = [];
      if (heldX && Math.abs(u.x) > 1e-9) meets.push({ t: (obj.point.x - anchor.x) / u.x, axis: 'x' });
      if (heldY && Math.abs(u.y) > 1e-9) meets.push({ t: (obj.point.y - anchor.y) / u.y, axis: 'y' });
      const best = meets.filter(m => Math.abs(m.t - t0) <= reach && Math.abs(m.t) > 1e-9).sort((a, b) => Math.abs(a.t - t0) - Math.abs(b.t - t0))[0];
      if (best) return done(on(best.t), best.axis, u);
    }
    const per = o.move ? Math.max(Math.abs(u.x), Math.abs(u.y)) : 1;
    return done(on(toStep(t0 * per) / per), 'none', u);
  }

  if (obj.line) return done(alongLine(obj.line, obj.point), 'all');
  if (heldX && heldY) return done(obj.point, 'all');
  if (heldX) return done({ x: obj.point.x, y: anchor.y + toStep(v.y) }, 'x');
  if (heldY) return done({ x: anchor.x + toStep(v.x), y: obj.point.y }, 'y');
  if (o.move) return done({ x: anchor.x + toStep(v.x), y: anchor.y + toStep(v.y) }, 'none');
  const len = Math.hypot(v.x, v.y);
  const k = len > 1e-9 ? toStep(len) / len : 0;
  return done({ x: anchor.x + v.x * k, y: anchor.y + v.y * k }, 'none');
}

/** Turned into round lengths and locked directions here, not by the object snaps. */
const OWN: SnapType[] = ['angle', 'length', 'grid'];

/** Where the point `raw` goes among `elements`; `px` is a screen pixel in plan units. */
export function snapFrom(
  raw: Point, px: number, elements: ReadonlyMap<string, CanonicalElement> | null | undefined,
  s: { disabledSnapTypes: ReadonlySet<SnapType>; grids: readonly GridData[]; project: { metadata?: { units?: string } } | null },
  o: DrawSnapOptions, shift?: boolean,
): SnapResult {
  const unit = getProjectUnits(s);
  const disabled = new Set<SnapType>([...s.disabledSnapTypes, ...OWN]);
  const obj = computeSnap(raw, px, elements ?? new Map(), o.exclude, undefined, undefined, s.grids, o.extra, o.connectors, unit, disabled);
  return settle(raw, obj, o, { px, unit, grids: s.grids, disabled: s.disabledSnapTypes, shift });
}

/** The point under the pointer for a drawing tool; `at`: the point it carries instead. */
export function drawSnap(ctx: ToolContext, e: { clientX: number; clientY: number; shiftKey?: boolean; altKey?: boolean }, o: DrawSnapOptions = {}, at?: Point): SnapResult | null {
  const raw = ctx.screenToSvg(e.clientX, e.clientY);
  if (!raw) return null;
  if (e.altKey) return { point: at ?? raw, snapX: null, snapY: null, guides: [] };
  const s = ctx.getState();
  const next = ctx.screenToSvg(e.clientX + 1, e.clientY);
  const px = (next && Math.hypot(next.x - raw.x, next.y - raw.y)) || 0.01 * metre();
  return snapFrom(at ?? raw, px, snapElements(s), s, o, e.shiftKey);
}
