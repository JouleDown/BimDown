/**
 * Undo after someone else (an AI run, another tab) changed the model: a step
 * takes back what it changed itself, on what is there now, and leaves the
 * rest as it is.
 */
import type { CanonicalElement } from './elements.ts';

type Obj = Record<string, unknown>;

const same = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b);
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);

/** `now` with the fields that differ between `from` and `to` set as in `to`. */
export function applyChange<T extends object>(now: T, from: T, to: T): T {
  if (now === from) return to;
  const out = { ...now } as Obj;
  const a = from as Obj, b = to as Obj;
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
    if (same(a[k], b[k])) continue;
    if (isObj(a[k]) && isObj(b[k]) && isObj(out[k])) out[k] = applyChange(out[k] as Obj, a[k], b[k]);
    else if (b[k] === undefined) delete out[k];
    else out[k] = b[k];
  }
  return out as T;
}

/** Alike up to the millimetre files keep; nothing and an empty value are the same. */
export function near(a: unknown, b: unknown): boolean {
  if (typeof a === 'number' && typeof b === 'number') return Math.abs(a - b) < 0.0025;
  if (a && b && typeof a === 'object' && typeof b === 'object') {
    return [...new Set([...Object.keys(a), ...Object.keys(b)])].every(k => near((a as Obj)[k], (b as Obj)[k]));
  }
  return (a ?? '') === (b ?? '');
}

const ROWS = new Set(['model_group', 'circuit']);
/**
 * Whether two elements with one id are the same one, not another that has
 * taken the id since: in the same place, or (what sits on another element)
 * at the same place on it.
 */
export function isSameElement(a: CanonicalElement, b: CanonicalElement): boolean {
  if (a.tableName !== b.tableName) return false;
  const on = (el: CanonicalElement) => (el.tableName === 'dimension' ? [el.attrs.start_ref, el.attrs.end_ref] : [el.hostId, el.attrs.position && Number(el.attrs.position)]);
  if (on(a).every(Boolean) && near(on(a), on(b))) return true;
  const place = (el: CanonicalElement) => {
    const { start, end, position, vertices } = el as unknown as Obj;
    return { start, end, position, vertices, row: ROWS.has(el.tableName) && el.attrs };
  };
  return near(place(a), place(b));
}

/** `now`, which someone else has moved or put in the place of `from`: what they left as in `from` set as in `to`. */
function applyUntouched<T extends object>(now: T, from: T, to: T): T {
  const pick = (n: Obj, a: Obj, b: Obj): Obj => {
    const out = { ...n };
    for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
      if (same(a[k], b[k])) continue;
      if (k === 'attrs') out[k] = pick(n[k] as Obj, a[k] as Obj, b[k] as Obj);
      else if (!near(n[k], a[k])) continue;
      else if (b[k] === undefined) delete out[k];
      else out[k] = b[k];
    }
    return out;
  };
  return pick(now as Obj, from as Obj, to as Obj) as T;
}

/**
 * The step `from` → `to` (by id, null = absent) as a patch on `now`: what is
 * gone since stays gone, what came back since stays as it is, and what someone
 * else made or moved since (not `isSame`) is neither removed nor moved.
 */
export function rebaseStep<T extends object>(
  now: ReadonlyMap<string, T>,
  from: ReadonlyMap<string, T | null>,
  to: ReadonlyMap<string, T | null>,
  isSame: (a: T, b: T) => boolean = () => true,
): Map<string, T | null> {
  const patch = new Map<string, T | null>();
  for (const id of new Set([...from.keys(), ...to.keys()])) {
    const cur = now.get(id), a = from.get(id) ?? null, b = to.get(id) ?? null;
    if (a && b) { if (cur && !same(a, b)) patch.set(id, (isSame(cur, a) ? applyChange : applyUntouched)(cur, a, b)); }
    else if (a) { if (cur && isSame(cur, a)) patch.set(id, null); }
    else if (b && !cur) patch.set(id, b);
  }
  return patch;
}

/** rebaseStep for lists of rows with an id (a row that comes back goes after the one before it in `to`); `keep` names rows not to remove, `isSame` as in rebaseStep. */
export function rebaseList<T extends { id: string }>(now: T[], from: T[], to: T[], keep: (id: string) => boolean = () => false, isSame?: (a: T, b: T) => boolean): T[] {
  const map = (rows: T[]) => new Map(rows.map(r => [r.id, r]));
  const patch = rebaseStep(map(now), map(from), map(to), isSame);
  const out = now.flatMap(row => {
    const next = patch.get(row.id);
    return next === undefined ? [row] : next ? [next] : keep(row.id) ? [row] : [];
  });
  const has = new Set(now.map(r => r.id));
  let after = 0;
  for (const { id } of to) {
    const row = patch.get(id);
    if (row && !has.has(id)) out.splice(after++, 0, row);
    else after = out.findIndex(r => r.id === id) + 1 || after;
  }
  return out;
}
