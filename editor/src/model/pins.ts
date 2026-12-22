/**
 * Pinned elements (spec `pinned = "true"`, base element and grid): the modify
 * tools, drags and handles leave them where they are; properties stay editable.
 */
import type { CanonicalElement } from './elements.ts';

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
