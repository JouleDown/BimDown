/**
 * A moved device takes the runs on its ports along, and they stay straight and
 * square: the run gets longer or shorter, its bend or branch slides along what
 * it joins, and where neither can give the run gets an offset (two bends).
 * With no room for one it is pulled slanted, as every run was before.
 */
import type { CanonicalElement, LineElement, Point, PointElement, SpatialLineElement } from '../model/elements.ts';
import { defaultAttrs } from '../model/defaults.ts';
import { generateId, type TakenIds } from '../model/ids.ts';
import { endZ } from '../model/mepSplit.ts';
import { isMepLineTable } from '../model/mepTopology.ts';
import { parsePortRef } from '../utils/portRef.ts';
import { lengthOr, metre } from '../annotation/geometry.ts';

type Run = LineElement | SpatialLineElement;
type End = 'start' | 'end';
type Patch = Map<string, CanonicalElement>;

const other = (e: End): End => (e === 'start' ? 'end' : 'start');
const refKey = (e: End) => (e === 'start' ? 'from' : 'to');
const plus = (p: Point, d: Point, k = 1): Point => ({ x: p.x + d.x * k, y: p.y + d.y * k });
const size = (d: Point) => Math.hypot(d.x, d.y);
/** Bends deeper into the network than this are left alone. */
const MAX_DEPTH = 6;

export interface FollowOpts {
  taken: () => TakenIds;
  levelId: string;
  /** Stay where they are: moved already, pinned, or met by a riser of another level. */
  fixed: (id: string) => boolean;
}

