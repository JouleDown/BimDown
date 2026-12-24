/**
 * Moved devices take the runs on their ports along. Runs that are square stay
 * so, by three rules; every other one is stretched to its device and ends up
 * slanted, as runs on moved fittings do.
 *   1. The run gets longer or shorter, and its bend or tee slides along what it
 *      joins. Nothing else moves, and every end keeps its place on its fitting.
 *   2. Where nothing can slide (a device or a main at the other end) the run
 *      gets a jog, a drop a branch over to its main.
 *   3. A piece that slides away to nothing goes, and two runs left in one line
 *      are one again, if they have the same data.
 * A move back is the same rules the other way: what they changed is as it was.
 */
import type { CanonicalElement, LineElement, Point, PointElement, SpatialLineElement } from '../model/elements.ts';
import { defaultAttrs } from '../model/defaults.ts';
import { generateId, type TakenIds } from '../model/ids.ts';
import { endZ } from '../model/mepSplit.ts';
import { isMepLineTable } from '../model/mepTopology.ts';
import { refsOf } from '../model/refs.ts';
import { gatherConnectorSnapPoints } from '../utils/connectorSnap.ts';
import { parsePortRef } from '../utils/portRef.ts';
import { lengthOr, metre } from '../annotation/geometry.ts';

type Run = LineElement | SpatialLineElement;
type End = 'start' | 'end';
type Joined = { run: Run; end: End };

const ENDS = ['start', 'end'] as const;
const other = (e: End): End => (e === 'start' ? 'end' : 'start');
const refKey = (e: End) => (e === 'start' ? 'from' : 'to');
const refAt = (r: Run, e: End) => (r.attrs[refKey(e)] ?? '').trim();
const plus = (p: Point, d: Point, k = 1): Point => ({ x: p.x + d.x * k, y: p.y + d.y * k });
const minus = (a: Point, b: Point): Point => ({ x: a.x - b.x, y: a.y - b.y });
const dot = (a: Point, b: Point) => a.x * b.x + a.y * b.y;
const cross = (a: Point, b: Point) => a.x * b.y - a.y * b.x;
const size = (d: Point) => Math.hypot(d.x, d.y);
const NONE: Point = { x: 0, y: 0 };
const { compare } = new Intl.Collator('en', { numeric: true });
/** What says where a run is, not what it is. */
const PLACE = new Set(['id', 'from', 'to', 'start_z', 'end_z']);

export interface FollowOpts {
  taken: () => TakenIds;
  levelId: string;
  /** Stay where they are: moved already, pinned, or met by a riser of another level. */
  fixed: (id: string) => boolean;
}

/**
 * Take the runs in `on` (each with its `end` on a moved device) along by `d`.
 * `before` is the level as it was, `elements` the same with the devices moved;
 * that one is changed. Returns the ids changed, made or taken out, whatever
 * the order of the elements.
 */
