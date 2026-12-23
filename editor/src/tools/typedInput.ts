/**
 * Typed dimensions while drawing or moving (Revit's listening dimension):
 * type a number for the length along the cursor direction, Tab to the angle
 * field, Enter to place. A bare number is in the unit shown; a unit may follow
 * it (200mm, 3.6m, 5'-6").
 */
import type { TypedInput } from '../state/editorTypes.ts';
import type { Point } from '../model/elements.ts';
import type { ProjectUnit } from '../types.ts';
import { readNumber } from '../utils/units.ts';
import { showNotice } from '../state/modifyUi.ts';
import { notLengthKey, readTypedLength } from '../utils/lengthText.ts';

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

export interface TypedKeyResult {
  /** The key was consumed. */
  handled: boolean;
  /** Next typed state (undefined = cleared). */
  typed: TypedInput | undefined;
  /** Enter with a length: place the point. */
  commit?: boolean;
}

export function typedKey(e: KeyboardEvent, typed: TypedInput | undefined): TypedKeyResult {
  if (e.ctrlKey || e.metaKey || e.altKey) return { handled: false, typed };
  const cur = typed ?? { length: '', angle: '', field: 'length' as const };
  if (typed ? typesInto(cur[cur.field], e.key) : START_CHAR.test(e.key)) {
    const v = cur[cur.field] + e.key;
    return { handled: true, typed: { ...cur, [cur.field]: v } };
  }
  if (e.key === 'Tab') {
    return { handled: true, typed: { ...cur, field: cur.field === 'length' ? 'angle' : 'length' } };
  }
  if (!typed) return { handled: false, typed };
  if (e.key === 'Backspace') {
    const v = cur[cur.field].slice(0, -1);
    const next = { ...cur, [cur.field]: v };
    return { handled: true, typed: next.length === '' && next.angle === '' ? undefined : next };
  }
  if (e.key === 'Escape') return { handled: true, typed: undefined };
  if (e.key === 'Enter') return { handled: true, typed, commit: complete(typed) };
  return { handled: false, typed };
}

/** Enter places: something is typed, and none of it is half a number. */
function complete({ length, angle }: TypedInput): boolean {
  const ok = (s: string) => s === '' || parseTypedLength(s, 'm') !== null;
  return (length !== '' || angle !== '') && ok(length) && ok(angle);
}

/** A typed length (bare: in the display unit) in project units. */
export function parseTypedLength(raw: string, project: ProjectUnit, built = false): number | null {
  return readTypedLength(raw, project, built)?.value ?? null;
}

/** Enter did nothing with the typed value: says why. `moving`: a distance, nothing drawn. */
export function sayNotPlaced(typed: TypedInput, project: ProjectUnit, { rect = false, moving = false } = {}): void {
  const lengths = (rect ? [typed.length, typed.angle] : [typed.length]).filter(s => s !== '').map(s => parseTypedLength(s, project));
  if (lengths.includes(null)) showNotice(notLengthKey(project));
  else if (lengths.some(v => Math.abs(v!) < 1e-9)) showNotice(moving ? 'input.zeroDistance' : 'input.zeroLength');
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
  return { x: anchor.x + dir.x * len, y: anchor.y + dir.y * len };
}

/** Rectangle variant: length = width along X, angle field = height along Y;
 *  signs follow the cursor's quadrant around the first corner. */
export function resolveTypedRectCorner(
  anchor: Point,
  cursor: Point | null,
  typed: TypedInput,
  unit: ProjectUnit,
): Point | null {
  const sx = cursor && cursor.x < anchor.x ? -1 : 1;
  const sy = cursor && cursor.y < anchor.y ? -1 : 1;
  const w = parseTypedLength(typed.length, unit, true) ?? (cursor ? Math.abs(cursor.x - anchor.x) : null);
  const h = parseTypedLength(typed.angle, unit, true) ?? (cursor ? Math.abs(cursor.y - anchor.y) : null);
  if (w == null || h == null || Math.abs(w) < 1e-9 || Math.abs(h) < 1e-9) return null;
  return { x: anchor.x + sx * Math.abs(w), y: anchor.y + sy * Math.abs(h) };
}
