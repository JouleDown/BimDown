/**
 * Undo after someone else (an AI run, another tab) changed the model: a step
 * takes back what it changed itself, on what is there now, and leaves the
 * rest as it is.
 */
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

/**
 * The step `from` → `to` (by id, null = absent) as a patch on `now`: what is
 * gone since stays gone, what came back since stays as it is.
 */
export function rebaseStep<T extends object>(
  now: ReadonlyMap<string, T>,
  from: ReadonlyMap<string, T | null>,
  to: ReadonlyMap<string, T | null>,
): Map<string, T | null> {
  const patch = new Map<string, T | null>();
  for (const id of new Set([...from.keys(), ...to.keys()])) {
    const cur = now.get(id), a = from.get(id) ?? null, b = to.get(id) ?? null;
    if (a && b) { if (cur && !same(a, b)) patch.set(id, applyChange(cur, a, b)); }
    else if (a) { if (cur) patch.set(id, null); }
    else if (b && !cur) patch.set(id, b);
  }
  return patch;
}

/** rebaseStep for lists of rows with an id; `keep` names rows not to remove. */
export function rebaseList<T extends { id: string }>(now: T[], from: T[], to: T[], keep: (id: string) => boolean = () => false): T[] {
  const map = (rows: T[]) => new Map(rows.map(r => [r.id, r]));
  const out = map(now);
  for (const [id, row] of rebaseStep(out, map(from), map(to))) {
    if (row) out.set(id, row);
    else if (!keep(id)) out.delete(id);
  }
  return [...out.values()];
}
