/**
 * What each end of a run is on. `from` and `to` say it by name, but an import
 * can name them the wrong way round: then it is where the ends are that counts.
 */
import type { CanonicalElement, LineElement, SpatialLineElement } from '../model/elements.ts';
import { metre } from '../annotation/geometry.ts';
import { gatherConnectorSnapPoints } from '../utils/connectorSnap.ts';
import { parsePortRef } from '../utils/portRef.ts';

export type Run = LineElement | SpatialLineElement;
export type Side = 'start' | 'end';

export interface EndHosts {
  /** The element's id without its level; '' where there is none. */
  start: string;
  end: string;
  /** False: as near the one as the other (a short run some way off its nodes), so these are only the names. */
  sure: boolean;
}

export const bareId = (id: string) => id.substring(id.indexOf(':') + 1);
const num = (v: string | undefined) => parseFloat(v ?? '') || 0;
export const heightAt = (r: Run, side: Side): number => (r.geometry === 'spatial_line' ? (side === 'start' ? r.startZ : r.endZ)
  : num((side === 'start' ? r.attrs.start_z : r.attrs.end_z) || r.attrs.base_offset));

/** Reads runs of `elements`; each is worked out once. */
export function endHosts(elements: ReadonlyMap<string, CanonicalElement>): (run: Run) => EndHosts {
  let ports: Map<string, { x: number; y: number; z?: number }> | null = null, bare: Map<string, CanonicalElement> | null = null;
  const element = (id: string) => elements.get(id) ?? (bare ??= new Map([...elements.values()].map(e => [bareId(e.id), e]))).get(bareId(id));
  /** Where that is; undefined when it can't be told. */
  const place = (ref: string | undefined) => {
    const { hostId, portName } = parsePortRef(ref) ?? {}, el = hostId ? element(hostId) : undefined;
    if (el?.tableName === 'mep_node' && el.geometry === 'point') return { ...el.position, z: num(el.attrs.base_offset) };
    return el && portName ? (ports ??= new Map(gatherConnectorSnapPoints(elements).map(c => [c.portRef, { ...c.pos, z: c.z }]))).get(`${el.id}:${portName}`) : undefined;
  };
  const read = (run: Run): EndHosts => {
    const { from, to } = run.attrs, a = bareId(parsePortRef(from)?.hostId ?? ''), b = bareId(parsePortRef(to)?.hostId ?? '');
    const named = { start: a, end: b, sure: true };
    const at = a === b ? [] : [[place(from), 'start'], [place(to), 'end']] as const, known = at.flatMap(([p, side]) => (p ? [{ p, side }] : []));
    if (known.length === 0) return named;
    // How much farther each is from the end that names it than from the other one: at most the length of the run.
    // In plan first, for a node can have a height that is not kept up; a riser by its heights
    const plan = Math.hypot(run.end.x - run.start.x, run.end.y - run.start.y), rise = heightAt(run, 'end') - heightAt(run, 'start');
    for (const [length, k] of [[plan, 0], [Math.hypot(plan, rise), 1]] as const) {
      if (length < 1e-3 * metre()) continue;
      const off = (p: { x: number; y: number; z?: number }, side: Side) => Math.hypot(p.x - run[side].x, p.y - run[side].y, k * ((p.z ?? heightAt(run, side)) - heightAt(run, side)));
      const wrong = known.reduce((sum, { p, side }) => sum + off(p, side) - off(p, side === 'start' ? 'end' : 'start'), 0) / (length * known.length);
      if (wrong > 0.5) return { start: b, end: a, sure: true };
      if (wrong < -0.5) return named;
    }
    return { ...named, sure: false };
  };
  const cache = new Map<Run, EndHosts>();
  return run => {
    let got = cache.get(run);
    if (!got) cache.set(run, got = read(run));
    return got;
  };
}
