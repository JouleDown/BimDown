/** The references between elements, by the attribute that holds them. */
import type { CanonicalElement } from './elements.ts';
import { REF_ATTRS, REF_ID, refIds } from '../geometry/modelChecks.ts';

export { REF_ATTRS };

/** Ids an element refers to. */
export function refsOf(el: Pick<CanonicalElement, 'attrs' | 'hostId'>): string[] {
  return el.hostId ? [el.hostId, ...refIds(el.attrs)] : refIds(el.attrs);
}

/** The element with the ids in `renamed` replaced: its own and those it refers to (itself when none is). */
export function withRenamed<T extends CanonicalElement>(el: T, renamed: ReadonlyMap<string, string>): T {
  const own = renamed.get(el.id);
  if (!own && !refsOf(el).some(id => renamed.has(id))) return el;
  const to = (id: string) => renamed.get(id) ?? id;
  const attrs = { ...el.attrs };
  for (const k of REF_ATTRS) if (attrs[k]) attrs[k] = attrs[k].split(';').map(ref => ref.trim().replace(REF_ID, to)).join(';');
  if (own && 'id' in attrs) attrs.id = own;
  return { ...el, id: own ?? el.id, attrs, ...(el.hostId ? { hostId: to(el.hostId) } : {}) };
}
