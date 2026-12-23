/**
 * Moved devices take the runs on their ports along, and those stay straight
 * and square. In this order, the first that works:
 *   1. a piece that shrinks to nothing on the way is taken out, and what it
 *      joined is one straight run again;
 *   2. the run gets longer or shorter, its bend or branch slides along what it joins;
 *   3. the jog of a run is laid anew, or a run without one gets one;
 *   4. the run is pulled slanted, as every run was before.
 * Nothing here knows who drew a bend: one that is in the way of the move
 * slides, and goes only when the move brings its two runs in line.
 */
import type { CanonicalElement, LineElement, Point, PointElement, SpatialLineElement } from '../model/elements.ts';
import { defaultAttrs } from '../model/defaults.ts';
import { generateId, type TakenIds } from '../model/ids.ts';
import { endZ } from '../model/mepSplit.ts';
import { isMepLineTable } from '../model/mepTopology.ts';
import { refsOf } from '../model/refs.ts';
import { parsePortRef } from '../utils/portRef.ts';
import { lengthOr, metre } from '../annotation/geometry.ts';

type Run = LineElement | SpatialLineElement;
type End = 'start' | 'end';
type Joined = { run: Run; end: End };

const other = (e: End): End => (e === 'start' ? 'end' : 'start');
const refKey = (e: End) => (e === 'start' ? 'from' : 'to');
const plus = (p: Point, d: Point, k = 1): Point => ({ x: p.x + d.x * k, y: p.y + d.y * k });
const minus = (a: Point, b: Point): Point => ({ x: a.x - b.x, y: a.y - b.y });
const dot = (a: Point, b: Point) => a.x * b.x + a.y * b.y;
const size = (d: Point) => Math.hypot(d.x, d.y);
const round = (z: number) => Math.round(z * 1e6) / 1e6;
const { compare } = new Intl.Collator('en', { numeric: true });
const byId = (a: { id: string }, b: { id: string }) => compare(a.id, b.id);
const refAt = (r: Run, e: End) => (r.attrs[refKey(e)] ?? '').trim();
/** Changes deeper into the network than this are not looked for. */
const MAX_DEPTH = 6;

export interface FollowOpts {
  taken: () => TakenIds;
  levelId: string;
  /** Stay where they are: moved already, pinned, or met by a riser of another level. */
  fixed: (id: string) => boolean;
}

/**
 * Take the runs in `on` (each on a moved device's port with its `end`) along by
 * `d`, in `elements`; returns the ids changed, made or taken out. The result
 * does not depend on the order the elements are in.
 */
