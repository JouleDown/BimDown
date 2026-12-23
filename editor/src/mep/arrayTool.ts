/**
 * Array placement for terminals (sprinkler heads, lights, diffusers): two
 * clicks span a rectangle, the selected template is laid out on a grid at
 * the toolbar spacing (equal spacing, half a bay from the edges). With
 * "Pipe" on (sprinklers), branch lines, a cross main and drops to every head
 * are routed too, so the grid comes out connected.
 */
import type { CanonicalElement, Point, SpatialLineElement } from '../model/elements.ts';
import type { ToolContext, ToolStateSnapshot } from '../tools/types.ts';
import { drawSnap } from '../tools/drawSnap.ts';
import { resolveNextLevelId } from '../tools/levelUtil.ts';
import { generateId, type TakenIds } from '../model/ids.ts';
import { takenIds } from '../model/takenIds.ts';
import { defaultAttrs } from '../model/defaults.ts';
import { getStarter, materializeStarter, starterBaseOffset, type EquipmentStarter } from '../elements/equipment_starters.ts';
import { metre, lengthOr } from '../annotation/geometry.ts';

export const SPACING_KEY = '__spacing';
export const ARRAY_PIPE_KEY = '__array_pipe';
const STARTER_KEY = '__starter_key';

export interface ArrayLayout { xs: number[]; ys: number[] }

/** Grid positions inside [x0,x1]×[y0,y1] at most `spacing` apart, half a bay from the edges. */
export function arrayLayout(x0: number, y0: number, x1: number, y1: number, spacing: number): ArrayLayout {
  const axis = (a: number, b: number) => {
    const lo = Math.min(a, b), hi = Math.max(a, b);
    const n = Math.max(1, Math.ceil((hi - lo) / Math.max(spacing, 0.3 * metre()) - 1e-9));
    const step = (hi - lo) / n;
    return Array.from({ length: n }, (_, i) => lo + step * (i + 0.5));
  };
  return { xs: axis(x0, x1), ys: axis(y0, y1) };
}

interface ArrayOpts {
  starter: EquipmentStarter;
  levelId: string;
  baseOffset: string;
  withPipe: boolean;
  /** Turn of each device, degrees. */
  rotation?: number;
  /** The project's mep_system codes (ports take the project's spelling). */
  projectCodes?: readonly string[];
  /** Branch / main / drop pipe sizes and height above the heads. */
  pipe?: { branch: number; main: number; drop: number; rise: number; system: string };
}

/** Terminals (+ connectors) and, optionally, the pipework feeding them. */
export function buildArray(layout: ArrayLayout, opts: ArrayOpts, existingIds: TakenIds): CanonicalElement[] {
  const out: CanonicalElement[] = [];
  const heads: { x: number; y: number; ref: string; z: number }[] = [];
  const port = opts.starter.ports[0];
  for (const y of layout.ys) {
    for (const x of layout.xs) {
      const els = materializeStarter(opts.starter, { x, y }, opts.levelId, existingIds, opts.rotation, opts.baseOffset, opts.projectCodes);
      out.push(...els);
      const host = els[0];
      if (port) heads.push({ x, y, ref: `${host.id}:${port.name}`, z: (parseFloat(host.attrs.base_offset || '0') || 0) + port.offset[2] });
    }
  }
  if (!opts.withPipe || !port || !opts.pipe || heads.length === 0) return out;
  const p = opts.pipe;
  const zPipe = Math.max(...heads.map(h => h.z)) + p.rise;
  const pipeEl = (a: { x: number; y: number }, za: number, b: { x: number; y: number }, zb: number, size: number, to?: string): SpatialLineElement => {
    const id = generateId('pipe', existingIds);
    existingIds.add(id);
    const attrs: Record<string, string> = {
      ...defaultAttrs('pipe', opts.levelId), id, shape: 'round', size_x: String(size), size_y: String(size),
      system_type: p.system, start_z: String(za), end_z: String(zb),
    };
    if (to) attrs.to = to;
    return { id, tableName: 'pipe', discipline: 'mep', geometry: 'spatial_line', start: a, end: b, startZ: za, endZ: zb, strokeWidth: size, attrs };
  };
  const step = layout.xs.length > 1 ? layout.xs[1] - layout.xs[0] : 3 * metre();
  const xMain = layout.xs[0] - step / 2;
  // Drops: branch height down to each head's inlet.
  for (const h of heads) out.push(pipeEl({ x: h.x, y: h.y }, zPipe, { x: h.x, y: h.y }, h.z, p.drop, h.ref));
  // Branch lines along x, split at every head (tees come from the bonding pass).
  for (const y of layout.ys) {
    const xs = [xMain, ...layout.xs];
    for (let i = 0; i + 1 < xs.length; i++) out.push(pipeEl({ x: xs[i], y }, zPipe, { x: xs[i + 1], y }, zPipe, p.branch));
  }
  // Cross main along y, with a feed stub past the first branch.
  const ys = [layout.ys[0] - Math.min(metre(), step / 2), ...layout.ys];
  for (let i = 0; i + 1 < ys.length; i++) out.push(pipeEl({ x: xMain, y: ys[i] }, zPipe, { x: xMain, y: ys[i + 1] }, zPipe, p.main));
  return out;
}

