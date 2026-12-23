/** IfcGrid axes → grid rows; furniture → furniture boxes (when the format has the table). */
import { numberOf } from './names.js';
import type { ImportContext, OutEl } from './context.js';
import { curve } from './representation.js';
import { str } from './model.js';
import { planObb, type WorldMesh } from './geometry.js';
import { heading } from './mesh-fallback.js';
import { furnitureMass, getFurnitureFamily, resolveFurniture, type ResolvedFurniture } from '../furniture/library.js';
import { angleDeg, r3 } from './math.js';

export function convertGrid(ctx: ImportContext, id: number): number {
  const { model } = ctx;
  const g = model.line(id);
  const m = model.productMatrix(id);
  if (!g || !m) { ctx.skip(id, 'no placement'); return 0; }
  let n = 0;
  const used = new Set<string>();
  for (const axes of [g.UAxes, g.VAxes, g.WAxes]) {
    for (const ax of model.refs(axes)) {
      const c = curve(model, model.ref(ax.AxisCurve), m);
      if (!c || c.points.length < 2) continue;
      const a = c.points[0], b = c.points[c.points.length - 1];
      if (Math.hypot(b.x - a.x, b.y - a.y) < 0.01) continue;
      let tag = str(ax.AxisTag) ?? String(ctx.out.filter(e => e.table === 'grid').length + 1);
      while (used.has(tag)) tag = `${tag}'`;
      used.add(tag);
      const el = ctx.add('grid', id, 0, { number: tag, start_x: r3(a.x), start_y: r3(a.y), end_x: r3(b.x), end_y: r3(b.y) }, null);
      el.global = true;
      n++;
    }
  }
  if (n === 0) ctx.skip(id, 'no axes');
  return n;
}

const FAMILIES: [RegExp, string][] = [
  [/office.?chair|bürostuhl|drehstuhl|task.?chair/, 'office_chair'],
  [/arm.?chair|sessel/, 'armchair'],
  [/sofa|couch/, 'sofa'],
  [/chair|stuhl|seat|hocker|stool/, 'chair'],
  [/meeting|conference|besprechung|konferenz/, 'meeting_table'],
  [/dining|esstisch/, 'dining_table'],
  [/coffee|couchtisch|side.?table|beistell/, 'coffee_table'],
  [/desk|schreibtisch|workstation|arbeitsplatz/, 'desk'],
  [/table|tisch/, 'dining_table'],
  [/night.?stand|nachttisch/, 'nightstand'],
  [/bed\b|bett/, 'bed'],
  [/wardrobe|kleiderschrank|closet/, 'wardrobe'],
  [/book|regal|shelf|shelv/, 'bookshelf'],
  [/file|akten|cabinet.*file/, 'filing_cabinet'],
  [/sideboard|credenza|kommode|dresser/, 'sideboard'],
  [/reception|empfang|counter|theke/, 'reception_counter'],
  [/locker|spind/, 'locker'],
  [/wall.?cabinet|hängeschrank|oberschrank|upper.?cabinet/, 'wall_cabinet'],
  [/tall.?cabinet|hochschrank|pantry/, 'tall_cabinet'],
  [/base.?cabinet|unterschrank|kitchen|küche|casework|counter/, 'base_cabinet'],
  [/fridge|refrigerator|kühlschrank/, 'refrigerator'],
  [/stove|range|herd|oven|cooktop/, 'stove'],
  [/dishwasher|spülmaschine|geschirrspül/, 'dishwasher'],
  [/washing|washer|waschmaschine|dryer|trockner/, 'washing_machine'],
  [/partition|trennwand.*wc|toilet.?cubicle/, 'toilet_partition'],
  [/\bcar\b|auto|vehicle|fahrzeug/, 'car'],
  [/tree|baum/, 'tree'],
  [/plant|pflanze/, 'plant'],
  [/person|people|mensch|figure/, 'person'],
];

export function furnitureFamily(name: string): string {
  const n = name.toLowerCase();
  for (const [re, f] of FAMILIES) if (re.test(n)) return f;
  return 'generic_box';
}

/** [x0, x1, y0, y1, z0, z1] */
type Box = [number, number, number, number, number, number];
const emptyBox = (): Box => [Infinity, -Infinity, Infinity, -Infinity, Infinity, -Infinity];
const grow = (b: Box, axis: 0 | 1 | 2, lo: number, hi: number) => { b[axis * 2] = Math.min(b[axis * 2], lo); b[axis * 2 + 1] = Math.max(b[axis * 2 + 1], hi); };
const extent = (b: Box, axis: 0 | 1 | 2) => b[axis * 2 + 1] - b[axis * 2];

/** Bounds of a library piece in its local frame; `round`: what its round parts keep of their radius (they are written as polygons). */
function pieceBox(piece: ResolvedFurniture, round = 1): Box {
  const b = emptyBox();
  for (const m of furnitureMass(piece)) {
    const [rx, ry] = m.k === 'box' ? [m.w / 2, m.d / 2] : [m.rx * round, m.ry * round];
    grow(b, 0, m.x - rx, m.x + rx);
    grow(b, 1, m.y - ry, m.y + ry);
    if (m.k === 'sph') grow(b, 2, m.z - m.rz * round, m.z + m.rz * round); else grow(b, 2, m.z, m.z + m.h);
  }
  return b;
}