/** The runs on a moved device's port, after its `end` moved by `d`. */
export function followDevice(elements: ReadonlyMap<string, CanonicalElement>, run: Run, end: End, d: Point, opts: FollowOpts): Patch {
  const eps = 1e-6 * metre();
  const slanted = (): Patch => new Map([[run.id, { ...run, [end]: plus(run[end], d) } as Run]]);
  if (run.attrs.flexible === 'true') return slanted();

  let ids: TakenIds | null = null;
  const newId = (table: string) => {
    ids ??= opts.taken();
    const id = generateId(table, ids);
    ids.add(id);
    return id;
  };
  const runsAt = (nodeId: string, not: string): { run: Run; end: End }[] => {
    const out: { run: Run; end: End }[] = [];
    for (const el of elements.values()) {
      if (el.id === not || !isMepLineTable(el.tableName)) continue;
      for (const e of ['start', 'end'] as const) if (parsePortRef(el.attrs[refKey(e)])?.hostId === nodeId) out.push({ run: el as Run, end: e });
    }
    return out;
  };
  /** The fitting at an end, when it may move. */
  const fitting = (r: Run, e: End): PointElement | null => {
    const ref = parsePortRef(r.attrs[refKey(e)]);
    const node = ref && !ref.portName ? elements.get(ref.hostId) : undefined;
    return node?.tableName === 'mep_node' && node.geometry === 'point' && !node.attrs.kind && !opts.fixed(node.id) ? node : null;
  };
  const parallel = (r: Run, v: Point) => {
    const u = { x: r.end.x - r.start.x, y: r.end.y - r.start.y };
    return size(u) > eps && Math.abs(u.x * v.y - u.y * v.x) <= 1e-3 * size(u) * size(v);
  };
  const upright = (r: Run) => Math.hypot(r.end.x - r.start.x, r.end.y - r.start.y) <= 1e-3 * metre();
  const minLength = (r: Run) => Math.max(0.05 * metre(), lengthOr(r.attrs.size_x, 0.1));

  /** `r` with its `e` moved by `d`, straight as it was; null when what is at its other end can't give way. */
  const carry = (r: Run, e: End, d: Point, depth: number): Patch | null => {
    if (depth > MAX_DEPTH || opts.fixed(r.id)) return null;
    const far = other(e);
    let across = d;
    if (!upright(r)) {
      const len = Math.hypot(r[far].x - r[e].x, r[far].y - r[e].y);
      const u = { x: (r[far].x - r[e].x) / len, y: (r[far].y - r[e].y) / len };
      const along = d.x * u.x + d.y * u.y;
      if (along > eps && len - along < minLength(r)) {
        // Past its bend or branch the run comes to it from the other side, unless another run is there
        const node = parsePortRef(r.attrs[refKey(far)]);
        const crosses = !!node && !node.portName && elements.get(node.hostId)?.tableName === 'mep_node' && runsAt(node.hostId, r.id).every(j => !parallel(j.run, u));
        if (!crosses || along - len < minLength(r)) return null;
      }
      across = plus(d, u, -along);
    }
    const out: Patch = new Map([[r.id, { ...r, [e]: plus(r[e], d), [far]: size(across) > eps ? plus(r[far], across) : r[far] } as Run]]);
    if (size(across) <= eps || !(r.attrs[refKey(far)] ?? '').trim()) return out;
    const node = fitting(r, far);
    if (!node) return null;
    out.set(node.id, { ...node, position: plus(node.position, across) });
    const joined = runsAt(node.id, r.id);
    for (const j of joined) {
      const gives = parallel(j.run, across) || upright(j.run) ? carry(j.run, j.end, across, depth + 1)
        // A drop at the end of a branch: the branch follows it
        : upright(r) && joined.length === 1 ? move(j.run, j.end, across, depth + 1) : null;
      if (!gives) return null;
      for (const [id, el] of gives) { if (out.has(id)) return null; out.set(id, el); }
    }
    return out;
  };

  const piece = (r: Run, own: boolean, a: Point, za: number, b: Point, zb: number, from: string, to: string): Run => {
    const id = own ? r.id : newId(r.tableName);
    return {
      ...r, id, start: a, end: b, ...(r.geometry === 'spatial_line' ? { startZ: za, endZ: zb } : {}),
      attrs: { ...r.attrs, id, from, to, start_z: String(za), end_z: String(zb), ...(own || !('number' in r.attrs) ? {} : { number: '' }) },
    } as Run;
  };
  const bend = (r: Run, at: Point, z: number): PointElement => {
    const id = newId('mep_node');
    return {
      id, tableName: 'mep_node', discipline: 'mep', geometry: 'point', position: at, width: 0, height: 0,
      attrs: { ...defaultAttrs('mep_node', opts.levelId), id, kind: '', system_type: r.attrs.system_type ?? '', base_offset: String(z) },
    };
  };
  const round = (z: number) => Math.round(z * 1e6) / 1e6;

  /** `r` in three pieces, the middle one across to where its `e` went. */
  const offset = (r: Run, e: End, d: Point): Patch | null => {
    if (opts.fixed(r.id)) return null;
    const far = other(e), near = plus(r[e], d), zNear = endZ(r, e), zFar = endZ(r, far), w = lengthOr(r.attrs.size_x, 0.1);
    const out: Patch = new Map();
    const add = (...els: CanonicalElement[]) => { for (const el of els) out.set(el.id, el); return out; };
    const refs = { near: r.attrs[refKey(e)] ?? '', far: r.attrs[refKey(far)] ?? '' };
    /** Pieces run the way `r` did. */
    const lay = (own: boolean, a: Point, za: number, b: Point, zb: number, ra: string, rb: string) =>
      (e === 'start' ? piece(r, own, a, za, b, zb, ra, rb) : piece(r, own, b, zb, a, za, rb, ra));
    if (upright(r)) {
      // A drop out of a main: its tee stays (or slides along the main), and a branch goes over to the device
      const node = fitting(r, far) ?? elements.get(parsePortRef(refs.far)?.hostId ?? '');
      if (node?.tableName !== 'mep_node') return null;
      const joined = runsAt(node.id, r.id), first = joined.find(j => !upright(j.run)), main = first?.run;
      let slide: Point = { x: 0, y: 0 }, u: Point = { x: 1, y: 0 };
      if (main) {
        const len = Math.hypot(main.end.x - main.start.x, main.end.y - main.start.y);
        u = { x: (main.end.x - main.start.x) / len, y: (main.end.y - main.start.y) / len };
        slide = { x: u.x * (d.x * u.x + d.y * u.y), y: u.y * (d.x * u.x + d.y * u.y) };
      }
      const slid = size(slide) > eps ? carry(r, e, slide, 0) : new Map();
      if (!slid) slide = { x: 0, y: 0 };
      const at = plus(r[far], slide);
      if (Math.hypot(near.x - at.x, near.y - at.y) < w) return null;
      // Where the main only begins here, a branch back along it would be a loop
      if (first && joined.length === 1) {
        const ahead = first.run[other(first.end)], here = first.run[first.end];
        if (!slid && (near.x - at.x) * (ahead.x - here.x) + (near.y - at.y) * (ahead.y - here.y) > eps) return null;
      }
      for (const el of slid?.values() ?? []) add(el);
      const n = bend(r, near, round(zFar));
      add(n, lay(true, near, zNear, near, zFar, refs.near, n.id));
      // Square to the main first, then along it, where both legs are long enough
      const along = (near.x - at.x) * u.x + (near.y - at.y) * u.y, corner = plus(near, u, -along);
      if (Math.abs(along) < w || Math.hypot(corner.x - at.x, corner.y - at.y) < w) return add(lay(false, near, zFar, at, zFar, n.id, refs.far));
      const c = bend(r, corner, round(zFar));
      return add(c, lay(false, near, zFar, corner, zFar, n.id, c.id), lay(false, corner, zFar, at, zFar, c.id, refs.far));
    }
    const len = Math.hypot(r[far].x - r[e].x, r[far].y - r[e].y);
    const u = { x: (r[far].x - r[e].x) / len, y: (r[far].y - r[e].y) / len };
    const left = len - (d.x * u.x + d.y * u.y), aside = size(plus(d, u, -(d.x * u.x + d.y * u.y)));
    // By less than two widths there is no room for two square bends: they are 45° or flatter
    const span = aside >= 2 * w ? 0 : 2 * w, leg = (left - span) / 2;
    if (leg < Math.max(w, 0.1 * metre())) return null;
    const p1 = plus(near, u, leg), p2 = plus(r[far], u, -leg);
    const zAt = (s: number) => round(zNear + (zFar - zNear) * s), total = 2 * leg + Math.hypot(p2.x - p1.x, p2.y - p1.y);
    const z1 = zAt(leg / total), z2 = zAt(1 - leg / total);
    const n1 = bend(r, p1, z1), n2 = bend(r, p2, z2);
    return add(n1, n2, lay(true, near, zNear, p1, z1, refs.near, n1.id), lay(false, p1, z1, p2, z2, n1.id, n2.id), lay(false, p2, z2, r[far], zFar, n2.id, refs.far));
  };
  const move = (r: Run, e: End, d: Point, depth: number): Patch | null => carry(r, e, d, depth) ?? offset(r, e, d);

  return move(run, end, d, 0) ?? slanted();
}
