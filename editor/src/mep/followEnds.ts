/**
 * The end of a duct or pipe goes up or down with the node it is on and with
 * the other runs' ends on that node, so that nothing comes apart. An end that
 * is on nothing moves by itself.
 */
import type { CanonicalElement, PointElement } from '../model/elements.ts';
import { isMepLineTable } from '../model/mepTopology.ts';
import { isPinned } from '../model/pins.ts';
import type { ProjectData } from '../types.ts';
import { metre } from '../annotation/geometry.ts';
import { bareId, endHosts, heightAt, type Run, type Side } from './endHosts.ts';
import { externalNodeRefs } from './externalRefs.ts';
import { isGravitySystem } from './routeTool.ts';

const SIDES: readonly Side[] = ['start', 'end'];
const HOSTS: ReadonlySet<string> = new Set(['mep_node', 'equipment', 'terminal']);

/** Why an end stays: it is on a device, the node is another level's too, something is locked, a drain has its fall, a riser on the node would have no height left, or it can't be told which end of a run is on the node. */
export type HeldReason = 'device' | 'level' | 'locked' | 'drain' | 'riser' | 'unsure';

/** The heights an edit gives a run's ends (raw id). */
export interface EndEdit { id: string; start?: number; end?: number }

export interface FollowedEnds {
  /** The edits that can't be made. */
  held: Map<string, HeldReason>;
  /** What goes along with the others. */
  nodes: { id: string; z: number }[];
  ends: { id: string; side: Side; z: number }[];
  /** How many runs those ends are of, the edited ones not counted. */
  runs: number;
}

const num = (v: string | undefined) => parseFloat(v ?? '') || 0;
const clean = (z: number) => Number(z.toFixed(6));