export function followDevices(before: ReadonlyMap<string, CanonicalElement>, elements: Map<string, CanonicalElement>, on: { id: string; end: End }[], d: Point, opts: FollowOpts): Set<string> {
  const eps = 1e-6 * metre(), mm = 1e-3 * metre(), least = 0.02 * metre();
  const touched = new Set<string>();
  const set = (el: CanonicalElement) => { elements.set(el.id, el); touched.add(el.id); };
  const remove = (id: string) => { elements.delete(id); touched.add(id); };

  /** The runs on the devices. */
  const own = new Set(on.map(o => o.id));

  // ── Reading the network ──
  const runs = [...before.values()].filter((el): el is Run => isMepLineTable(el.tableName));
  const at = new Map<string, Set<string>>();
  const list = (r: Run) => {
    for (const e of ENDS) {
      const host = parsePortRef(refAt(r, e))?.hostId;
      if (host) (at.get(host) ?? at.set(host, new Set()).get(host)!).add(r.id);
    }
  };
  runs.forEach(list);

  let ports: Map<string, Point> | null = null;
  /** Where the port or fitting a run names was before the move; unknown for a device without the port's name. */
  const place = (ref: string): Point | undefined => {
    const { hostId, portName } = parsePortRef(ref) ?? {}, el = hostId ? before.get(hostId) : undefined;
    if (portName) return (ports ??= new Map(gatherConnectorSnapPoints(before).map(c => [c.portRef, c.pos]))).get(ref);
    return el?.tableName === 'mep_node' && el.geometry === 'point' ? el.position : undefined;
  };
  /** Imported runs between two fittings, or a fitting and a device, that name them the wrong way round: read, and once changed written, the right way. */
  const turnedRound = new Map<string, Run | null>();
  const turned = (id: string): Run | null => {
    if (turnedRound.has(id)) return turnedRound.get(id)!;
    const r = before.get(id) as Run | undefined;
    const from = r && place(refAt(r, 'start')), to = r && place(refAt(r, 'end'));
    const nodes = r ? ENDS.filter(e => before.get(parsePortRef(refAt(r, e))?.hostId ?? '')?.tableName === 'mep_node').length : 0;
    const off = (a: Point, b: Point) => size(minus(r!.start, a)) + size(minus(r!.end, b));
    const wrong = r && from && to && nodes > 0 && size(minus(r.end, r.start)) > least && off(from, to) - off(to, from) > size(minus(r.end, r.start));
    const fixed = wrong ? { ...r, attrs: { ...r.attrs, from: refAt(r, 'end'), to: refAt(r, 'start') } } as Run : null;
    turnedRound.set(id, fixed);
    return fixed;
  };
  const runOf = (id: string): Run | undefined => (touched.has(id) ? undefined : turned(id)) ?? elements.get(id) as Run | undefined;

  const runsAt = (nodeId: string, not: string): Joined[] => [...at.get(nodeId) ?? []].filter(id => id !== not).sort(compare).flatMap(id => {
    const run = runOf(id);
    return run ? ENDS.filter(e => parsePortRef(refAt(run, e))?.hostId === nodeId).map(end => ({ run, end })) : [];
  });
  /** The fitting or accessory an end is on. */
  const nodeAt = (r: Run, e: End): PointElement | null => {
    const ref = parsePortRef(refAt(r, e)), node = ref && !ref.portName ? elements.get(ref.hostId) : undefined;
    return node?.tableName === 'mep_node' && node.geometry === 'point' ? node : null;
  };
  const maySlide = (n: PointElement | null): n is PointElement => !!n && !n.attrs.kind && !opts.fixed(n.id);
  const upright = (r: Run) => size(minus(r.end, r.start)) <= mm;
  /** From end `e` to the other one, in plan. */
  const along = (r: Run, e: End): Point => { const v = minus(r[other(e)], r[e]), l = size(v); return { x: v.x / l, y: v.y / l }; };
  const parallel = (u: Point, v: Point) => Math.abs(cross(u, v)) <= 1e-3 * size(u) * size(v);
  const width = (r: Run) => lengthOr(r.attrs.size_x, 0.1);
  const same = (a: Run, b: Run) => a.tableName === b.tableName && [...new Set([...Object.keys(a.attrs), ...Object.keys(b.attrs)])].every(k => PLACE.has(k) || (a.attrs[k] ?? '') === (b.attrs[k] ?? ''));
  let named: Set<string> | null = null;
  /** Something but runs refers to it: a tag, a dimension. */
  const isNamed = (id: string) => (named ??= new Set([...elements.values()].filter(el => !isMepLineTable(el.tableName)).flatMap(el => [...refsOf(el)]))).has(id);

  /** The only other run at the far end of `r`, when it goes on in line (a reducer, a joint). */
  const inLine = (r: Run, e: End): (Joined & { node: PointElement }) | null => {
    const node = nodeAt(r, other(e)), on = maySlide(node) && !upright(r) ? runsAt(node.id, r.id) : [];
    return on.length === 1 && !upright(on[0].run) && parallel(along(r, e), along(on[0].run, on[0].end)) && dot(along(r, e), along(on[0].run, on[0].end)) > 0 ? { ...on[0], node: node! } : null;
  };
  /** Plumb, or level and square to what it joins; on two devices to how they are turned. (With `s`: after sliding.) */
  const isSquare = (run: Run, e: End, s?: Slide): boolean => {
    const then = (x: Run) => { const v = s?.ends.get(x.id); return v ? shifted(x, v) : x; }, r = then(run);
    if (upright(r)) return true;
    const v = minus(r.end, r.start), l = size(v), node = nodeAt(r, other(e));
    if (Math.abs(endZ(r, 'start') - endZ(r, 'end')) > Math.max(0.05 * l, least)) return false;
    const joined = node ? runsAt(node.id, r.id).map(j => then(j.run)).filter(j => !upright(j)).map(j => along(j, 'start')) : [];
    const dirs = joined.length > 0 ? joined : ENDS.flatMap(k => {
      const ref = parsePortRef(refAt(r, k)), host = ref ? elements.get(ref.hostId) : undefined, a = ((parseFloat(host?.attrs.rotation ?? '') || 0) * Math.PI) / 180;
      return host ? [{ x: Math.cos(a), y: Math.sin(a) }] : [];
    });
    const ok = (u: Point) => Math.min(Math.abs(cross(v, u)), Math.abs(dot(v, u))) <= Math.min(2 * mm, 0.01 * l);
    return dirs.length > 0 && (joined.length > 0 ? dirs.every(ok) : dirs.some(ok));
  };

  // ── 1: sliding ──
  interface Slide { nodes: Map<string, Point>; ends: Map<string, Record<End, Point>>; by: Map<string, Set<string>>; failed: Set<string> }
  /** Where everything goes when the devices of `group` move by `d` together, and whose run can't keep square. */
  const slide = (group: Joined[], d: Point): Slide => {
    const s: Slide = { nodes: new Map(), ends: new Map(), by: new Map(), failed: new Set() };
    const isAt = (p: Point | undefined, q: Point) => !!p && size(minus(p, q)) <= eps;
    for (const { run: first, end } of group) {
      const fail = (id: string) => { s.failed.add(first.id); for (const o of s.by.get(id) ?? []) s.failed.add(o); return false; };
      const by = (id: string) => (s.by.get(id) ?? s.by.set(id, new Set()).get(id)!).add(first.id);
      const seen = new Set<string>();
      /** `r` is taken along by its `e`. */
      const arrive = (r: Run, e: End, v: Point): boolean => {
        if (seen.has(r.id) || opts.fixed(r.id)) return fail(r.id);
        seen.add(r.id); by(r.id);
        const ends = s.ends.get(r.id) ?? { start: NONE, end: NONE };
        const u = upright(r) ? null : along(r, e), next = u && inLine(r, e);
        const on = u ? plus(v, u, -dot(v, u)) : v, far = other(e);
        if ((!isAt(ends[e], NONE) && !isAt(ends[e], v))) return fail(r.id);
        s.ends.set(r.id, { ...ends, [e]: v });
        if (size(on) <= eps) return true;
        const node = nodeAt(r, far);
        if (refAt(r, far) && !maySlide(node)) return fail(r.id);
        if (!isAt(s.ends.get(r.id)![far], NONE) && !isAt(s.ends.get(r.id)![far], on)) return fail(r.id);
        s.ends.set(r.id, { ...s.ends.get(r.id)!, [far]: on });
        if (!node) return true;
        by(node.id);
        if (s.nodes.has(node.id)) return isAt(s.nodes.get(node.id), on) || fail(node.id);
        s.nodes.set(node.id, on);
        const joined = runsAt(node.id, r.id);
        return joined.every(j => {
          if (upright(j.run) || (joined.length === 1 && (!u || next))) return arrive(j.run, j.end, on);
          if (!parallel(along(j.run, j.end), on) || opts.fixed(j.run.id)) return fail(j.run.id);
          const was = s.ends.get(j.run.id) ?? { start: NONE, end: NONE };
          if (!isAt(was[j.end], NONE) && !isAt(was[j.end], on)) return fail(j.run.id);
          by(j.run.id);
          s.ends.set(j.run.id, { ...was, [j.end]: on });
          return true;
        });
      };
      arrive(first, end, d);
    }
    // (A tee moved by one run and met by another in another way was found above; here what becomes of each run)
    const short = new Set(goneIn(s).flatMap(id => ENDS.flatMap(e => { const n = nodeAt(runOf(id)!, e); return n ? runsAt(n.id, id).map(j => j.run.id) : []; })));
    for (const [id, v] of s.ends) if (!keeps(runOf(id)!, v, short.has(id))) for (const o of s.by.get(id)!) s.failed.add(o);
    const gone = goneIn(s).length > 0;
    if (!gone) for (const { run, end } of group) if (!isSquare(run, end, s)) s.failed.add(run.id);
    if (s.failed.size === 0 && !gone) for (const id of overlapping(s)) for (const o of s.by.get(id)!) s.failed.add(o);
    return s;
  };
  const goneIn = (s: Slide) => [...s.ends].filter(([id, v]) => vanishes(runOf(id)!, v)).map(([id]) => id).sort(compare);
  const shifted = (r: Run, v: Record<End, Point>): Run => ({ ...r, start: plus(r.start, v.start), end: plus(r.end, v.end) } as Run);
  const vanishes = (r: Run, v: Record<End, Point>) => !own.has(r.id) && !upright(r) && size(minus(shifted(r, v).end, shifted(r, v).start)) <= eps;
  /** It stays on its line, with a length before and after (or goes: rule 3; what it was `beside` is looked at once it is gone). */
  const keeps = (r: Run, v: Record<End, Point>, beside: boolean): boolean => {
    const by = minus(v.end, v.start);
    if (size(by) <= eps) return true;
    if (upright(r)) return false;
    const u = along(r, 'start'), l = size(minus(r.end, r.start)), to = shifted(r, v), now = size(minus(to.end, to.start)) * Math.sign(l + dot(by, u));
    if (!parallel(u, by) || l < least) return false;
    if (vanishes(r, v)) return !!closing(r);
    // (The way back asks the same of what it is then)
    if (Math.abs(now) > eps && !parallel(minus(to.end, to.start), by)) return false;
    // Past its bend it comes to it from the other side, but not over another run
    return beside || now >= least || (now <= -least && isClean(r) && ENDS.every(e => { const n = nodeAt(r, e); return !n || runsAt(n.id, r.id).every(j => upright(j.run) || !parallel(along(j.run, j.end), u)); }));
  };

  // ── 3: closing up ──
  /** The bend a piece goes with (the device's side first), and the run that then ends where the piece did; null when that loses something. */
  const closing = (r: Run): { bend: PointElement; run: Run; end: End; far: End } | null => {
    const nearer = (e: End) => { const n = nodeAt(r, e); return n && runsAt(n.id, r.id).some(j => own.has(j.run.id)) ? 0 : 1; };
    for (const e of [...ENDS].sort((a, b) => nearer(a) - nearer(b))) {
      const n = nodeAt(r, e), joined = maySlide(n) ? runsAt(n.id, r.id) : [];
      if (joined.length === 1 && !isNamed(n!.id) && !isNamed(r.id) && nodeAt(r, other(e)) && isClean(r) && isClean(joined[0].run) && !opts.fixed(joined[0].run.id)
        && ENDS.some(k => { const m = nodeAt(r, k); return !!m && runsAt(m.id, r.id).some(j => same(j.run, r)); })) return { bend: n!, run: joined[0].run, end: joined[0].end, far: other(e) };
    }
    return null;
  };
  /** Its ends are on its fittings. */
  const isClean = (r: Run) => ENDS.every(e => { const n = nodeAt(r, e); return !n || size(minus(n.position, r[e])) <= mm; });
  /** End `e` of `r` stands at `p`, on `ref`. */
  const ending = (r: Run, e: End, p: Point, z: number, ref: string): Run => ({
    ...r, [e]: p, ...(r.geometry === 'spatial_line' ? { [`${e}Z`]: z } : {}),
    attrs: { ...r.attrs, [refKey(e)]: ref, [`${e}_z`]: String(z) },
  } as Run);
  const close = (id: string) => {
    const r = runOf(id), c = r && closing(r);
    if (!r || !c) return;
    const node = nodeAt(r, c.far)!;
    remove(r.id); remove(c.bend.id);
    set(ending(c.run, c.end, r[c.far], endZ(r, c.far), refAt(r, c.far)));
    list(runOf(c.run.id)!);
    // The two sides of a jog: one run again
    const both = maySlide(node) && !isNamed(node.id) ? runsAt(node.id, '') : [];
    if (both.length !== 2) return;
    const [a, b] = own.has(both[1].run.id) ? [both[1], both[0]] : both, fa = other(a.end), fb = other(b.end);
    const nothing = upright(a.run) && Math.abs(endZ(a.run, 'end') - endZ(a.run, 'start')) <= mm;
    if ((upright(a.run) && !nothing) || upright(b.run) || !same(a.run, b.run) || isNamed(b.run.id) || !isClean(b.run) || (!nothing && !parallel(along(a.run, fa), along(b.run, b.end))) || dot(minus(b.run[fb], a.run[fa]), along(b.run, b.end)) < least) return;
    remove(node.id); remove(b.run.id);
    set(ending(a.run, a.end, b.run[fb], endZ(b.run, fb), refAt(b.run, fb)));
    list(runOf(a.run.id)!);
  };
  /** All of `change`, or nothing of it. */
  const attempt = (change: () => boolean): boolean => {
    const kept = new Map(elements), had = new Set(touched);
    if (change()) return true;
    elements.clear(); for (const [id, el] of kept) elements.set(id, el);
    touched.clear(); for (const id of had) touched.add(id);
    return false;
  };
  const apply = (s: Slide): boolean => {
    const gone = goneIn(s), was = new Map([...s.ends.keys()].map(id => [id, elements.get(id) as Run]));
    for (const [id, v] of s.nodes) if (size(v) > eps) { const n = elements.get(id) as PointElement; set({ ...n, position: plus(n.position, v) }); }
    for (const [id, v] of s.ends) set(shifted(runOf(id)!, v));
    if (gone.length === 0) return true;
    for (const id of gone) close(id);
    const all = [...elements.values()].filter((el): el is Run => isMepLineTable(el.tableName));
    return all.every(r => !was.has(r.id) || ((upright(r) || size(minus(r.end, r.start)) >= least) && all.every(o => o.id === r.id || !overlap(r, o) || overlap(was.get(r.id)!, was.get(o.id) ?? o))));
  };

  // ── No duct may end up on top of another ──
  /** Two pieces on one line, as the check of the network sees it (duplicateSegments, cli/src/mep/check.ts). */
  const overlap = (a: Run, b: Run): boolean => {
    const tol = 0.01 * metre();
    if (a.tableName !== b.tableName || (['x', 'y'] as const).some(k => Math.max(a.start[k], a.end[k]) + tol < Math.min(b.start[k], b.end[k]) || Math.max(b.start[k], b.end[k]) + tol < Math.min(a.start[k], a.end[k]))) return false;
    const ends = (r: Run) => ENDS.map(e => [r[e].x, r[e].y, endZ(r, e)]);
    const covers = ([p, q]: number[][], other: number[][]) => {
      const v = p.map((x, i) => q[i] - x), l = Math.hypot(...v);
      const at = other.map(o => { const t = v.reduce((sum, x, i) => sum + (x * (o[i] - p[i])) / l, 0); return { t, off: Math.hypot(...p.map((x, i) => o[i] - x - (v[i] * t) / l)) }; });
      return l > tol && at.every(x => x.off <= tol) && Math.min(l, Math.max(at[0].t, at[1].t)) - Math.max(0, Math.min(at[0].t, at[1].t)) > tol;
    };
    return covers(ends(a), ends(b)) || covers(ends(b), ends(a));
  };
  /** Runs that lie on another after sliding but not before, or the other way round (the way back would be barred). */
  const overlapping = (s: Slide): string[] => {
    const all = [...elements.values()].filter((el): el is Run => isMepLineTable(el.tableName));
    const now = new Map(all.map(r => [r.id, s.ends.has(r.id) ? shifted(r, s.ends.get(r.id)!) : r]));
    return [...s.ends.keys()].filter(id => all.some(o => o.id !== id && overlap(elements.get(id) as Run, o) !== overlap(now.get(id)!, now.get(o.id)!)));
  };

  // ── 2: a jog or a branch ──
  let ids: TakenIds | null = null;
  /** (Not one that goes in the same move, either.) */
  const newId = (table: string) => {
    if (!ids) { ids = opts.taken(); for (const id of before.keys()) ids.add(id); }
    return generateId(table, ids);
  };
  const round = (z: number) => Math.round(z * 1e6) / 1e6;
  const bend = (r: Run, p: Point, z: number): PointElement => {
    const id = newId('mep_node');
    return {
      id, tableName: 'mep_node', discipline: 'mep', geometry: 'point', position: p, width: 0, height: 0,
      attrs: { ...defaultAttrs('mep_node', opts.levelId), id, kind: '', system_type: r.attrs.system_type ?? '', base_offset: String(z) },
    };
  };
  /** Another piece like `r`, with all its data, between two points; it runs the way `r` does (`e` first). */
  const piece = (r: Run, e: End, a: Point, b: Point, z: number[], refs: string[]): Run => {
    const id = newId(r.tableName);
    return ending(ending({ ...r, id, attrs: { ...r.attrs, id } } as Run, e, a, z[0], refs[0]), other(e), b, z[1], refs[1]);
  };
  /** New pieces are in nobody's way. */
  const lay = (made: CanonicalElement[]): boolean => {
    const mine = made.filter((el): el is Run => isMepLineTable(el.tableName));
    for (const el of elements.values()) if (isMepLineTable(el.tableName) && !mine.some(m => m.id === el.id) && mine.some(m => overlap(m, el as Run))) return false;
    for (const el of made) set(el);
    for (const m of mine) list(m);
    return true;
  };
  /** A level run in three pieces, the middle one across to where its `e` went. */
  const jog = (r: Run, e: End, d: Point): CanonicalElement[] | null => {
    const far = other(e), u = along(r, e), near = plus(r[e], d), length = dot(minus(r[far], near), u), aside = plus(d, u, -dot(d, u)), w = width(r);
    if (length < 2 * Math.max(w, 0.1 * metre()) || size(aside) < 2 * w) return null;
    const p1 = plus(near, u, length / 2), p2 = minus(p1, aside), z0 = endZ(r, e), z1 = endZ(r, far), part = length / 2 / (length + size(aside));
    const za = round(z0 + (z1 - z0) * part), zb = round(z1 - (z1 - z0) * part), n1 = bend(r, p1, za), n2 = bend(r, p2, zb);
    return [n1, n2, ending({ ...r, [e]: near } as Run, far, p1, za, n1.id), piece(r, e, p1, p2, [za, zb], [n1.id, n2.id]), piece(r, e, p2, r[far], [zb, z1], [n2.id, refAt(r, far)])];
  };
  /** The run of one device alone, by rule 2. */
  const make = (r: Run, e: End): boolean => {
    const far = other(e);
    if (upright(r)) {
      const node = nodeAt(r, far), mains = node ? runsAt(node.id, r.id).filter(j => !upright(j.run)) : [], z = endZ(r, far);
      if (!node || mains.length === 0 || !isClean(r) || Math.abs(lengthOr(node.attrs.base_offset, z) - z) > least) return false;
      // Its tee goes along the main, and a branch from there square to it
      const u = along(mains[0].run, mains[0].end), go = { x: u.x * dot(d, u), y: u.y * dot(d, u) }, aside = minus(d, go);
      if (size(aside) < width(r) || !mains.every(j => parallel(along(j.run, j.end), u))) return false;
      const s = size(go) > eps ? slide([{ run: r, end: e }], go) : null;
      if (s && (s.failed.size > 0 || goneIn(s).length > 0)) return false;
      return attempt(() => {
        if (s) apply(s);
        const now = runOf(r.id)!, near = plus(r[e], d), n = bend(r, near, z);
        return lay([n, ending({ ...now, [e]: near } as Run, far, near, z, n.id), piece(now, e, near, now[far], [z, z], [n.id, refAt(r, far)])]);
      });
    }
    // Up to where it goes on in line, everything goes aside with it
    const moved: CanonicalElement[] = [], seen = new Set<string>();
    let run = r, end = e, by = d;
    for (let next = inLine(run, end); next && !seen.has(run.id); next = inLine(run, end)) {
      const u = along(run, end), aside = plus(by, u, -dot(by, u));
      if (opts.fixed(run.id) || !keeps(run, { start: aside, end: aside, [end]: by }, false)) return false;
      seen.add(run.id);
      moved.push(shifted(run, { start: aside, end: aside, [end]: by }), { ...next.node, position: plus(next.node.position, aside) });
      ({ run, end } = next);
      by = aside;
    }
    const node = nodeAt(run, other(end));
    if (seen.has(run.id) || opts.fixed(run.id) || !isClean(run) || !isSquare(run, end) || (maySlide(node) && runsAt(node.id, run.id).length < 2)) return false;
    const port = place(refAt(run, other(end)));
    const made = port && size(minus(port, run[other(end)])) > mm ? null : jog(run, end, by);
    return !!made && lay([...moved, ...made]);
  };

  // ── All of them ──
  const runAt = (o: { id: string; end: End }): Joined => { const run = runOf(o.id)!; return { run, end: turned(o.id) && !touched.has(o.id) ? other(o.end) : o.end }; };
  const all = [...on].sort((a, b) => compare(a.id, b.id));
  let group = all.filter(o => { const { run, end } = runAt(o); return run.attrs.flexible !== 'true' && isSquare(run, end); });
  while (group.length > 0) {
    const s = slide(group.map(runAt), d);
    if (s.failed.size === 0) { if (attempt(() => apply(s))) break; group = []; }
    group = group.filter(o => !s.failed.has(o.id));
  }
  const done = new Set(group.map(o => o.id));
  for (const o of all) {
    if (done.has(o.id)) continue;
    const { run, end } = runAt(o);
    if (run.attrs.flexible !== 'true' && isSquare(run, end)) {
      const s = slide([{ run, end }], d);
      if ((s.failed.size === 0 && attempt(() => apply(s))) || make(run, end)) continue;
    }
    set({ ...run, [end]: plus(run[end], d) } as Run);
  }
  return touched;
}
