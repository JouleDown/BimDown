/**
 * Direct construction of straight wall solids, with rectangular door /
 * window / opening cuts, without ExtrudeGeometry or CSG.
 *
 * A wall with openings becomes a row of prisms: full-height pieces between
 * the openings, plus the parts below the sill and above the head of each
 * opening. Each piece is the wall footprint clipped to its span along the
 * wall axis, so mitered ends and openings near them come out exactly as the
 * CSG subtraction (a box through the wall) would cut them. Roughly 100× faster
 * than CSG, which matters at thousands of doors.
 *
 * The pieces share one skin: no faces between them, and where a tall piece
 * meets a short one it gets a vertex at the short one's corners. Faces inside
 * and T-junctions show as thin vertical slits beside the openings.
 *
 * Returns null for cases the CSG path handles instead (arc walls, round /
 * arched openings, unusual footprints).
 */
import { metre } from '../../annotation/geometry.ts';
import { BufferAttribute, BufferGeometry, ShapeUtils, Vector2 } from 'three';
import type { Point } from '../../model/elements.ts';
import type { TopPiece } from '../../geometry/attach.ts';

/** Absolute top elevation z = a·x + b·y + c (an attached wall's top). */
type TopPlane = { a: number; b: number; c: number };

export interface WallSolidInput {
  start: Point;
  end: Point;
  /** Mitered footprint polygon (model XY). */
  footprint: Point[];
  thickness: number;
  height: number;
  baseY: number;
  openings: { position: number; width: number; height: number; sillHeight: number; shape: string }[];
  /** Top attached to a roof / slab: footprint pieces with their own top plane
   *  (absolute elevation). Replaces the flat top at `height`. */
  topPieces?: TopPiece[];
}

/** A solid stretch of height, relative to the wall base; `y1` may be a sloped (absolute) top. */
interface Range { y0: number; y1: number | TopPlane }

const EPS = 1e-9;

export function buildStraightWallSolid(w: WallSolidInput): BufferGeometry | null {
  const dx = w.end.x - w.start.x, dy = w.end.y - w.start.y;
  const len = Math.hypot(dx, dy);
  if (len < 0.001 * metre() || w.footprint.length < 3 || !(w.height > 0)) return null;
  const ux = dx / len, uy = dy / len;
  const hw = w.thickness / 2;

  // The CSG cutter spans ±2·hw across the wall; only take over when the
  // footprint is inside that, so both agree.
  for (const p of w.footprint) {
    const perp = Math.abs((p.x - w.start.x) * -uy + (p.y - w.start.y) * ux);
    if (perp > 1.9 * hw) return null;
  }

  const cuts = [...w.openings]
    .map(o => ({ lo: o.position - o.width / 2, hi: o.position + o.width / 2, y0: o.sillHeight, y1: o.sillHeight + o.height, shape: o.shape }))
    .sort((a, b) => a.lo - b.lo);
  for (const c of cuts) {
    if (c.shape !== 'rect' || !(c.hi - c.lo > EPS) || !(c.y1 - c.y0 > EPS)) return null;
  }

  const tOf = (p: Point) => (p.x - w.start.x) * ux + (p.y - w.start.y) * uy;
  const out = new PrismWriter(w.baseY);
  const pieces: { poly: Point[]; top: number | TopPlane }[] = w.topPieces
    ? w.topPieces.map(pc => ({ poly: pc.poly, top: pc.top }))
    : [{ poly: w.footprint, top: w.height }];
  for (const pc of pieces) {
    let tMin = Infinity, tMax = -Infinity;
    for (const p of pc.poly) { const t = tOf(p); tMin = Math.min(tMin, t); tMax = Math.max(tMax, t); }
    const topAt = (span: Point[]) => typeof pc.top === 'number' ? pc.top : maxRel(span, pc.top, w.baseY);
    // The wall along its axis: spans, each with its solid height ranges
    const spans: { lo: number; hi: number; poly: Point[]; solid: Range[] }[] = [];
    const add = (lo: number, hi: number, solid: (span: Point[]) => Range[]) => {
      if (hi - lo <= EPS) return;
      const poly = clipToSpan(pc.poly, tOf, lo, hi);
      if (poly.length >= 3) spans.push({ lo, hi, poly, solid: solid(poly) });
    };
    // Cut at every opening's sides, so openings may overlap (one dragged over another)
    const sides = [...new Set([tMin, ...cuts.flatMap(c => [c.lo, c.hi]).filter(t => t > tMin && t < tMax), tMax])].sort((p, q) => p - q);
    for (let i = 0; i + 1 < sides.length; i++) {
      const mid = (sides[i] + sides[i + 1]) / 2;
      const here = cuts.filter(c => c.lo < mid && c.hi > mid).sort((p, q) => p.y0 - q.y0);
      add(sides[i], sides[i + 1], span => {
        const top = here.length ? topAt(span) : Infinity;
        const solid: Range[] = [];
        let y = 0;
        for (const c of here) {
          if (c.y0 >= top) break;
          if (c.y0 > y) solid.push({ y0: y, y1: c.y0 });
          y = Math.max(y, c.y1);
        }
        if (y < top) solid.push({ y0: y, y1: pc.top });
        return solid;
      });
    }
    spans.forEach((s, i) => {
      const prev = spans[i - 1]?.hi === s.lo ? spans[i - 1].solid : null, next = spans[i + 1]?.lo === s.hi ? spans[i + 1].solid : null;
      const at = (p: Point): Range[] | null => {
        const t = tOf(p);
        return prev && Math.abs(t - s.lo) < 1e-7 ? prev : next && Math.abs(t - s.hi) < 1e-7 ? next : null;
      };
      for (const r of s.solid) out.prism(s.poly, r.y0, r.y1, at);
    });
  }
  return out.geometry();
}

