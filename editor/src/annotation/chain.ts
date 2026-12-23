/**
 * Dimensions in one line, each starting where the last one ends (grids 1, 2, 3
 * picked together, a wall with its openings), are one thing: a click takes all
 * of them, so they move and go together. Read off the drawing, not stored:
 * a chain in an older file is one too, and a dimension pulled out of the line
 * stands alone.
 */
import type { CanonicalElement } from '../model/elements.ts';
import { dot, len, metre, parseRef, resolveDimension, sub, type DimensionGeometry, type Lookup } from './geometry.ts';
import { fmtCoord } from './model.ts';

/**
 * A moved dimension that measures something standing still keeps what it
 * measures and only its line goes along, in a chain all of them. Null: it
 * moves as it is.
 */
export function slideDimension(elements: ReadonlyMap<string, CanonicalElement>, id: string, moved: ReadonlySet<string>, dx: number, dy: number): CanonicalElement | null {
  const targets = (x: string) => [elements.get(x)?.attrs.start_ref, elements.get(x)?.attrs.end_ref].map(r => parseRef(r).id).filter(r => elements.has(r));
  const el = elements.get(id);
  if (el?.tableName !== 'dimension' || targets(id).some(r => moved.has(r))) return null;
  if (!dimensionChain(elements, id).some(x => moved.has(x) && targets(x).length > 0)) return null;
  const g = resolveDimension(el, x => elements.get(x));
  return g && { ...el, attrs: { ...el.attrs, offset: fmtCoord((parseFloat(el.attrs.offset ?? '') || 0) + dot({ x: dx, y: dy }, g.n)) } };
}

/** `a` and `b` lie in one line and only touch. */
function continues(a: DimensionGeometry, b: DimensionGeometry): boolean {
  const tol = 1e-3 * metre();
  if (Math.abs(a.u.x * b.u.y - a.u.y * b.u.x) > 1e-6 || Math.abs(dot(sub(b.d1, a.d1), a.n)) > tol) return false;
  const span = (g: DimensionGeometry) => [g.d1, g.d2].map(p => dot(sub(p, a.d1), a.u)).sort((x, y) => x - y);
  const [[a0, a1], [b0, b1]] = [span(a), span(b)] as [number[], number[]];
  return Math.abs(a1! - b0!) < tol || Math.abs(b1! - a0!) < tol;
}

/** The ids of the chain the dimension `id` is part of, itself included. */
export function dimensionChain(elements: ReadonlyMap<string, CanonicalElement>, id: string): string[] {
  if (elements.get(id)?.tableName !== 'dimension') return [id];
  const lookup: Lookup = x => elements.get(x);
  const all = new Map<string, DimensionGeometry>();
  for (const el of elements.values()) {
    const g = el.tableName === 'dimension' && !el.attrs.view_id ? resolveDimension(el, lookup) : null;
    if (g && len(sub(g.d2, g.d1)) > 1e-9) all.set(el.id, g);
  }
  const out = [id];
  for (const at of out) {
    const g = all.get(at);
    if (g) for (const [other, b] of all) if (!out.includes(other) && continues(g, b)) out.push(other);
  }
  return out;
}