/** `edits` made together on `elements` (as they are before them): the outcome is the same in any order. */
export function followEnds(elements: ReadonlyMap<string, CanonicalElement>, edits: readonly EndEdit[], project: ProjectData | null, levelId: string): FollowedEnds {
  const held = new Map<string, HeldReason>();
  const none: FollowedEnds = { held, nodes: [], ends: [], runs: 0 };
  const tol = 1e-6 * metre();
  const hosts = new Map<string, CanonicalElement>();
  const at = new Map<string, { run: Run; side: Side }[]>();
  for (const el of elements.values()) if (HOSTS.has(el.tableName)) { hosts.set(bareId(el.id), el); at.set(bareId(el.id), []); }
  const hostsOf = endHosts(elements), hostOf = (run: Run, side: Side) => hostsOf(run)[side];
  for (const el of elements.values()) {
    if (!isMepLineTable(el.tableName) || (el.geometry !== 'line' && el.geometry !== 'spatial_line')) continue;
    for (const side of SIDES) at.get(hostOf(el, side))?.push({ run: el, side });
  }

  const todo = new Map<string, { run: Run; edit: EndEdit }>();
  for (const edit of edits) {
    const run = elements.get(edit.id);
    if (run && isMepLineTable(run.tableName) && (run.geometry === 'line' || run.geometry === 'spatial_line')) todo.set(run.id, { run, edit });
  }
  const external = externalNodeRefs(project, levelId);
  const elsewhere = (id: string) => [...[...project?.floors ?? []].filter(([lv]) => lv !== levelId).flatMap(([, f]) => f.layers), ...project?.globalLayers ?? []]
    .some(l => HOSTS.has(l.tableName) && l.csvRows.has(id));

  // An edit that is not made leaves its ends to follow the others: again until all the rest can be
  for (;;) {
    const moved = new Map<string, { delta: number; by: string[]; off: number }>();
    const stop = new Map<string, HeldReason>();
    for (const { run, edit } of todo.values()) for (const side of SIDES) {
      const z = edit[side], id = hostOf(run, side);
      if (z === undefined || !id || Math.abs(z - heightAt(run, side)) <= tol) continue;
      const host = hosts.get(id);
      if (!host) { if (elsewhere(id)) stop.set(run.id, 'level'); continue; }
      if (host.tableName !== 'mep_node') { stop.set(run.id, 'device'); continue; }
      if (!hostsOf(run).sure) { stop.set(run.id, 'unsure'); continue; }
      // The node goes as far as the end that is at its height, not as one a little off it
      const off = Math.abs(heightAt(run, side) - num(host.attrs.base_offset)), delta = z - heightAt(run, side), was = moved.get(id);
      const first = !was || off < was.off - tol || (Math.abs(off - was.off) <= tol && Math.abs(delta) < Math.abs(was.delta));
      moved.set(id, { ...(first ? { delta, off } : { delta: was.delta, off: was.off }), by: [...was?.by ?? [], run.id] });
    }

    const own = (run: Run, side: Side) => todo.get(run.id)?.edit[side];
    const ends = new Map<string, { run: Run; start: number; end: number; nodes: string[] }>();
    const nodes: FollowedEnds['nodes'] = [], follow: FollowedEnds['ends'] = [];
    for (const [id, { delta, by }] of moved) {
      const node = hosts.get(id) as PointElement, on = at.get(id)!;
      const why: HeldReason | null = on.some(({ run }) => run.tableName === 'pipe' && isGravitySystem(run.attrs.system_type)) ? 'drain'
        : external.has(id) || external.has(node.id) ? 'level'
          : isPinned(node) || on.some(({ run, side }) => isPinned(run) && own(run, side) === undefined) ? 'locked'
            : on.some(({ run }) => !hostsOf(run).sure) ? 'unsure' : null;
      if (why) for (const run of by) if (!stop.has(run)) stop.set(run, why);
      nodes.push({ id: node.id, z: clean(num(node.attrs.base_offset) + delta) });
      for (const { run, side } of on) {
        const e = ends.get(run.id) ?? { run, start: own(run, 'start') ?? heightAt(run, 'start'), end: own(run, 'end') ?? heightAt(run, 'end'), nodes: [] };
        ends.set(run.id, e);
        e.nodes.push(id);
        if (own(run, side) !== undefined) continue;
        e[side] = clean(heightAt(run, side) + delta);
        follow.push({ id: run.id, side, z: e[side] });
      }
    }
    for (const { run, start, end, nodes: on } of ends.values()) {
      if (Math.hypot(run.end.x - run.start.x, run.end.y - run.start.y) > 1e-3 * metre()) continue;
      const was = heightAt(run, 'end') - heightAt(run, 'start'), now = end - start;
      if (Math.abs(was) <= tol || (Math.abs(now) >= 1e-3 * metre() && (Math.sign(now) === Math.sign(was) || todo.has(run.id)))) continue;
      for (const id of on) for (const by of moved.get(id)!.by) if (!stop.has(by)) stop.set(by, 'riser');
    }
    if (stop.size === 0) return moved.size === 0 ? none : { held, nodes, ends: follow, runs: new Set(follow.map(f => f.id).filter(id => !todo.has(id))).size };
    for (const [id, why] of stop) { held.set(id, why); todo.delete(id); }
  }
}

/** The element with what `followed` says of it; undefined when it says nothing. */
export function withFollowed(followed: FollowedEnds, get: (id: string) => CanonicalElement | undefined): Map<string, CanonicalElement> {
  const out = new Map<string, CanonicalElement>();
  for (const { id, z } of followed.nodes) {
    const node = get(id);
    if (node) out.set(id, { ...node, attrs: { ...node.attrs, base_offset: String(z) } });
  }
  for (const { id, side, z } of followed.ends) {
    const run = out.get(id) ?? get(id);
    if (!run) continue;
    const start = side === 'start';
    out.set(id, {
      ...run, ...(run.geometry === 'spatial_line' ? (start ? { startZ: z } : { endZ: z }) : {}),
      attrs: { ...run.attrs, [start ? 'start_z' : 'end_z']: String(z) },
    } as CanonicalElement);
  }
  return out;
}
