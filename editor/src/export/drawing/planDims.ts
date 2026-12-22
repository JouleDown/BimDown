/**
 * Dimensions a plan sheet gets by itself: along the bottom and the left of the
 * building a chain between the grid lines, and outside it the overall size of
 * the walls (outer face to outer face). Drawn on export only; nothing is
 * written to the model.
 */
import type { LineElement, Point } from '../../model/elements.ts';
import type { ProjectUnit } from '../../types.ts';
import { formatDimension } from '../../annotation/geometry.ts';
import type { Box, DrawItem } from './types.ts';

/** Paper mm from the drawing's edge to the first chain, and between chains. */
const FIRST = 7, STEP = 6.5;
/** Room the dimensions take beyond the drawing's edge (paper mm), for the grid lines to run past. */
export const dimsDepth = (chains: number) => (chains > 0 ? FIRST + STEP * (chains - 1) + 4 : 0);

const TEXT = 1.8;

/** Wall and column corners; overall sizes are measured between straight faces only. */
export interface Solid { corners: Point[] }

/** Outer extent of the walls along an axis, null when its ends are not faces square to it (a rotated building). */
function overall(solids: Solid[], axis: 'x' | 'y'): [number, number] | null {
  let lo = Infinity, hi = -Infinity;
  for (const s of solids) for (const p of s.corners) { lo = Math.min(lo, p[axis]); hi = Math.max(hi, p[axis]); }
  if (!(hi > lo)) return null;
  const eps = (hi - lo) * 1e-4;
  // An end counts when two corners of one wall lie on it
  const flat = (v: number) => solids.some(s => s.corners.filter(p => Math.abs(p[axis] - v) < eps).length >= 2);
  return flat(lo) && flat(hi) ? [lo, hi] : null;
}

/** Positions of the grids square to an axis. */
function gridStops(grids: LineElement[], axis: 'x' | 'y'): number[] {
  const other = axis === 'x' ? 'y' : 'x';
  const at: number[] = [];
  for (const g of grids) {
    const along = Math.abs(g.end[other] - g.start[other]);
    if (along < 1e-9 || Math.abs(g.end[axis] - g.start[axis]) > along * 1e-3) continue;
    at.push((g.start[axis] + g.end[axis]) / 2);
  }
  at.sort((a, b) => a - b);
  const span = at.length ? at[at.length - 1] - at[0] : 0;
  return at.filter((v, i) => i === 0 || v - at[i - 1] > span * 1e-4);
}

export interface PlanDims { x: number[][]; y: number[][] }

/** Chains per axis, inner first. */
export function planDimChains(grids: LineElement[], solids: Solid[]): PlanDims {
  const chains = (axis: 'x' | 'y') => {
    const out: number[][] = [];
    const stops = gridStops(grids, axis);
    if (stops.length > 1) out.push(stops);
    const all = overall(solids, axis);
    if (all) out.push(all);
    return out;
  };
  return { x: chains('x'), y: chains('y') };
}

/** Dimension lines, witness lines, ticks and figures around `edge` (what the plan draws, without grids). */
export function planDimItems(dims: PlanDims, edge: Box, face: Box, unit: ProjectUnit, pm: number, layer: string): DrawItem[] {
  const out: DrawItem[] = [];
  const line = (a: Point, b: Point, weight?: number) => out.push({ kind: 'path', layer, pts: [a, b], closed: false, ...(weight ? { weight } : {}) });
  for (const axis of ['x', 'y'] as const) {
    // Along x the chains lie below the plan, along y to its left
    const P = (along: number, off: number): Point => (axis === 'x' ? { x: along, y: off } : { x: off, y: along });
    const outer = axis === 'x' ? edge.minY : edge.minX;
    const from = axis === 'x' ? face.minY : face.minX;
    dims[axis].forEach((stops, i) => {
      const off = outer - (FIRST + STEP * i) * pm;
      line(P(stops[0], off), P(stops[stops.length - 1], off));
      const grid = dims[axis].length > 1 && i === 0;
      for (const s of stops) {
        // A grid line is its own witness line
        if (!grid) line(P(s, from - 1.5 * pm), P(s, off - 1.5 * pm));
        const t = 1.1 * pm;
        line(axis === 'x' ? { x: s - t, y: off - t } : { x: off - t, y: s - t }, axis === 'x' ? { x: s + t, y: off + t } : { x: off + t, y: s + t }, 0.35);
      }
      let flipped = false;
      for (let j = 0; j + 1 < stops.length; j++) {
        const text = formatDimension(stops[j + 1] - stops[j], unit);
        // A figure wider than its bay takes the other side of the line, so neighbours stay apart
        const tight = text.length * 0.78 * TEXT * pm > stops[j + 1] - stops[j] - 1.5 * pm;
        flipped = tight && !flipped;
        const side = flipped ? -1 : 1;
        out.push({
          kind: 'text', layer, at: axis === 'x' ? { x: (stops[j] + stops[j + 1]) / 2, y: off + side * 1.8 * pm } : { x: off - side * 1.8 * pm, y: (stops[j] + stops[j + 1]) / 2 },
          text, height: TEXT * pm, align: 'center', valign: 'middle', rotation: axis === 'x' ? 0 : Math.PI / 2,
        });
      }
    });
  }
  return out;
}
