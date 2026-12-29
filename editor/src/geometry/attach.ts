/**
 * Roof solutions per element, and the surfaces a wall top can attach to
 * (Revit "Attach Top/Base"): a roof's underside or a slab's soffit, as convex
 * plan pieces each carrying the plane of its absolute elevation.
 */
import { levelAbove, spanTop } from './verticalSpan.ts';
import type { CanonicalElement, LineElement, PolygonElement } from '../model/elements.ts';
import type { CrossLevelEntry, CrossLevelIndex } from '../model/crossLevel.ts';
import type { GeometryContext } from '../elements/archetypes.ts';
import {
  solveRoof, roofInputFor, triangulate, intersectConvex, subtractHoles, signedArea,
  type Plane, type P2, type RoofSolution,
} from './roofSolver.ts';
import { slabSlopeOf } from './slabSlope.ts';
import { metre } from '../annotation/geometry.ts';

/** Tables a wall top can attach to. */
export const ATTACH_TARGET_TABLES = new Set(['roof', 'slab', 'structure_slab']);

const solutionCache = new WeakMap<object, RoofSolution>();

/** Roof planes for a roof element (cached per element object). */
export function roofSolution(el: PolygonElement): RoofSolution {
  let s = solutionCache.get(el);
  if (!s) {
    s = solveRoof(roofInputFor(el.vertices, el.attrs));
    solutionCache.set(el, s);
  }
  return s;
}

/** A convex plan piece of an attach surface; elevation z = plane(x, y), absolute. */
export interface AttachPiece { poly: P2[]; plane: Plane }

const DEFAULT_SLAB_THICKNESS = 0.2;

/** The underside a wall attaches to, absolute elevations. Null for other tables. */
export function attachSurface(target: CanonicalElement, levelElevation: number): AttachPiece[] | null {
  if (target.geometry !== 'polygon' || target.vertices.length < 3) return null;
  const base = parseFloat(target.attrs.base_offset || '0') || 0;
  if (target.tableName === 'roof') {
    const sol = roofSolution(target);
    const z0 = levelElevation + base;
    return sol.pieces.map(pc => {
      const p = sol.planes[pc.plane];
      return { poly: pc.poly, plane: { a: p.a, b: p.b, c: p.c + z0 } };
    });
  }
  if (target.tableName === 'slab' || target.tableName === 'structure_slab') {
    const t = parseFloat(target.attrs.thickness || '') || DEFAULT_SLAB_THICKNESS * metre();
    const z = levelElevation + base - t;
    // A sloped floor's soffit follows its slope arrow plane.
    const sp = slabSlopeOf(target.attrs) ?? { a: 0, b: 0, c: 0 };
    return triangulate(target.vertices).map(poly => ({ poly, plane: { a: sp.a, b: sp.b, c: z + sp.c } }));
  }
  return null;
}

/** A wall's outline in plan, without its joins. */
export function wallStrip({ start, end, strokeWidth }: Pick<LineElement, 'start' | 'end' | 'strokeWidth'>): P2[] {
  const len = Math.hypot(end.x - start.x, end.y - start.y) || 1, h = Math.max(strokeWidth, 1e-3) / 2;
  const nx = (-(end.y - start.y) / len) * h, ny = ((end.x - start.x) / len) * h;
  return [{ x: start.x + nx, y: start.y + ny }, { x: start.x - nx, y: start.y - ny }, { x: end.x - nx, y: end.y - ny }, { x: end.x + nx, y: end.y + ny }];
}

/**
 * Which of the roofs and slabs that have the id a wall names its top is
 * attached to. Ids are counted per level, so several levels may have it: then
 * it is one of the wall's own level or of the level its top is on, the one
 * nearest to the wall's own top; with none there (slabs on a level of their
 * own just below the floor's), the nearest of the others less than half a
 * storey from it. What lies at or below the wall's foot is never it.
 */