/** Closed prisms of the pieces (flat bottom at baseY, each its own top), no openings. */
export function buildPiecesSolid(pieces: TopPiece[], baseY: number): BufferGeometry | null {
  const out = new PrismWriter(baseY);
  for (const pc of pieces) out.prism(pc.poly, 0, pc.top);
  return out.geometry();
}

/** Highest top over a polygon, relative to the wall base. */
function maxRel(poly: Point[], top: TopPlane, baseY: number): number {
  let z = -Infinity;
  for (const p of poly) z = Math.max(z, top.a * p.x + top.b * p.y + top.c - baseY);
  return z;
}

/** Footprint ∩ { tLo ≤ t ≤ tHi } (Sutherland–Hodgman against two half-planes). */
function clipToSpan(poly: Point[], tOf: (p: Point) => number, tLo: number, tHi: number): Point[] {
  const clip = (pts: Point[], keep: (t: number) => number): Point[] => {
    const res: Point[] = [];
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i], b = pts[(i + 1) % pts.length];
      const da = keep(tOf(a)), db = keep(tOf(b));
      if (da >= 0) res.push(a);
      if ((da >= 0) !== (db >= 0)) {
        const s = da / (da - db);
        res.push({ x: a.x + (b.x - a.x) * s, y: a.y + (b.y - a.y) * s });
      }
    }
    return res;
  };
  return clip(clip(poly, t => t - tLo), t => tHi - t);
}

/** Accumulates flat-shaded, non-indexed prisms (same layout as ExtrudeGeometry). */
class PrismWriter {
  private pos: number[] = [];
  private nor: number[] = [];
  private baseY: number;
  constructor(baseY: number) { this.baseY = baseY; }

