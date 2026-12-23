/** Where an element is, in the words of the plan: the room it stands in, the rooms its wall divides, else the grid lines beside it. */
import type { CanonicalElement, LineElement, Point } from '../model/elements.ts';
import type { GridData } from '../types.ts';
import { boundaryWalls } from '../annotation/rooms.ts';
import { metre } from '../annotation/geometry.ts';
import { findSpaceBoundary, getSpaceFaceGraph } from '../geometry/spaceBoundary.ts';
import { pointOnArc } from '../geometry/arc.ts';
import { placeName } from '../model/displayNames.ts';

/** Reads the places of a level's elements; `elements` with the multi-storey walls standing on it. */
export function placeReader(elements: ReadonlyMap<string, CanonicalElement>, grids: readonly GridData[]): (el: CanonicalElement) => string {
  const graph = getSpaceFaceGraph(boundaryWalls(elements.values()));
  const rooms = new Map<Point[], string>();
  for (const e of elements.values()) {
    if (e.tableName !== 'space' || e.geometry !== 'point') continue;
    const outline = findSpaceBoundary(graph, e.position);
    if (outline && !rooms.has(outline)) rooms.set(outline, placeName(e.attrs.name ?? '') || e.attrs.number || e.id);
  }
  const roomAt = (p: Point) => { const o = findSpaceBoundary(graph, p); return o ? rooms.get(o) ?? '' : ''; };
  return el => {
    if (el.tableName === 'space') return gridPlace([middleOf(el)], grids);
    if (el.geometry === 'line' || el.geometry === 'spatial_line') {
      const ln = el as LineElement, m = middleOf(el);
      const len = Math.hypot(ln.end.x - ln.start.x, ln.end.y - ln.start.y) || 1;
      const off = (ln.strokeWidth || 0) / 2 + 0.15 * metre();
      const n = { x: -(ln.end.y - ln.start.y) / len * off, y: (ln.end.x - ln.start.x) / len * off };
      const sides = [roomAt({ x: m.x + n.x, y: m.y + n.y }), roomAt({ x: m.x - n.x, y: m.y - n.y })].filter(Boolean);
      return [...new Set(sides)].join(' | ') || gridPlace([ln.start, ln.end], grids);
    }
    return roomAt(middleOf(el)) || gridPlace([middleOf(el)], grids);
  };
}

function middleOf(el: CanonicalElement): Point {
  if (el.geometry === 'point') return el.position;
  if (el.geometry === 'polygon') {
    const n = el.vertices.length || 1;
    return { x: el.vertices.reduce((s, v) => s + v.x, 0) / n, y: el.vertices.reduce((s, v) => s + v.y, 0) / n };
  }
  const ln = el as LineElement;
  return ln.arc ? pointOnArc(ln.start, ln.end, ln.arc, 0.5).point : { x: (ln.start.x + ln.end.x) / 2, y: (ln.start.y + ln.end.y) / 2 };
}

/** "A / 1": the nearest grid line of each direction; along a line, from and to ("A / 1-3"). */
export function gridPlace(points: readonly Point[], grids: readonly GridData[]): string {
  const across: GridData[] = [], upright: GridData[] = [];
  for (const g of grids) if (g.number) (Math.abs(g.x2 - g.x1) >= Math.abs(g.y2 - g.y1) ? across : upright).push(g);
  const of = (list: GridData[]) => {
    const names = points.map(p => {
      let best = '', d = Infinity;
      for (const g of list) {
        const len = Math.hypot(g.x2 - g.x1, g.y2 - g.y1) || 1;
        const dist = Math.abs((g.x2 - g.x1) * (p.y - g.y1) - (g.y2 - g.y1) * (p.x - g.x1)) / len;
        if (dist < d) { d = dist; best = g.number; }
      }
      return best;
    }).filter(Boolean);
    return [...new Set(names)].join('-');
  };
  return [of(across), of(upright)].filter(Boolean).join(' / ');
}