export function attachTarget(
  wall: Pick<CanonicalElement, 'attrs'>, footprint: P2[], named: readonly CrossLevelEntry[],
  level: { id: string; elevation: number }, elevations: ReadonlyMap<string, number>, surfaceOf: (e: CrossLevelEntry) => AttachPiece[] | null = e => attachSurface(e.el, e.elevation),
): CrossLevelEntry | undefined {
  const all = new Map(elevations);
  const foot = level.elevation + (parseFloat(wall.attrs.base_offset || '0') || 0);
  const top = spanTop(wall.attrs, level.elevation, all) ?? foot + (parseFloat(wall.attrs.height || '0') || 3 * metre());
  const above = levelAbove(level.elevation, all.values());
  const onTop = (id: string) => (elevations.has(wall.attrs.top_level_id ?? '') ? id === wall.attrs.top_level_id : above !== undefined && elevations.get(id) === above);
  let best: CrossLevelEntry | undefined, distance = Infinity;
  let other: CrossLevelEntry | undefined, reach = Math.min(top - foot, 3 * metre()) / 2;
  for (const e of named) {
    if (!ATTACH_TARGET_TABLES.has(e.el.tableName)) continue;
    const zs = triangulate(footprint).flatMap(tri => (surfaceOf(e) ?? []).flatMap(pc => {
      const poly = intersectConvex(tri, pc.poly);
      return poly.length >= 3 && Math.abs(signedArea(poly)) > 1e-8 ? poly.map(p => pc.plane.a * p.x + pc.plane.b * p.y + pc.plane.c) : [];
    }));
    if (zs.length === 0 || Math.max(...zs) <= foot + 1e-6) continue;
    const d = Math.min(...zs.map(z => Math.abs(z - top)));
    if (named.length === 1 || e.levelId === level.id || onTop(e.levelId)) { if (d < distance) { best = e; distance = d; } }
    else if (d < reach) { other = e; reach = d; }
  }
  return best ?? other;
}

/** The roofs and slabs a wall's top can be attached to: on its level or above, of several with one id the one it would meet. */
export function attachChoices(wall: Pick<LineElement, 'attrs' | 'start' | 'end' | 'strokeWidth'>, index: CrossLevelIndex, level: { id: string; elevation: number }): CrossLevelEntry[] {
  return index.attachTargets.filter(e => {
    if (e.elevation < level.elevation - 1e-6) return false;
    const named = index.named(e.el.id);
    return named.length === 1 || attachTarget(wall, wallStrip(wall), named, level, index.elevations) === e;
  });
}

/** The surface a wall's top is attached to (`top_attach_id`). */
export function resolveTopAttach(el: CanonicalElement, ctx: GeometryContext, footprint: P2[]): AttachPiece[] | null {
  const id = el.attrs.top_attach_id;
  if (!id) return null;
  const named = ctx.memo(`attach-named:${id}`, (): CrossLevelEntry[] => {
    const local = ctx.elementById(id) ?? ctx.elementById(`${ctx.level.id}:${id}`);
    const others = (ctx.crossLevel?.named(id) ?? []).filter(e => !local || e.levelId !== ctx.level.id);
    return [...(local ? [{ el: local, levelId: ctx.level.id, elevation: ctx.levelElevation }] : []), ...others];
  });
  const surfaceOf = (e: CrossLevelEntry) => ctx.memo(`attach-top:${e.levelId}/${id}`, () => attachSurface(e.el, e.elevation));
  const target = attachTarget(el, footprint, named, { id: ctx.level.id, elevation: ctx.levelElevation }, ctx.levelElevations, surfaceOf);
  return target ? surfaceOf(target) : null;
}

/** One piece of an attached wall's footprint with the plane of its top (absolute z). */
export interface TopPiece { poly: P2[]; top: Plane }

/**
 * Split a wall footprint by the attach surface: under the surface the top
 * follows it, elsewhere the wall keeps its own top (`ownTop`, absolute).
 */
export function wallTopPieces(footprint: P2[], surface: AttachPiece[], ownTop: number): TopPiece[] {
  const own: Plane = { a: 0, b: 0, c: ownTop };
  const out: TopPiece[] = [];
  for (const tri of triangulate(footprint)) {
    for (const pc of surface) {
      const poly = intersectConvex(tri, pc.poly);
      if (poly.length >= 3 && Math.abs(signedArea(poly)) > 1e-8) out.push({ poly, top: pc.plane });
    }
    for (const rest of subtractHoles([{ poly: tri }], surface.map(pc => pc.poly))) {
      if (Math.abs(signedArea(rest.poly)) > 1e-8) out.push({ poly: rest.poly, top: own });
    }
  }
  return out;
}

/** Highest top elevation over the pieces' vertices. */
export function maxTop(pieces: TopPiece[]): number {
  let z = -Infinity;
  for (const pc of pieces) for (const p of pc.poly) z = Math.max(z, pc.top.a * p.x + pc.top.b * p.y + pc.top.c);
  return z;
}