/** Bounds of a body in the frame turned by `deg`. */
function meshBox(mesh: WorldMesh, deg: number): Box {
  const a = (deg * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a), p = mesh.positions, b = emptyBox();
  for (let i = 0; i < p.length; i += 3) {
    const u = p[i] * c + p[i + 1] * s, v = p[i + 1] * c - p[i] * s;
    grow(b, 0, u, u); grow(b, 1, v, v); grow(b, 2, p[i + 2], p[i + 2]);
  }
  return b;
}

/** The library piece one of our own exports says a product was (its `BimDown_Component` set). */
function ownPiece(ctx: ImportContext, id: number): ResolvedFurniture | null {
  const own = (k: string) => ctx.model.prop(id, /^BimDown_Component$/, k);
  const family = own('Family');
  if (typeof family !== 'string' || !getFurnitureFamily(family)) return null;
  const length = (k: string) => { const v = Number(own(k)); return v > 0 ? String(v * ctx.model.scale) : undefined; };
  return resolveFurniture({
    family, variant: String(own('Variant') ?? ''), size_x: length('Width'), size_y: length('Depth'), height: length('Height'),
    mirror: String(!!ctx.model.bool(id, /^BimDown$/, 'Mirror')),
  });
}

/** Differences below this are the same size. */
const SAME_SIZE = 0.005;
/** What round parts, written as polygons, can shift the middle of a body. */
const ROUND_SHIFT = 0.03;

/**
 * Pose and size of such a piece, from its body as it is in the file now: moved,
 * turned or resized in another program since, that counts, not what our set
 * says. Null when the body is turned inside its placement: then the set does
 * not tell which side is the front.
 */
function ownPose(ctx: ImportContext, id: number, mesh: WorldMesh, piece: ResolvedFurniture) {
  const rotation = (Number(ctx.model.prop(id, /^BimDown$/, 'Rotation')) || 0) + heading(ctx, id);
  const is = meshBox(mesh, rotation), most = pieceBox(piece), least = pieceBox(piece, 0.9);
  /** Now ÷ then, per axis; 1 within what round parts lose as polygons. */
  const k = ([0, 1, 2] as const).map(a => (extent(is, a) >= extent(least, a) - SAME_SIZE && extent(is, a) <= extent(most, a) + SAME_SIZE ? 1 : extent(is, a) / extent(most, a)));
  if (k[0] !== 1 || k[1] !== 1) {
    const obb = planObb(mesh), off = obb ? Math.abs(angleDeg(obb.u) - rotation) % 90 : 0;
    if (Math.min(off, 90 - off) > 1) return null;
  }
  // The origin of the piece is not always the middle of its body
  const origin = ([0, 1] as const).map(a => (is[a * 2] + is[a * 2 + 1] - (most[a * 2] + most[a * 2 + 1]) * k[a]) / 2);
  const t = (rotation * Math.PI) / 180, c = Math.cos(t), s = Math.sin(t);
  const { w, d, h } = piece.size;
  const x = origin[0] * c - origin[1] * s, y = origin[0] * s + origin[1] * c;
  // Our exports put the placement there: exact, where round parts are not
  const m = ctx.model.productMatrix(id), exact = m && Math.hypot(m[12] - x, m[13] - y) < ROUND_SHIFT;
  return {
    x: exact ? m[12] : x, y: exact ? m[13] : y, z: is[4] - most[4] * k[2],
    rotation: Math.round((((rotation % 360) + 360) % 360) * 100) / 100, size: [w * k[0], d * k[1], h * k[2]],
  };
}

/** Furnishing element → furniture point: the piece it was in our own exports, else the nearest one by name with its box size (local +Y = back). */
export function convertFurniture(ctx: ImportContext, id: number): OutEl | null {
  const mesh = ctx.mesh(id);
  if (!mesh) { ctx.skip(id, 'no body geometry'); return null; }
  const level = ctx.levelOf(id, mesh.min.z);
  const props: Record<string, unknown> = {};
  const piece = ownPiece(ctx, id), pose = piece && ownPose(ctx, id, mesh, piece);
  if (pose) {
    if (pose.rotation) props.rotation = pose.rotation;
    const base = pose.z - ctx.elevation(level);
    if (Math.abs(base) >= 0.0005) props.base_offset = r3(base);
    return ctx.add('furniture', id, level, {
      number: numberOf(ctx, id), family: piece.family.id, variant: piece.params.variant, mirror: piece.mirror ? 'true' : undefined,
      size_x: r3(pose.size[0]), size_y: r3(pose.size[1]), height: r3(pose.size[2]),
    }, { type: 'Point', coordinates: [r3(pose.x), r3(pose.y)] }, props);
  }
  const obb = planObb(mesh);
  if (!obb) { ctx.skip(id, 'no usable geometry'); return null; }
  const label = ctx.label(id) ?? '';
  ctx.nearestPieces++;
  const rot = angleDeg(obb.u);
  if (Math.abs(rot) >= 0.05) props.rotation = Math.round(rot * 100) / 100;
  const base = mesh.min.z - ctx.elevation(level);
  if (Math.abs(base) >= 0.0005) props.base_offset = r3(base);
  return ctx.add('furniture', id, level, {
    number: numberOf(ctx, id), family: piece?.family.id ?? furnitureFamily(`${label} ${str(ctx.model.line(id)?.ObjectType) ?? ''}`), variant: piece?.params.variant,
    size_x: r3(obb.length), size_y: r3(obb.width), height: r3(mesh.max.z - mesh.min.z),
  }, { type: 'Point', coordinates: [r3(obb.center.x), r3(obb.center.y)] }, props);
}