/** Only sprinklers have their pipework laid with them. */
export const pipesHeads = (starter: EquipmentStarter | null) => starter?.type_enum === 'sprinkler_head';

/** The devices of the box `a` … `b`, with their pipework. */
function arrayBetween(state: Omit<ToolStateSnapshot, 'transform'>, a: Point, b: Point): { layout: ArrayLayout; elements: CanonicalElement[] } {
  const da = state.drawingAttrs;
  const starter = getStarter(da[STARTER_KEY]) ?? getStarter('sprinkler_pendent');
  if (!starter) return { layout: { xs: [], ys: [] }, elements: [] };
  const spacing = lengthOr(da[SPACING_KEY], 3);
  const layout = arrayLayout(a.x, a.y, b.x, b.y, spacing);
  const ids = takenIds(state);
  const withPipe = pipesHeads(starter) && da[ARRAY_PIPE_KEY] !== 'false';
  const elements = buildArray(layout, {
    starter, rotation: parseFloat(da.rotation ?? '') || undefined, levelId: resolveNextLevelId(state), baseOffset: starterBaseOffset(starter, da.base_offset), withPipe,
    pipe: { branch: 0.032 * metre(), main: 0.05 * metre(), drop: 0.025 * metre(), rise: 0.35 * metre(), system: 'FP' },
    projectCodes: state.project?.mepSystems.map(s => s.system_type),
  }, ids);
  return { layout, elements };
}

/** More devices than this are drawn as dots until the click. */
const PREVIEW_MAX = 150;

/** What the second click at `b` creates; undefined: too much to draw at every move. */
export function arrayPreview(state: Omit<ToolStateSnapshot, 'transform'>, a: Point, b: Point): CanonicalElement[] | undefined {
  if (Math.abs(b.x - a.x) < 1e-6 || Math.abs(b.y - a.y) < 1e-6) return [];
  const { elements } = arrayBetween(state, a, b);
  return elements.filter(el => el.tableName === 'terminal').length <= PREVIEW_MAX ? elements : undefined;
}

export function arrayPointerDown(ctx: ToolContext, e: React.PointerEvent): void {
  if (e.button !== 0) return;
  const state = ctx.getState();
  const snap = drawSnap(ctx, e, { anchor: state.drawingState?.points[0], box: true });
  if (!snap) return;
  const pt = snap.point;
  const points = state.drawingState?.points ?? [];
  if (points.length === 0) {
    ctx.dispatch({ type: 'SET_DRAWING_STATE', state: { points: [pt], cursor: pt } });
    return;
  }
  const { layout, elements } = arrayBetween(state, points[0], pt);
  if (!elements.length) return;
  ctx.dispatch({ type: 'CREATE_ELEMENTS', elements, description: `Array ${layout.xs.length}×${layout.ys.length}`, selectPrimary: false });
  ctx.dispatch({ type: 'SET_DRAWING_STATE', state: { points: [], cursor: null } });
  ctx.setSnap(null);
}

export function arrayPointerMove(ctx: ToolContext, e: React.PointerEvent): void {
  const state = ctx.getState();
  const snap = drawSnap(ctx, e, { anchor: state.drawingState?.points[0], box: true });
  if (!snap) return;
  const a = state.drawingState?.points[0];
  ctx.dispatch({ type: 'SET_DRAWING_STATE', state: {
    points: a ? [a] : [], cursor: snap.point, preview: a ? arrayPreview(state, a, snap.point) : [],
  } });
  ctx.setSnap(snap);
}
