/**
 * Typed dimensions while drawing or moving (Revit's listening dimension):
 * type a number for the length along the cursor direction, Tab to the angle
 * field, Enter to place. A bare number is in the unit shown; a unit may follow
 * it (200mm, 3.6m, 5'-6"). As in CAD, @3,2 is 3 across and 2 up from the last
 * point and @5<45 is 5 long at 45°. A key that means nothing in a value is
 * refused with a notice, never dropped (@3,2 once became 32).
 */
import type { TypedInput } from '../state/editorTypes.ts';
import type { Point } from '../model/elements.ts';
import type { ProjectUnit } from '../types.ts';
import { plain, readNumber } from '../utils/units.ts';
import { readTypedLength } from '../utils/lengthText.ts';
import { showNotice } from '../state/modifyUi.ts';

/** Keys that start a typed value; once open, a sign and feet/inch marks too.
 *  (Space stays pan, '-' stays zoom-out until a value is open.) */
const START_CHAR = /^[0-9.]$/;
const NUMBER_CHAR = /^[0-9.,\-'"]$/;
/** A number with the letters of a unit after it, as far as typed ("200m" on the way to "200mm"). */
const WITH_UNIT = /^-?[\d.,]*\d[.,]?(m|mm|c|cm|f|ft|i|in)$/i;

/** `key` goes on the value typed so far (`cur`): a digit, a mark, or a letter of a unit. */
export const typesInto = (cur: string, key: string): boolean => NUMBER_CHAR.test(key)
  // The fraction of 1'-6 1/2"; elsewhere the space bar still pans
  || (key === '/' && /\d$/.test(cur)) || (key === ' ' && cur.includes("'") && !cur.endsWith(' '))
  || (key.length === 1 && WITH_UNIT.test(cur + key));

/** The key as a plain character: full-width ones from Chinese input too. */
export const plainKey = (key: string): string => (key.length === 1 && key !== ' ' ? plain(key) || key : key);

/** A key that means nothing in a value being typed. Space pans and ? opens the help; a letter
 *  is a shortcut only while nothing is typed yet (`started`), or 3x would drop the wall. */
export const strayKey = (key: string, started: boolean): boolean => key.length === 1 && !/[ ?]/.test(key) && (started || !/\p{L}/u.test(key));

export interface TypedKeyResult {
  /** The key was consumed. */
  handled: boolean;
  /** Next typed state (undefined = cleared). */
  typed: TypedInput | undefined;
  /** Enter with a length: place the point. */
  commit?: boolean;
}

/** What the tool can take besides a length: `point` (@ΔX,ΔY and an angle), `offset` (only @ΔX,ΔY), or one number. */
export type TypedTakes = 'point' | 'offset' | 'number';

export function typedKey(e: KeyboardEvent, typed: TypedInput | undefined, takes: TypedTakes = 'point'): TypedKeyResult {
  if (e.ctrlKey || e.metaKey || e.altKey) return { handled: false, typed };
  const refuse = (key = 'notice.typedKey') => { showNotice(key, { key: e.key }); return { handled: true, typed }; };
  const key = plainKey(e.key);
  if (key === '@') {
    if (typed) return refuse();
    if (takes === 'number') return refuse('notice.typedOneNumber');
    return { handled: true, typed: { length: '', angle: '', field: 'length', relative: true } };
  }
  if (typed?.relative && key === ',') {
    if (typed.field === 'angle') return refuse();
    return { handled: true, typed: { ...typed, field: 'angle' } };
  }
  if (typed && key === '<') {
    if (takes !== 'point' || typed.field === 'angle') return refuse();
    return { handled: true, typed: { length: typed.length, angle: '', field: 'angle' } };
  }
  const cur = typed ?? { length: '', angle: '', field: 'length' as const };
  if (typed ? typesInto(cur[cur.field], key) : START_CHAR.test(key)) {
    const v = cur[cur.field] + key;
    return { handled: true, typed: { ...cur, [cur.field]: v } };
  }
  if (e.key === 'Tab') {
    return { handled: true, typed: { ...cur, field: cur.field === 'length' ? 'angle' : 'length' } };
  }
  if (!typed) return { handled: false, typed };
  if (e.key === 'Backspace') {
    const v = cur[cur.field].slice(0, -1);
    const next = { ...cur, [cur.field]: v };
    if (next.length === '' && next.angle === '') return { handled: true, typed: undefined };
    // Back over the comma
    return { handled: true, typed: typed.relative && typed.angle === '' && typed.field === 'angle' ? { ...typed, field: 'length' } : next };
  }
  if (e.key === 'Escape') return { handled: true, typed: undefined };
  if (e.key === 'Enter') {
    const commit = complete(typed);
    if (!commit && (typed.length || typed.angle)) showNotice('notice.typedUnread', { text: `${typed.length}${typed.angle && ' '}${typed.angle}` });
    return { handled: true, typed, commit };
  }
  if (strayKey(e.key, !!(typed.length || typed.angle || typed.relative))) return refuse();
  return { handled: false, typed };
}

/** Enter places: something is typed, and none of it is half a number. */
export function complete({ length, angle }: Pick<TypedInput, 'length' | 'angle'>): boolean {
  const ok = (s: string) => s === '' || parseTypedLength(s, 'm') !== null;
  return (length !== '' || angle !== '') && ok(length) && ok(angle);
}

/** A typed length (bare: in the display unit) in project units. */
export function parseTypedLength(raw: string, project: ProjectUnit, built = false): number | null {
  return readTypedLength(raw, project, built)?.value ?? null;
}

/** A length typed as 0, or @0,0: it leads nowhere. `rect`: neither side may be 0. */
export function isTypedZero(typed: TypedInput, project: ProjectUnit, rect = false): boolean {
  const zero = (s: string) => { const v = parseTypedLength(s, project); return v !== null && Math.abs(v) < 1e-9; };
  if (typed.relative) return [typed.length, typed.angle].every(s => s === '' || zero(s));
  return zero(typed.length) || (rect && zero(typed.angle));
}

/** Enter did nothing with the typed value: says why (typedKey says it of half a number). `moving`: a distance, nothing drawn. */
export function sayNotPlaced(typed: TypedInput, project: ProjectUnit, { rect = false, moving = false } = {}): void {
  if (isTypedZero(typed, project, rect)) showNotice(moving ? 'input.zeroDistance' : 'input.zeroLength');
}

/** Whether the values typed are read as the size of what is drawn (readTypedLength). ΔX and ΔY are one
 *  measure: small ones are metres (@3,2) only when neither can be mm (@3000,5). */
export function readsAsBuilt(typed: Pick<TypedInput, 'length' | 'angle' | 'relative'>, unit: ProjectUnit, built = false): boolean {
  return built && (!typed.relative || [typed.length, typed.angle].every(s => {
    const read = readTypedLength(s, unit, true);
    return !read || !read.bare || read.unit === 'm' || read.value === 0;
  }));
}

/** @ΔX,ΔY from `anchor` (a value left out is 0). `built`: they span something being drawn. */
export function offsetFrom(anchor: Point, typed: { length: string; angle: string }, unit: ProjectUnit, built = false): Point {
  const asBuilt = readsAsBuilt({ ...typed, relative: true }, unit, built);
  return { x: anchor.x + (parseTypedLength(typed.length, unit, asBuilt) ?? 0), y: anchor.y + (parseTypedLength(typed.angle, unit, asBuilt) ?? 0) };
}

/** The point the typed values describe from `anchor`: length along the typed
 *  angle (degrees CCW from +X) or, without one, toward the cursor. */
export function resolveTypedPoint(
  anchor: Point,
  cursor: Point | null,
  typed: TypedInput,
  unit: ProjectUnit,
  /** Something is drawn at this length (readTypedLength). */
  built = false,
): Point | null {
  if (typed.relative) return offsetFrom(anchor, typed, unit, built);
  const angle = readNumber(typed.angle);
  let dir: Point;
  if (angle !== null) {
    const a = angle * Math.PI / 180;
    dir = { x: Math.cos(a), y: Math.sin(a) };
  } else {
    const dx = (cursor?.x ?? anchor.x + 1) - anchor.x, dy = (cursor?.y ?? anchor.y) - anchor.y;
    const len = Math.hypot(dx, dy);
    dir = len > 1e-9 ? { x: dx / len, y: dy / len } : { x: 1, y: 0 };
  }
  const len = parseTypedLength(typed.length, unit, built)
    ?? (cursor ? Math.hypot(cursor.x - anchor.x, cursor.y - anchor.y) : null);
  if (len == null || Math.abs(len) < 1e-9) return null;
  return { x: clean(anchor.x + dir.x * len), y: clean(anchor.y + dir.y * len) };
}

const clean = (v: number) => Math.round(v * 1e9) / 1e9;

/** Rectangle variant: length = width along X, angle field = height along Y;
 *  signs follow the cursor's quadrant around the first corner. */
export function resolveTypedRectCorner(
  anchor: Point,
  cursor: Point | null,
  typed: TypedInput,
  unit: ProjectUnit,
): Point | null {
  if (typed.relative) return offsetFrom(anchor, typed, unit, true);
  const sx = cursor && cursor.x < anchor.x ? -1 : 1;
  const sy = cursor && cursor.y < anchor.y ? -1 : 1;
  const w = parseTypedLength(typed.length, unit, true) ?? (cursor ? Math.abs(cursor.x - anchor.x) : null);
  const h = parseTypedLength(typed.angle, unit, true) ?? (cursor ? Math.abs(cursor.y - anchor.y) : null);
  if (w == null || h == null || Math.abs(w) < 1e-9 || Math.abs(h) < 1e-9) return null;
  return { x: anchor.x + sx * Math.abs(w), y: anchor.y + sy * Math.abs(h) };
}