  /**
   * Prism from y0 up to y1 (relative to baseY), or up to a sloped top plane
   * (absolute). `beside(p)`: what stands on the other side of the cut `p` lies
   * on, if any; a side on a cut is only drawn where that is open.
   */
  prism(poly: Point[], y0: number, y1: number | TopPlane, beside?: (p: Point) => Range[] | null): void {
    if (poly.length < 3) return;
    const flat = typeof y1 === 'number' ? y1 : null;
    const plane = typeof y1 === 'number' ? null : y1;
    if (flat !== null && flat - y0 < 1e-6) return;
    let area = 0;
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i], b = poly[(i + 1) % poly.length];
      area += a.x * b.y - b.x * a.y;
    }
    if (Math.abs(area) < 1e-10) return;
    const ccw = area > 0 ? poly : [...poly].reverse();
    const yb = this.baseY + y0;
    const top = (p: Point) => plane ? Math.max(yb, plane.a * p.x + plane.b * p.y + plane.c) : this.baseY + flat!;
    if (plane && ccw.every(p => top(p) - yb < 1e-6)) return;
    // Top normal: up for a flat top, the plane's normal for a sloped one:
    // z = a·x + b·y (model) → world normal (−a, 1, b)/len (world z = −model y).
    let tnx = 0, tny = 1, tnz = 0;
    if (plane) {
      const len = Math.hypot(plane.a, plane.b, 1);
      tnx = -plane.a / len; tny = 1 / len; tnz = plane.b / len;
    }
    // Model (x, y) → world (x, elevation, -y).
    const tris = ShapeUtils.triangulateShape(ccw.map(p => new Vector2(p.x, p.y)), []);
    for (const [a, b, c] of tris) {
      const pa = ccw[a], pb = ccw[b], pc = ccw[c];
      this.tri(pa.x, top(pa), -pa.y, pb.x, top(pb), -pb.y, pc.x, top(pc), -pc.y, tnx, tny, tnz);
      this.tri(pa.x, yb, -pa.y, pc.x, yb, -pc.y, pb.x, yb, -pb.y, 0, -1, 0);
    }
    for (let i = 0; i < ccw.length; i++) {
      const a = ccw[i], b = ccw[(i + 1) % ccw.length];
      const ex = b.x - a.x, ey = b.y - a.y;
      const el = Math.hypot(ex, ey);
      if (el < 1e-9) continue;
      // Outward normal of a CCW edge is (ey, -ex) in model XY → (ey, 0, ex) in world.
      const nx = ey / el, nz = ex / el;
      const ra = beside?.(a) ?? null, rb = beside?.(b) ?? null;
      if (ra && ra === rb) {
        for (const [lo, hi] of this.open(a, b, yb, top, ra)) this.side(a, b, [lo(a), hi(a)], [lo(b), hi(b)], nx, nz);
        continue;
      }
      this.side(a, b, this.stops(a, yb, top(a), ra), this.stops(b, yb, top(b), rb), nx, nz);
    }
  }

  /** Elevations of the vertices on the upright at `p`: its ends, and the corners of what stands beside it. */
  private stops(p: Point, lo: number, hi: number, beside: Range[] | null): number[] {
    const ys = (beside ?? []).flatMap(r => [this.baseY + r.y0, this.topOf(p, r.y1)]).filter(y => y > lo + 1e-7 && y < hi - 1e-7);
    return [lo, ...ys.sort((a, b) => a - b), hi];
  }

  private topOf(p: Point, y1: number | TopPlane): number {
    return typeof y1 === 'number' ? this.baseY + y1 : y1.a * p.x + y1.b * p.y + y1.c;
  }

  /** The parts of the side a–b (from yb up to top) that nothing in `beside` covers. */
  private open(a: Point, b: Point, yb: number, top: (p: Point) => number, beside: Range[]): [(p: Point) => number, (p: Point) => number][] {
    const out: [(p: Point) => number, (p: Point) => number][] = [];
    let lo: (p: Point) => number = () => yb;
    const push = (l: (p: Point) => number, h: (p: Point) => number) => {
      if (h(a) - l(a) > 1e-7 || h(b) - l(b) > 1e-7) out.push([l, p => Math.max(l(p), h(p))]);
    };
    for (const r of [...beside].sort((p, q) => p.y0 - q.y0)) {
      const r0 = this.baseY + r.y0;
      push(lo, p => Math.min(r0, top(p)));
      const under = lo;
      lo = p => Math.max(under(p), Math.min(this.topOf(p, r.y1), top(p)));
    }
    push(lo, top);
    return out;
  }

  /** A side between two uprights with their own vertices (no T-junctions along them). */
  private side(a: Point, b: Point, ya: number[], yb: number[], nx: number, nz: number): void {
    let i = 0, j = 0;
    while (i < ya.length - 1 || j < yb.length - 1) {
      const upA = j === yb.length - 1 || (i < ya.length - 1 && ya[i + 1] <= yb[j + 1]);
      if (upA) { this.tri(a.x, ya[i], -a.y, b.x, yb[j], -b.y, a.x, ya[i + 1], -a.y, nx, 0, nz); i++; }
      else { this.tri(a.x, ya[i], -a.y, b.x, yb[j], -b.y, b.x, yb[j + 1], -b.y, nx, 0, nz); j++; }
    }
  }

  /** One triangle, wound counter-clockwise when seen from the side `n` points to. */
  private tri(ax: number, ay: number, az: number, bx: number, by: number, bz: number,
    cx: number, cy: number, cz: number, nx: number, ny: number, nz: number): void {
    const e1x = bx - ax, e1y = by - ay, e1z = bz - az;
    const e2x = cx - ax, e2y = cy - ay, e2z = cz - az;
    const fx = e1y * e2z - e1z * e2y, fy = e1z * e2x - e1x * e2z, fz = e1x * e2y - e1y * e2x;
    if (fx * nx + fy * ny + fz * nz < 0) {
      this.pos.push(ax, ay, az, cx, cy, cz, bx, by, bz);
    } else {
      this.pos.push(ax, ay, az, bx, by, bz, cx, cy, cz);
    }
    this.nor.push(nx, ny, nz, nx, ny, nz, nx, ny, nz);
  }

  geometry(): BufferGeometry | null {
    if (this.pos.length === 0) return null;
    const geo = new BufferGeometry();
    geo.setAttribute('position', new BufferAttribute(new Float32Array(this.pos), 3));
    geo.setAttribute('normal', new BufferAttribute(new Float32Array(this.nor), 3));
    return geo;
  }
}
