const isEmpty = (v: unknown) => v === undefined || v === null || v === '';

/** The same content, whatever the order of its fields; numbers but for the noise of adding up, nothing and an empty value the same. */
export function alike(a: unknown, b: unknown): boolean {
  if (a === b || (isEmpty(a) && isEmpty(b))) return true;
  if (typeof a === 'number' && typeof b === 'number') return Math.abs(a - b) < 1e-6;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
  if (a instanceof Map && b instanceof Map) return [...new Set([...a.keys(), ...b.keys()])].every(k => alike(a.get(k), b.get(k)));
  const [x, y] = [a, b] as [Record<string, unknown>, Record<string, unknown>];
  return [...new Set([...Object.keys(x), ...Object.keys(y)])].every(k => alike(x[k], y[k]));
}
