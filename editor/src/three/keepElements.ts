import type { CanonicalElement } from '../model/elements.ts';
import { sameData, sameItems } from '../utils/sameData.ts';

const keyOf = (el: CanonicalElement) => `${el.tableName}:${el.id}`;

/** Elements found to say the same as a kept one: compared once, not at every step of a drag. */
const sameAs = new WeakMap<CanonicalElement, CanonicalElement>();

/**
 * `next` with every element that says the same as before replaced by the
 * object it was before, so what is drawn for it can stay. Opening a level or
 * saving reads its elements again: new objects, same content.
 * All the same: `prev` itself.
 */
export function keepElements(prev: readonly CanonicalElement[] | undefined, next: CanonicalElement[]): CanonicalElement[] {
  if (!prev) return next;
  let byKey: Map<string, CanonicalElement> | null = null;
  const out = next.map((el, i) => {
    let was: CanonicalElement | undefined = prev[i];
    if (was === el) return el;
    if (!was || was.id !== el.id || was.tableName !== el.tableName) {
      byKey ??= new Map(prev.map(p => [keyOf(p), p]));
      was = byKey.get(keyOf(el));
    }
    if (!was) return el;
    if (sameAs.get(el) === was) return was;
    if (!sameData(was, el)) return el;
    sameAs.set(el, was);
    return was;
  });
  return sameItems(prev, out) ? prev as CanonicalElement[] : out;
}