export function followDevices(elements: Map<string, CanonicalElement>, moved: { id: string; end: End }[], d: Point, opts: FollowOpts): Set<string> {
  const eps = 1e-6 * metre(), least = 0.02 * metre();

  /** Still to be taken along by their own device: nothing else may move or take them out before. */
  const pending = new Set(moved.map(o => o.id));
  const fixed = (id: string) => opts.fixed(id) || pending.has(id);

  // ── What is there, with the changes being tried on top (null: taken out) ──
  let tried = new Map<string, CanonicalElement | null>();
  /** Imported runs that name their two ends the wrong way round, read the right way. */
  const turnedRound = new Map<string, Run>();
  const get = (id: string) => (tried.has(id) ? tried.get(id) ?? undefined : turnedRound.get(id) ?? elements.get(id));
  const at = new Map<string, Set<string>>();
  const list = (r: Run) => {
    for (const e of ['start', 'end'] as const) {
      const host = parsePortRef(refAt(r, e))?.hostId;
      if (host) (at.get(host) ?? at.set(host, new Set()).get(host)!).add(r.id);
    }
  };
  const hosts = new Set(moved.map(o => parsePortRef(refAt(elements.get(o.id) as Run, o.end))?.hostId));
  /** Where an end would be by its reference, before the move. */
  const placed = (ref: string): Point | null => {
    const id = parsePortRef(ref)?.hostId, el = id ? elements.get(id) : undefined;
    return el?.geometry !== 'point' ? null : hosts.has(id) ? minus(el.position, d) : el.position;
  };
  for (const el of elements.values()) {
    if (!isMepLineTable(el.tableName)) continue;
    const r = el as Run, from = placed(refAt(r, 'start')), to = placed(refAt(r, 'end')), l = size(minus(r.end, r.start));
    const far = (a: Point, b: Point) => size(minus(r.start, a)) + size(minus(r.end, b));
    if (l > least && from && to && far(from, to) - far(to, from) > l) turnedRound.set(r.id, { ...r, attrs: { ...r.attrs, from: refAt(r, 'end'), to: refAt(r, 'start') } } as Run);
    list(r);
  }
  const on = moved.map(o => (turnedRound.has(o.id) ? { ...o, end: other(o.end) } : o));
  const put = (...els: CanonicalElement[]) => { for (const el of els) { tried.set(el.id, el); if (isMepLineTable(el.tableName)) list(el as Run); } };
  /** All of `change`, or nothing of it. */
  const attempt = (change: () => boolean): boolean => {
    const kept = new Map(tried);
    if (change()) return true;
    tried = kept;
    return false;
  };
  let ids: TakenIds | null = null;
  const newId = (table: string) => generateId(table, ids ??= opts.taken());
  let named: Set<string> | null = null;
  /** Nothing but runs refers to it: a tag or dimension would be left without what it is on. */
  const unnamed = (id: string) => {
    named ??= new Set([...elements.values()].filter(el => !isMepLineTable(el.tableName)).flatMap(el => [...refsOf(el)]));
    return !named.has(id);
  };

  // ── Reading the network ──
  const runsAt = (nodeId: string, not: string): Joined[] => {
    const out: Joined[] = [];
    for (const id of at.get(nodeId) ?? []) {
      const r = id === not ? undefined : get(id) as Run | undefined;
      if (r) for (const e of ['start', 'end'] as const) if (parsePortRef(refAt(r, e))?.hostId === nodeId) out.push({ run: r, end: e });
    }
    return out.sort((a, b) => byId(a.run, b.run));
  };
  /** The fitting or accessory an end is on. */
  const nodeAt = (r: Run, e: End): PointElement | null => {
    const ref = parsePortRef(refAt(r, e)), node = ref && !ref.portName ? get(ref.hostId) : undefined;
    return node?.tableName === 'mep_node' && node.geometry === 'point' ? node : null;
  };
  /** The same when it is a fitting that may move. */
  const fitting = (r: Run, e: End) => { const n = nodeAt(r, e); return n && !n.attrs.kind && !fixed(n.id) ? n : null; };
  const upright = (r: Run) => size(minus(r.end, r.start)) <= 1e-3 * metre();
  /** From end `e` to the other one, in plan. */
  const along = (r: Run, e: End): Point => { const v = minus(r[other(e)], r[e]), l = size(v); return { x: v.x / l, y: v.y / l }; };
  const parallel = (r: Run, v: Point) => { const u = minus(r.end, r.start); return size(u) > eps && Math.abs(u.x * v.y - u.y * v.x) <= 1e-3 * size(u) * size(v); };
  const width = (r: Run) => lengthOr(r.attrs.size_x, 0.1);
  const alike = (a: Run, b: Run) => a.tableName === b.tableName && ['shape', 'size_x', 'size_y', 'system_type', 'flexible'].every(k => (a.attrs[k] ?? '') === (b.attrs[k] ?? ''));

  /** `r` goes on through its far end into `j`. */
  const inLine = (r: Run, e: End, j: Joined) => !upright(j.run) && parallel(j.run, along(r, e)) && dot(along(j.run, j.end), along(r, e)) > 0;

  // ── Changing it ──
  /** End `e` of `r` stands at `p`, on `ref`. */
  const ending = (r: Run, e: End, p: Point, z: number, ref: string): Run => ({
    ...r, [e]: p, ...(r.geometry === 'spatial_line' ? { [`${e}Z`]: z } : {}),
    attrs: { ...r.attrs, [refKey(e)]: ref, [`${e}_z`]: String(z) },
  } as Run);
  const shifted = (r: Run, e: End, d: Point): Run => ({ ...r, [e]: plus(r[e], d) } as Run);
  const pull = (r: Run, e: End, d: Point) => { put(shifted(r, e, d)); return true; };

  /** `r` with its `e` moved by `d`, straight as it was; false when what is at its other end can't give way. */
  const carry = (r: Run, e: End, d: Point, seen: Set<string>, mayPass = true): boolean => {
    if (seen.size > 2 * MAX_DEPTH || seen.has(r.id) || fixed(r.id)) return false;
    seen.add(r.id);
    const far = other(e);
    let across = d;
    if (!upright(r)) {
      const u = along(r, e), go = dot(d, u), left = size(minus(r[far], r[e])) - go;
      if (go > eps && left < least) {
        // Past its bend or branch the run comes to it from the other side, unless another run is there or its own would fold
        const node = nodeAt(r, far);
        if (!mayPass || !node || -left < least || runsAt(node.id, r.id).some(j => parallel(j.run, u))) return false;
      }
      across = plus(d, u, -go);
    }
    const aside = size(across) > eps;
    put({ ...r, [e]: plus(r[e], d), [far]: aside ? plus(r[far], across) : r[far] } as Run);
    if (!aside || !refAt(r, far)) return true;
    const node = fitting(r, far);
    if (!node || seen.has(node.id)) return false;
    seen.add(node.id);
    put({ ...node, position: plus(node.position, across) });
    const joined = runsAt(node.id, r.id);
    // A drop at the end of a branch: the branch follows it
    if (upright(r) && joined.length === 1 && !upright(joined[0].run)) return asOne(joined[0].run, joined[0].end, (run, end) => follow(run, end, across, seen.size));
    // A reducer: the run on its other side goes along as one with this one
    if (joined.length === 1 && !upright(r) && inLine(r, e, joined[0])) return carry(joined[0].run, joined[0].end, across, seen);
    return joined.every(({ run, end }) => (upright(run) || parallel(run, across))
      && carry(run, end, across, seen, !joined.some(o => o.run !== run && !upright(o.run) && parallel(o.run, across))));
  };

  const bend = (r: Run, p: Point, z: number): PointElement => {
    const id = newId('mep_node');
    return {
      id, tableName: 'mep_node', discipline: 'mep', geometry: 'point', position: p, width: 0, height: 0,
      attrs: { ...defaultAttrs('mep_node', opts.levelId), id, kind: '', system_type: r.attrs.system_type ?? '', base_offset: String(z) },
    };
  };
  /** Another piece like `r` between two points; it runs the way `r` does (`e` first). */
  const piece = (r: Run, e: End, a: Point, b: Point, z: number[], refs: string[]) => {
    const id = newId(r.tableName), blank = { ...r, id, attrs: { ...r.attrs, id, ...('number' in r.attrs ? { number: '' } : {}) } } as Run;
    put(ending(ending(blank, e, a, z[0], refs[0]), other(e), b, z[1], refs[1]));
  };

  /**
   * Where the jog of a run goes, as distances from its near end: `middle` stays
   * where it is if there is room. By less than a width two square bends are a
   * notch: those are 45° or flatter; one as flat as that already stays so.
   */
  const jogAt = (length: number, aside: number, w: number, middle: number, span: number, narrow: number): [number, number] | null => {
    const leg = Math.max(w, 0.1 * metre());
    const s = aside < narrow ? Math.max(span, 2 * w) : span > eps && span >= aside - eps ? span : 0;
    if (length < 2 * leg + s) return null;
    const m = Math.min(Math.max(middle, leg + s / 2), length - leg - s / 2);
    return [m - s / 2, m + s / 2];
  };

  /** A level run in three pieces, the middle one across to where its `e` goes. */
  const newJog = (r: Run, e: End, d: Point): boolean => {
    const far = other(e), u = along(r, e), near = plus(r[e], d), w = width(r), z0 = endZ(r, e), z1 = endZ(r, far);
    const length = dot(minus(r[far], near), u), aside = size(plus(d, u, -dot(d, u)));
    const s = aside > eps ? jogAt(length, aside, w, length / 2, 0, 2 * w) : null;
    if (!s) return false;
    const p1 = plus(near, u, s[0]), p2 = plus(r[far], u, s[1] - length), mid = size(minus(p2, p1)), total = s[0] + mid + length - s[1];
    const za = round(z0 + (z1 - z0) * s[0] / total), zb = round(z0 + (z1 - z0) * (s[0] + mid) / total);
    const n1 = bend(r, p1, za), n2 = bend(r, p2, zb);
    put(n1, n2, ending(ending(r, e, near, z0, refAt(r, e)), far, p1, za, n1.id));
    piece(r, e, p1, p2, [za, zb], [n1.id, n2.id]);
    piece(r, e, p2, r[far], [zb, z1], [n2.id, refAt(r, far)]);
    return true;
  };

  /** A drop out of a main: its tee slides along the main if it can, and a branch goes over to the device, square to the main. */
  const newBranch = (r: Run, e: End, d: Point): boolean => {
    const far = other(e), node = nodeAt(r, far), near = plus(r[e], d), w = width(r), z = round(endZ(r, far));
    if (!node) return false;
    const mains = runsAt(node.id, r.id).filter(j => !upright(j.run)), u = mains.length > 0 ? along(mains[0].run, mains[0].end) : { x: 1, y: 0 };
    const go = dot(d, u);
    if (mains.length > 0 && Math.abs(go) > eps && attempt(() => carry(r, e, { x: u.x * go, y: u.y * go }, new Set()))) {
      const slid = get(r.id) as Run, rest = plus(d, u, -go);
      return size(rest) <= eps || attempt(() => newBranch(slid, e, rest));
    }
    const p = r[far], side = go, off = size(plus(d, u, -go));
    // Not inside the main, and not back beside one that only begins here
    if (off < w || (Math.abs(side) > eps && Math.abs(side) < w) || (mains.length === 1 && side > eps)) return false;
    const n = bend(r, near, z);
    put(n, ending(ending(r, e, near, endZ(r, e), refAt(r, e)), far, near, z, n.id));
    if (Math.abs(side) <= eps) { piece(r, e, near, p, [z, z], [n.id, refAt(r, far)]); return true; }
    const corner = plus(near, u, -side), c = bend(r, corner, z);
    put(c);
    piece(r, e, near, corner, [z, z], [n.id, c.id]);
    piece(r, e, corner, p, [z, z], [c.id, refAt(r, far)]);
    return true;
  };

  /** The device came (almost) level with the run beyond its bend: a short stub stays, and that run gives way by it. */
  const keepStub = (r: Run, e: End, d: Point): boolean => {
    if (upright(r)) return false;
    const u = along(r, e), left = size(minus(r[other(e)], r[e])) - dot(d, u), node = fitting(r, other(e)), joined = node ? runsAt(node.id, r.id) : [];
    if (left <= -least || left >= least || joined.length !== 1 || upright(joined[0].run)) return false;
    const short = 1.01 * least - left, by = { x: u.x * short, y: u.y * short };
    if (!carry(r, e, minus(d, by), new Set())) return false;
    const [now, bent, on] = [get(r.id) as Run, get(node!.id) as PointElement, get(joined[0].run.id) as Run];
    put(shifted(shifted(now, 'start', by), 'end', by), { ...bent, position: plus(bent.position, by) });
    return carry(on, joined[0].end, by, new Set([r.id, bent.id]));
  };

  /** The piece beyond the plain bend at the far end of `r`. */
  const beyond = (r: Run, e: End) => {
    const node = fitting(r, other(e)), joined = node ? runsAt(node.id, r.id) : [];
    const next = joined.length === 1 && alike(r, joined[0].run) && !fixed(joined[0].run.id) ? joined[0] : null;
    return node && next ? { node, run: next.run, end: next.end } : null;
  };
  const remove = (...els: CanonicalElement[]) => { for (const el of els) tried.set(el.id, null); };

  /** The jog of a level run: `r`, a bend, a piece across, a bend, and on in the direction of `r`. */
  const jogOf = (r: Run, e: End) => {
    const b = beyond(r, e);
    if (!b || upright(b.run)) return null;
    const c = beyond(b.run, b.end), u = along(r, e);
    if (!c || upright(c.run) || !parallel(c.run, u) || dot(along(c.run, c.end), u) < 0) return null;
    const v = minus(c.node.position, b.node.position), span = dot(v, u), across = plus(v, u, -span);
    return span < -eps ? null : { b, c, u, span, across };
  };

  /** The part of `d` that brings the two sides of a jog in line, when `d` gets there and nothing is lost with its pieces. */
  const closes = ({ b, c, u, across }: NonNullable<ReturnType<typeof jogOf>>, d: Point): Point | null => {
    const off = size(across), side = plus(d, u, -dot(d, u));
    return off > eps && dot(side, across) / off >= off - eps && [b.run, b.node, c.run, c.node].every(x => unnamed(x.id)) ? across : null;
  };

  /** A piece that mostly goes up or down, pulled slanted. */
  const slantedDrop = (r: Run) => { const l = size(minus(r.end, r.start)); return !upright(r) && Math.abs(endZ(r, 'start') - endZ(r, 'end')) > Math.max(0.05 * l, 0.02 * metre()); };
  const cross = (a: Point, b: Point) => a.x * b.y - a.y * b.x;
  const quarter = (u: Point): Point => ({ x: -u.y, y: u.x });
  /** What the device at an end of a run is turned to. */
  const turned = (r: Run): Point[] => (['start', 'end'] as const).flatMap(k => {
    const ref = parsePortRef(refAt(r, k)), host = ref?.portName ? get(ref.hostId) : undefined, a = ((parseFloat(host?.attrs.rotation ?? '') || 0) * Math.PI) / 180;
    return host ? [{ x: Math.cos(a), y: Math.sin(a) }, { x: -Math.sin(a), y: Math.cos(a) }] : [];
  });
  /** Which way a level run goes when it is square: across what it joins; over a slanted jog, the way it goes on after it. */
  const ways = (r: Run, e: End): Point[] => {
    const level = (id: string, not: string) => runsAt(id, not).filter(j => !upright(j.run)).map(j => ({ ...j, u: along(j.run, j.end) }));
    const node = nodeAt(r, other(e)), joined = node ? level(node.id, r.id) : [];
    const next = joined.length === 1 ? nodeAt(joined[0].run, other(joined[0].end)) : null;
    const over = next ? level(next.id, joined[0].run.id).filter(o => Math.min(Math.abs(cross(o.u, joined[0].u)), Math.abs(dot(o.u, joined[0].u))) > 0.01) : [];
    if (over.length > 0) return over.map(o => o.u);
    return joined.map(j => quarter(j.u));
  };
  /** Square to the device it is on or to a run near by; a drop: upright. */
  const isSquare = (r: Run, e: End): boolean => {
    if (upright(r)) return true;
    if (slantedDrop(r)) return false;
    const v = minus(r.end, r.start), slack = Math.min(0.002 * metre(), 0.01 * size(v)), all = [...ways(r, e), ...turned(r)];
    return all.length === 0 || all.some(u => Math.min(Math.abs(cross(v, u)), Math.abs(dot(v, u))) <= slack);
  };
  /** The parts of `d` at which a pulled (slanted) run is square again, the first one first. */
  const untilSquare = (r: Run, e: End, d: Point): number[] => {
    const v = minus(r[e], r[other(e)]), to = plus(v, d);
    if (slantedDrop(r)) return size(to) <= eps ? [1] : dot(to, v) <= 0 ? [dot(v, v) / (dot(v, v) - dot(to, v))] : [];
    const all = ways(r, e);
    return (all.length > 0 ? all : turned(r)).flatMap(u => {
      const now = cross(v, u), then = cross(to, u);
      return Math.abs(then) <= eps ? [1] : now * then < 0 ? [now / (now - then)] : [];
    }).sort((a, b) => a - b);
  };

  /** `change` for a run up to a reducer (or a joint in line) and what goes on behind it, as if they were one; the reducer stays as far from the device. */
  const asOne = (r: Run, e: End, change: (whole: Run, end: End) => boolean): boolean => {
    const joint = upright(r) ? null : fitting(r, other(e)), on = joint ? runsAt(joint.id, r.id) : [];
    if (!joint || on.length !== 1 || fixed(on[0].run.id) || !inLine(r, e, on[0]) || jogOf(r, e)) return change(r, e);
    const { run: rest, end } = on[0];
    remove(r, joint);
    const whole = ending(rest, end, r[e], endZ(r, e), refAt(r, e));
    put(whole);
    if (!asOne(whole, end, change)) return false;
    const now = get(rest.id) as Run | undefined;
    if (!now) return false;
    const v = minus(now[other(end)], now[end]), l = size(v), own = Math.min(size(minus(r.end, r.start)), Math.max(l - 0.1 * metre(), l / 2));
    if (l < least) return false;
    const p = plus(now[end], v, own / l), z = round(endZ(now, end) + ((endZ(now, other(end)) - endZ(now, end)) * own) / l);
    put({ ...joint, position: p, attrs: { ...joint.attrs, base_offset: String(z) } },
      ending(ending(r, e, now[end], endZ(now, end), refAt(r, e)), other(e), p, z, refAt(r, other(e))), ending(now, end, p, z, refAt(rest, end)));
    return true;
  };

  /** `r` after its `e` moved by `d`, by the rules at the top but the last. */
  const follow = (r: Run, e: End, d: Point, depth = 0, pulled = false): boolean => {
    if (size(d) <= eps) return true;
    if (depth > 2 * MAX_DEPTH || fixed(r.id)) return false;
    const far = other(e), w = width(r);
    const goOn = (next: Run, done: Point) => { put(next); return follow(next, e, minus(d, done), depth + 1, pulled || !isSquare(r, e)); };

    if (!isSquare(r, e)) {
      return untilSquare(r, e, d).some(part => {
        const done = part === 1 ? d : { x: d.x * part, y: d.y * part }, back = shifted(r, e, done);
        return attempt(() => (slantedDrop(r) ? goOn({ ...r, [e]: r[far] } as Run, minus(r[far], r[e])) : goOn(back, done)));
      }) || attempt(() => {
        // A drop pulled away from a jog: from under its bend again
        const b = slantedDrop(r) ? beyond(r, e) : null, off = minus(r[far], r[e]);
        return !!b && !upright(b.run) && !!jogOf(b.run, b.end) && goOn({ ...r, [e]: r[far] } as Run, off);
      }) || pull(r, e, d);
    }
    if (upright(r)) {
      const b = beyond(r, e), jog = b && !upright(b.run) ? jogOf(b.run, b.end) : null, shut = jog && closes(jog, d);
      // The jog of its branch closes on the way: on from there
      if (shut && size(minus(d, shut)) > eps && attempt(() => follow(r, e, shut, depth + 1) && follow(get(r.id) as Run, e, minus(d, shut), depth + 1))) return true;
      const to = b && !upright(b.run) ? nodeAt(b.run, other(b.end)) : null;
      if (b && to) {
        const u = along(b.run, b.end), left = size(minus(b.run[other(b.end)], b.run[b.end])) - dot(d, u);
        // Past a bend it only comes to it from the other side, but for a corner on the way to a main beside it
        const on = runsAt(to.id, b.run.id).filter(j => !upright(j.run)), next = on.length === 1 ? nodeAt(on[0].run, other(on[0].end)) : null;
        const goes = left <= eps && left >= -eps || on.length !== 1 || (!!next && !jogOf(b.run, b.end) && runsAt(next.id, on[0].run.id).some(j => parallel(j.run, u)));
        if (left < least && dot(d, u) > eps && goes && unnamed(b.run.id) && unnamed(b.node.id)) {
          // The branch is gone: the drop is right under what it led to
          const p = b.run[other(b.end)], done = minus(p, r[far]);
          if (attempt(() => { remove(b.run, b.node); return goOn(ending({ ...r, [e]: plus(r[e], done) } as Run, far, p, endZ(b.run, other(b.end)), refAt(b.run, other(b.end))), done); })) return true;
        }
      }
      return attempt(() => carry(r, e, d, new Set())) || attempt(() => !b && newBranch(r, e, d));
    }
    const jog = jogOf(r, e);
    if (jog) {
      const { b, c, u, span, across } = jog, shut = closes(jog, d), cFar = other(c.end);
      if (shut && attempt(() => {
        remove(b.run, b.node, c.run, c.node);
        return goOn(ending(shifted(r, e, shut), far, c.run[cFar], endZ(c.run, cFar), refAt(c.run, cFar)), shut);
      })) return true;
      const near = plus(r[e], d), end = c.run[cFar], length = dot(minus(end, near), u), aside = size(minus(end, plus(near, u, length)));
      const same = Math.abs(aside - size(across)) <= eps;
      if ((same || (span <= eps && aside >= w)) && attempt(() => carry(r, e, d, new Set(), false))) return true;
      const s = jogAt(length, aside, w, (dot(minus(b.node.position, near), u) + dot(minus(c.node.position, near), u)) / 2, span, w);
      return !!s && layJog(r, e, jog, near, end, s);
    }
    return attempt(() => carry(r, e, d, new Set())) || (!pulled && attempt(() => newJog(r, e, d)));
  };
  const layJog = (r: Run, e: End, { b, c, u }: NonNullable<ReturnType<typeof jogOf>>, near: Point, end: Point, [s1, s2]: [number, number]): boolean => {
    const length = dot(minus(end, near), u), p1 = plus(near, u, s1), p2 = plus(end, u, s2 - length);
    put({ ...b.node, position: p1 }, { ...c.node, position: p2 },
      { ...r, [e]: near, [other(e)]: p1 } as Run, { ...b.run, [b.end]: p1, [other(b.end)]: p2 } as Run, { ...c.run, [c.end]: p2 } as Run);
    return true;
  };

  // ── No duct may end up on top of another ──
  /** Two pieces on one line, as the check of the network sees it (duplicateSegments, cli/src/mep/check.ts). */
  const overlap = (a: Run, b: Run): boolean => {
    if (a.tableName !== b.tableName) return false;
    const tol = 0.01 * metre(), ends = (r: Run) => (['start', 'end'] as const).map(e => [r[e].x, r[e].y, endZ(r, e)]);
    const on = ([p, q]: number[][], other: number[][]) => {
      const v = p.map((x, i) => q[i] - x), l = Math.hypot(...v);
      const at = other.map(o => { const t = v.reduce((sum, x, i) => sum + (x * (o[i] - p[i])) / l, 0); return { t, off: Math.hypot(...p.map((x, i) => o[i] - x - (v[i] * t) / l)) }; });
      return l > tol && at.every(x => x.off <= tol) && Math.min(l, Math.max(at[0].t, at[1].t)) - Math.max(0, Math.min(at[0].t, at[1].t)) > tol;
    };
    return on(ends(a), ends(b)) || on(ends(b), ends(a));
  };
  const sound = (): boolean => {
    const changed = [...tried.values()].filter((el): el is Run => !!el && isMepLineTable(el.tableName));
    if (changed.some(r => Math.hypot(size(minus(r.end, r.start)), endZ(r, 'end') - endZ(r, 'start')) < 0.01 * metre())) return false;
    const rest = [...elements.values()].filter(el => isMepLineTable(el.tableName) && !tried.has(el.id)) as Run[];
    return changed.every((r, i) => [...changed.slice(i + 1), ...rest].every(o => {
      if (!overlap(r, o)) return true;
      const a = elements.get(r.id) as Run | undefined, b = elements.get(o.id) as Run | undefined;
      return !!a && !!b && overlap(a, b);
    }));
  };

  const touched = new Set<string>();
  const commit = () => {
    for (const [id, el] of tried) { touched.add(id); if (el) elements.set(id, el); else elements.delete(id); turnedRound.delete(id); }
    tried = new Map();
  };
  let waiting = on.map(o => ({ ...o })).sort(byId);
  const run = (o: { id: string }) => get(o.id) as Run | undefined;
  /** One of them, with the others left where they are; it waits on when that fails. */
  const take = (o: { id: string }, change: () => boolean): boolean => {
    pending.delete(o.id);
    const done = attempt(change);
    if (done) commit(); else pending.add(o.id);
    return done;
  };
  while (waiting.length > 0) {
    // First all that only slide, as long as there are any: two tees on one main make room for each other
    const held = waiting.filter(o => !take(o, () => {
      const r = run(o)!;
      if (r.attrs.flexible === 'true') return pull(r, o.end, d);
      return waiting.length > 1 && isSquare(r, o.end) && !jogOf(r, o.end) && !(upright(r) && beyond(r, o.end)) && asOne(r, o.end, (one, end) => carry(one, end, d, new Set())) && sound();
    }));
    if (held.length === waiting.length || held.length === 1) {
      const o = held.shift()!;
      take(o, () => {
        const r = run(o)!, tries = [follow, pull, keepStub].map(way => () => asOne(r, o.end, (one, end) => way(one, end, d)));
        return tries.some(way => attempt(() => way() && sound())) || attempt(tries[1]) || pull(r, o.end, d);
      });
    }
    waiting = held;
  }
  return touched;
}
