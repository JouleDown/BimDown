/**
 * Undo after someone else (an AI run, another tab) changed the model: a step
 * takes back what it changed itself, on what is there now, and leaves the
 * rest as it is.
 */
import type { CanonicalElement } from './elements.ts';
import { SPEC_COLUMNS } from './specColumns.generated.ts';

type Obj = Record<string, unknown>;

const same = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b);
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);

/** `now` with the fields that differ between `from` and `to` set as in `to`, whoever changed them since (for an edit; undo: `stepOn`). */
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
const ON_HOST = ['name', 'side', 'offset_x', 'offset_y', 'offset_z'];
const goesWithHost = (el: CanonicalElement) => !!el.hostId && (el.tableName === 'connector' || el.tableName === 'railing');
/**
 * Whether two elements with one id are the same one, not another that has
 * taken the id since: in the same place, or (what sits on another element)
 * at the same place on it.
 */
export function isSameElement(a: CanonicalElement, b: CanonicalElement): boolean {
  if (a.tableName !== b.tableName) return false;
  const on = (el: CanonicalElement) => (el.tableName === 'dimension' ? [el.attrs.start_ref, el.attrs.end_ref] : [el.hostId, el.attrs.position && Number(el.attrs.position)]);
  if (on(a).every(Boolean) && near(on(a), on(b))) return true;
  // A connector or a stair's railing has no place of its own in the file: it is where its host puts it
  if (goesWithHost(a) && goesWithHost(b)) return near(ON_HOST.map(k => [a.hostId, a.attrs[k]]), ON_HOST.map(k => [b.hostId, b.attrs[k]]));
  const place = (el: CanonicalElement) => {
    const { start, end, position, vertices } = el as unknown as Obj;
    return { start, end, position, vertices, row: ROWS.has(el.tableName) && el.attrs };
  };
  return near(place(a), place(b));
}

/** What says where something is. It goes back as one thing or not at all: never one end of a wall by itself. */
const PLACE = new Set(['start', 'end', 'via', 'arc', 'position', 'vertices', 'holes', 'startZ', 'endZ', 'hostId', 'locationParam', 'host_id', 'start_z', 'end_z',
  'x', 'y', 'start_x', 'start_y', 'end_x', 'end_y', 'start_ref', 'end_ref', 'sheetId']);
/** Free text, in which 1.0 is not 1. */
const TEXT = new Set(['number', 'name', 'text', 'content', 'title']);
const num = (v: unknown) => (typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN);

/** Offsets a file leaves out when they are 0. */
const ZERO = new Set(['base_offset', 'top_offset', 'height_offset', 'rotation']);

/** The same value of a field, also after it was written to a file and read again: there places keep the millimetre, other numbers 6 decimals. */
function alike(k: string, a: unknown, b: unknown): boolean {
  if (same(a, b)) return true;
  if (ZERO.has(k)) [a, b] = [a || 0, b || 0];
  const d = TEXT.has(k) ? NaN : Math.abs(num(a) - num(b));
  if (!Number.isNaN(d)) return d < (PLACE.has(k) ? 0.0025 : k === 'base_offset' || k === 'height' || k === 'width' ? 0.0011 : 3e-6);
  return near(a, b);
}

const isElement = (o: Obj) => isObj(o.attrs) && typeof o.tableName === 'string';
/** What of an element is in its file: the rest is worked out on reading. */
const inFile = (el: Obj, k: string) => {
  const spec = isElement(el) && SPEC_COLUMNS[el.tableName as string];
  return !spec || spec.csv.includes(k) || ZERO.has(k);
};

/** The attributes, a round run's without the second size it doesn't have in the file. */
const fileAttrs = (el: Obj) => {
  const attrs = el.attrs as Obj;
  return el.geometry === 'spatial_line' && attrs.size_y === attrs.size_x ? { ...attrs, size_y: '' } : attrs;
};

/** Whether an element or row is still as in `from`, up to how files keep it. */
export function isUntouched<T extends object>(now: T, from: T, isSame: (a: T, b: T) => boolean = () => true): boolean {
  if (now === from) return true;
  if (!isSame(now, from)) return false;
  const [n, a] = [now, from] as Obj[];
  const all = (x: Obj, y: Obj) => [...new Set([...Object.keys(x), ...Object.keys(y)])].every(k => PLACE.has(k) || k === 'id' || !inFile(a!, k) || alike(k, x[k], y[k]));
  if (!isElement(a!)) return all(n!, a!);
  // Devices have their size only with their shape
  const sized = a!.geometry === 'point' && (a!.width as number) > 0 && !a!.hostId && !inFile(a!, 'size_x');
  return all(fileAttrs(n!), fileAttrs(a!)) && (!sized || (alike('width', n!.width, a!.width) && alike('height', n!.height, a!.height)));
}

