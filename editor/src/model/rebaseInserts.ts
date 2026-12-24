/**
 * Doors, windows and openings in a step taken back or done again after others
 * changed the model. Their place is a distance along the wall, so it says
 * nothing without the wall it was measured on: moving a wall shifts the start
 * of the one joined to it, and with it the distance of a door nobody moved.
 */
import { seatOnMoved } from '../geometry/wallJoins.ts';
import type { CanonicalElement, LineElement } from './elements.ts';
import type { EditCommand } from './history.ts';
import { near, rebaseStep } from './rebase.ts';
import { isInsert } from './seatInsert.ts';

type Elements = ReadonlyMap<string, CanonicalElement | null>;

const lineOf = (el: CanonicalElement | null | undefined) => (el?.geometry === 'line' ? (el as LineElement) : undefined);
const placed = (el: LineElement, at: LineElement): LineElement => {
  const attrs = { ...el.attrs, position: at.attrs.position };
  return { ...el, start: at.start, end: at.end, locationParam: at.locationParam, attrs };
};

/** The walls (of `elements`) that inserts of the step stand on and the step itself does not hold. */
export function hostsOf({ before, after }: Pick<EditCommand, 'before' | 'after'>, elements: ReadonlyMap<string, CanonicalElement>): Map<string, CanonicalElement> {
  const out = new Map<string, CanonicalElement>();
  for (const el of [...before.values(), ...after.values()]) {
    const wall = isInsert(el) && el.hostId && !before.has(el.hostId) && !after.has(el.hostId) ? elements.get(el.hostId) : undefined;
    if (wall) out.set(wall.id, wall);
  }
  return out;
}

/**
 * Put the inserts in `patch`, which takes `now` one step `from` → `to`: one that
 * only went with its wall since goes where the step says, one that someone else
 * put somewhere stays there while the step moves the end of its wall.
 */
export function rebaseInserts(patch: Map<string, CanonicalElement | null>, now: ReadonlyMap<string, CanonicalElement>, from: Elements, to: Elements, hosts?: Elements): void {
  for (const [id, cur] of now) {
    const wall = isInsert(cur) && patch.get(id) !== null ? lineOf(now.get(cur.hostId ?? '')) : undefined;
    if (!wall || !isInsert(cur)) continue;
    const next = lineOf(patch.get(wall.id)) ?? wall, a = from.get(id), b = to.get(id);
    const stays = seatOnMoved(cur, wall, next);
    if (!isInsert(a) || !isInsert(b)) { if (stays !== cur) patch.set(id, stays); continue; }
    // (put on another wall: as the step says)
    if (a.hostId !== wall.id || b.hostId !== wall.id) continue;
    const at = (side: Elements, now: LineElement) => lineOf(side.get(wall.id) ?? hosts?.get(wall.id)) ?? now;
    const same = [seatOnMoved(a, at(from, wall), wall), a].some(el => near(el.locationParam, cur.locationParam));
    const [start, begin, end] = same ? [cur, placed(a, cur), seatOnMoved(b, at(to, next), next)] : [stays, placed(a, stays), placed(b, stays)];
    const step = rebaseStep(new Map([[id, start as CanonicalElement]]), new Map([[id, begin]]), new Map([[id, end]]), () => same).get(id) ?? start;
    if (step !== cur) patch.set(id, step); else patch.delete(id);
  }
}
