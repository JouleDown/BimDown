/** What must hold whenever devices are moved, for the tests of runs that follow them. */
import type { CanonicalElement, Point, SpatialLineElement } from '../model/elements.ts';
import { isMepLineTable } from '../model/mepTopology.ts';
import { gatherConnectorSnapPoints } from '../utils/connectorSnap.ts';
import { parsePortRef } from '../utils/portRef.ts';

type Els = ReadonlyMap<string, CanonicalElement>;
const ENDS = [['start', 'from'], ['end', 'to']] as const;
const PLACE = new Set(['id', 'from', 'to', 'start_z', 'end_z']);
const isRun = (e: CanonicalElement): e is SpatialLineElement => isMepLineTable(e.tableName);
const runs = (els: Els) => [...els.values()].filter(isRun);
const far = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
const data = (e: CanonicalElement) => JSON.stringify(Object.entries(e.attrs).filter(([k, v]) => !PLACE.has(k) && v).sort());

/** How far each run is from the ports and fittings it names (an import may name them the wrong way round, and a move puts that right). */
export function gaps(els: Els): Map<string, number> {
  const ports = new Map(gatherConnectorSnapPoints(els).map(c => [c.portRef, c.pos])), out = new Map<string, number>();
  for (const r of runs(els)) for (const [end, key] of ENDS) {
    const ref = parsePortRef(r.attrs[key]), host = ref && els.get(ref.hostId);
    const p = ref?.portName ? ports.get(r.attrs[key]!) : host?.geometry === 'point' ? host.position : undefined;
    if (p) out.set(`${r.id} on ${r.attrs[key]}`, far(p, r[end]));
  }
  return out;
}

/** Everything the devices could reach through their runs and fittings. */
export function reach(els: Els, ids: string[]): Set<string> {
  const seen = new Set(ids);
  for (let n = -1; n !== seen.size;) {
    n = seen.size;
    for (const r of runs(els)) {
      const hosts = [r.attrs.from, r.attrs.to].map(ref => parsePortRef(ref)?.hostId).filter((h): h is string => !!h);
      // (a device that stays is as far as it goes)
      if (hosts.some(h => seen.has(h) && (ids.includes(h) || els.get(h)?.tableName === 'mep_node'))) for (const id of [r.id, ...hosts]) seen.add(id);
    }
  }
  return seen;
}

/** The faults of one move of `ids`. */
export function badMove(was: Els, now: Els, ids: string[]): string[] {
  const out: string[] = [], before = gaps(was), near = reach(was, ids);
  // (a new piece starts on its fittings)
  for (const [end, d] of gaps(now)) if (d > (before.get(end) ?? 0) + 1e-3) out.push(`${end} is ${d.toFixed(3)} off, was ${before.get(end)?.toFixed(3)}`);

  const kept = new Set(runs(now).map(data));
  for (const el of was.values()) {
    const after = now.get(el.id);
    if (isRun(el) && !kept.has(data(el))) out.push(`${el.id} lost its data`);
    if (after && isRun(el) && data(after) !== data(el)) out.push(`${el.id} has other data`);
    if (after === el || ids.includes(el.id) || el.tableName === 'connector' || ids.includes(el.hostId ?? '')) continue;
    if (!near.has(el.id)) out.push(`${el.id} is not reached, and changed`);
    else if (!isRun(el) && el.tableName !== 'mep_node') out.push(`${el.id} was moved`);
  }
  return out;
}

/** Null when runs and fittings are where they were, else the first that is not. */
export function sameLayout(was: Els, now: Els): string | null {
  for (const id of now.keys()) if (!was.has(id)) return `${id} is new`;
  for (const [id, a] of was) {
    const b = now.get(id);
    if (!b) return `${id} is gone`;
    const [p, q] = [a, b].map(e => (e.geometry === 'point' ? [e.position] : isRun(e) ? [e.start, e.end] : []));
    const off = Math.max(0, ...p.map((x, i) => far(x, q[i])));
    if (a.tableName !== 'connector' && off > 1e-3) return `${id} is ${off.toFixed(3)} from where it was`;
  }
  return null;
}