/**
 * `now` with the step `from` → `to` made on what still is as in `from`; what
 * someone else has changed since stays. `left`: something of the step was not
 * made for that. `follows`: a value that comes with the element's type.
 */
export function stepOn<T extends object>(now: T, from: T, to: T, follows?: (now: T, key: string) => boolean): { next: T; left: boolean } {
  if (now === from) return { next: to, left: false };
  let left = false;
  const [n, a, b] = [now, from, to] as [Obj, Obj, Obj];
  const changed = (x: Obj, y: Obj) => [...new Set([...Object.keys(x), ...Object.keys(y)])].filter(k => !same(x[k], y[k]));
  const element = isElement(a) && isElement(n);
  const typed = element && (a.attrs as Obj).type_id !== (b.attrs as Obj).type_id && alike('type_id', (n.attrs as Obj).type_id, (a.attrs as Obj).type_id);
  /** The fields that say the place, of the element and of its attributes. */
  const places = [[n, a, b], ...(element ? [[n.attrs, a.attrs, b.attrs]] : [])] as [Obj, Obj, Obj][];
  const hung = element && goesWithHost(a as unknown as CanonicalElement);
  const placed = (side: 1 | 2) => places.every(p => changed(p[1], p[2]).every(k => !PLACE.has(k) || (hung && k !== 'hostId' && k !== 'host_id') || (p[0] !== n && !inFile(a, k)) || alike(k, p[0][k], p[side][k])));
  // (a door goes with its wall: its place is the one on the wall)
  const free = placed(1) || (element && !!a.hostId && !!(a.attrs as Obj).position && isSameElement(now as unknown as CanonicalElement, from as unknown as CanonicalElement));
  if (!free && !placed(2)) left = true;

  const pick = (x: Obj, y: Obj, z: Obj, top: boolean): Obj => {
    const out = { ...x };
    let kept = false;
    const put = (k: string) => { if (z[k] === undefined) delete out[k]; else out[k] = z[k]; };
    // (the attributes first: the drawn width goes by them)
    for (const k of changed(y, z).sort((p, q) => Number(q === 'attrs') - Number(p === 'attrs'))) {
      if (PLACE.has(k)) { if (free) put(k); }
      else if (isObj(y[k]) && isObj(z[k]) && isObj(x[k])) {
        const was = left;
        left = false;
        out[k] = pick(x[k] as Obj, y[k] as Obj, z[k] as Obj, false);
        kept = left;
        left ||= was;
      }
      else if (alike(k, x[k], y[k]) || (!top && !inFile(a, k)) || (!top && typed && follows?.(now, k))) put(k);
      // What is drawn of an attribute that went back goes back with it
      else if (top && element && !kept && changed(a.attrs as Obj, b.attrs as Obj).some(c => !PLACE.has(c))) put(k);
      else if (!alike(k, x[k], z[k]) && !(top && element && kept)) left = true;
    }
    return out;
  };
  return { next: pick(n, a, b, true) as T, left };
}

/**
 * The step `from` → `to` (by id, null = absent) as a patch on `now`: what is
 * gone since stays gone, what came back since stays as it is, and what someone
 * else made, moved (not `isSame`) or changed since is neither removed nor
 * changed back.
 */
export function rebaseStep<T extends object>(
  now: ReadonlyMap<string, T>,
  from: ReadonlyMap<string, T | null>,
  to: ReadonlyMap<string, T | null>,
  isSame: (a: T, b: T) => boolean = () => true,
  { edit, follows }: { /** An edit made on an older state, not an undo: it wins over what others changed. */ edit?: boolean; follows?: (now: T, key: string) => boolean } = {},
): Map<string, T | null> {
  const patch = new Map<string, T | null>();
  for (const id of new Set([...from.keys(), ...to.keys()])) {
    const cur = now.get(id), a = from.get(id) ?? null, b = to.get(id) ?? null;
    if (a && b) { if (cur && !same(a, b)) patch.set(id, edit ? applyChange(cur, a, b) : stepOn(cur, a, b, follows).next); }
    else if (a) { if (cur && (edit ? isSame(cur, a) : isUntouched(cur, a, isSame))) patch.set(id, null); }
    else if (b && !cur) patch.set(id, b);
  }
  return patch;
}

/** rebaseStep for lists of rows with an id (a row that comes back goes after the one before it in `to`); `keep` names rows not to remove, `isSame` and `edit` as in rebaseStep. */
export function rebaseList<T extends { id: string }>(now: T[], from: T[], to: T[], keep: (id: string) => boolean = () => false, isSame?: (a: T, b: T) => boolean, edit?: boolean): T[] {
  const map = (rows: T[]) => new Map(rows.map(r => [r.id, r]));
  const patch = rebaseStep(map(now), map(from), map(to), isSame, { edit });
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
