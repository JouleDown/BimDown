/** Same content: numbers, strings, plain objects, arrays, maps and sets compared by value, anything else by identity. */
export function sameData(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (Array.isArray(a)) return Array.isArray(b) && a.length === b.length && a.every((v, i) => sameData(v, b[i]));
  const proto = Object.getPrototypeOf(a);
  if (proto !== Object.getPrototypeOf(b)) return false;
  if (a instanceof Map) {
    if (a.size !== (b as typeof a).size) return false;
    for (const [k, v] of a) if (!(b as typeof a).has(k) || !sameData(v, (b as typeof a).get(k))) return false;
    return true;
  }
  if (a instanceof Set) {
    if (a.size !== (b as typeof a).size) return false;
    for (const v of a) if (!(b as typeof a).has(v)) return false;
    return true;
  }
  if (proto !== Object.prototype && proto !== null) return false;
  const x = a as Record<string, unknown>, y = b as Record<string, unknown>;
  const keys = Object.keys(x);
  if (keys.length !== Object.keys(y).length) return false;
  for (const k of keys) if (!(k in y) || !sameData(x[k], y[k])) return false;
  return true;
}

export const sameItems = (a: readonly unknown[], b: readonly unknown[]): boolean =>
  a.length === b.length && a.every((v, i) => v === b[i]);
