/**
 * Pinned elements (spec `pinned = "true"`, base element and grid): the modify
 * tools, drags and handles leave them where they are; properties stay editable.
 */
import type { CanonicalElement } from './elements.ts';
import { findWallJoins, isJoinable, staysJoined, type LineLike, type WallJoin } from '../geometry/wallJoins.ts';

export function isPinned(el: CanonicalElement | null | undefined): boolean {
  return el?.attrs.pinned === 'true';
}

/** What an element stands on or belongs to: deleting that deletes it too. */
const HOLDERS = ['host_id', 'beam_system_id', 'group_id'] as const;

/**
 * The ids of `ids` a delete has to leave: pinned elements, and whatever holds
 * one (its wall, its beam system, its group).
 */
export function lockedOf(elements: ReadonlyMap<string, CanonicalElement>, ids: Iterable<string>): Set<string> {
  const locked = new Set<string>();
  const lock = (el: CanonicalElement | undefined) => {
    if (!el || locked.has(el.id)) return;
    locked.add(el.id);
    lock(elements.get(el.hostId ?? ''));
    for (const key of HOLDERS) lock(elements.get((el.attrs[key] ?? '').split(':')[0]!));
  };
  for (const el of elements.values()) if (isPinned(el)) lock(el);
  return new Set([...ids].filter(id => locked.has(id)));
}

/**
 * The pinned wall that keeps the moved walls where they are: it can't follow,
 * so the corner or tee between them would open. Undefined: they are free.
 */
export function heldBy(elements: ReadonlyMap<string, CanonicalElement>, moved: Iterable<string>, joins: readonly WallJoin[] = findWallJoins(elements, moved)): CanonicalElement | undefined {
  const id = joins.find(j => j.kind !== 'abut' && isPinned(elements.get(j.otherId)))?.otherId;
  return id === undefined ? undefined : elements.get(id);
}

/** The same for one wall that changes its shape: the pinned wall that `changed` would come off. */
export function comesOff(elements: ReadonlyMap<string, CanonicalElement>, changed: CanonicalElement, joins: readonly WallJoin[] = findWallJoins(elements, [changed.id])): CanonicalElement | undefined {
  if (!isJoinable(changed)) return undefined;
  const id = joins.find(j => isPinned(elements.get(j.otherId)) && !staysJoined(changed, j, elements.get(j.otherId) as LineLike))?.otherId;
  return id === undefined ? undefined : elements.get(id);
}
