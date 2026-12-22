/**
 * A typed length read for a field: units after the number, what the field can
 * hold, and millimetres typed where metres are shown (or the other way round).
 */
import type { ProjectUnit } from '../types.ts';
import { displayUnitOf, type LengthKind } from './displayUnit.ts';
import { convertLength, readLength, unitsPerMetreOf } from './units.ts';

/** What a field can hold, in the project's unit. */
export interface LengthLimit {
  min?: number;
  max?: number;
  /** Refuses 0 and below. */
  positive?: boolean;
  /** Beyond `max` with a unit typed after it is taken as meant. */
  soft?: boolean;
  /** i18n key said instead of "At most …" (gets `max`). */
  tooLarge?: string;
}

/** An i18n key with its values. */
export interface FieldMessage { key: string; values?: Record<string, string> }

export type LengthReading = { value: number; note?: FieldMessage } | { error: FieldMessage };

/** Text of a length for messages: `200 mm`, `0.2 m`. */
export function lengthText(value: number, from: ProjectUnit, to: ProjectUnit): string {
  return `${Number(convertLength(value, from, to).toPrecision(6))} ${to}`;
}

/** A bare number this large can't be metres: 3500 is millimetres. */
const NOT_METRES = 1000;
/** Nor is a small fraction millimetres: 3.6 is metres. */
const notMillimetres = (v: number, below: number) => !Number.isInteger(v) && Math.abs(v) < below;

/**
 * Reads what was typed into a length field. A bare number is in the unit shown,
 * unless the field can't hold that and can hold it as mm (or m): then it is
 * that, with a note saying so. `exact`: never the other unit (steps of the wheel).
 */
export function readLengthField(raw: string, project: ProjectUnit, limit: LengthLimit = {}, kind?: LengthKind, exact = false): LengthReading {
  const shown = displayUnitOf(project, kind);
  const read = readLength(raw, shown);
  if (!read) return { error: { key: 'input.notLength' } };
  const over = (v: number) => limit.max !== undefined && Math.abs(v) > limit.max * (1 + 1e-9);
  const under = (v: number) => limit.min !== undefined && v < limit.min * (1 - 1e-9);
  const refused = (v: number) => over(v) || under(v) || (!!limit.positive && v <= 0);
  const value = convertLength(read.value, read.unit, project);
  if (read.bare && !exact && (shown === 'm' || shown === 'mm')) {
    const other = shown === 'm' ? 'mm' : 'm';
    const alt = convertLength(read.value, other, project);
    const absurd = shown === 'm' ? over(value) || Math.abs(read.value) >= NOT_METRES : value > 0 && under(value) || !limit.min && notMillimetres(read.value, 10);
    if (absurd && !refused(alt)) {
      return { value: alt, note: { key: 'input.readAs', values: { typed: `${read.value} ${other}`, value: lengthText(alt, project, shown) } } };
    }
  }
  if (limit.positive && value <= 0) return { error: { key: 'input.positive' } };
  if (under(value)) return { error: limit.min === 0 ? { key: 'input.notNegative' } : { key: 'input.tooSmall', values: { min: lengthText(limit.min!, project, shown) } } };
  if (over(value) && !(limit.soft && (exact || !read.bare))) return { error: { key: limit.tooLarge ?? 'input.tooLarge', values: { max: lengthText(limit.max!, project, shown) } } };
  return { value };
}

/** A length typed at the cursor, in project units, and the unit it was read in; null while it isn't one. */
export function readTypedLength(raw: string, project: ProjectUnit): { value: number; unit: ProjectUnit; bare: boolean } | null {
  const read = readLength(raw, displayUnitOf(project));
  if (!read) return null;
  const unit = !read.bare ? read.unit
    : read.unit === 'm' && Math.abs(read.value) >= NOT_METRES ? 'mm'
    : read.unit === 'mm' && notMillimetres(read.value, 100) ? 'm' : read.unit;
  return { value: convertLength(read.value, unit, project), unit, bare: read.bare };
}

/** The unit to write after a length being typed: the one it is read in, none when it has its own. */
export function typedUnit(raw: string, project: ProjectUnit): string {
  const read = readTypedLength(raw, project);
  return read ? (read.bare ? read.unit : '') : /[a-z'"]/i.test(raw) ? '' : displayUnitOf(project);
}

/** Largest size of a field that isn't a typing slip, in metres. */
const MAX_METRES: Record<string, number> = {
  thickness: 5, 'foundation.thickness': 100, insulation_thickness: 1, flange: 1, web: 1, root_radius: 1, frame_width: 1,
  mullion_width: 2, mullion_depth: 2, baluster_size: 1, top_rail_size: 1, cable_size: 1,
  width: 20, size_x: 20, size_y: 20, 'foundation.length': 100, length: 100, height: 100,
  __dormer_width: 50, __dormer_front: 20, __overhang: 20,
  distance: 100, spacing: 50, u_spacing: 50, v_spacing: 50, baluster_spacing: 5,
};
const OPENINGS = new Set(['door', 'window', 'opening']);
/** Main sizes and spacings: never under a centimetre, so 1.5 in a mm box is metres. */
const MAIN = new Set(['width', 'length', 'height', 'size_x', 'size_y', 'spacing', 'u_spacing', 'v_spacing']);
/** Built parts: at least a centimetre thick (a steel web may be a millimetre). */
const THICK = new Set(['wall', 'structure_wall', 'slab', 'structure_slab', 'roof', 'foundation', 'stair_landing']);

/** The limit of a table's length field (sizes; offsets and heights when bare numbers are beyond 100 m). */
export function lengthLimitOf(table: string, key: string, project: ProjectUnit): LengthLimit {
  const upm = unitsPerMetreOf(project);
  const t = table.replace(/_type$/, '');
  const max = MAX_METRES[`${t}.${key}`] ?? MAX_METRES[key];
  if (max === undefined) return /offset$|_z$/.test(key) ? { max: 100 * upm, soft: true } : {};
  const min = OPENINGS.has(t) && (key === 'width' || key === 'height') ? 0.1 : MAIN.has(key) || THICK.has(t) && key === 'thickness' ? 0.01 : 0.001;
  // An offset distance may be a few mm, but 1.5 is still metres
  if (key === 'distance') return { max: max * upm, positive: true };
  const mayBeZero = key === 'insulation_thickness' || key === 'root_radius' || key === '__overhang' || key === 'cable_size';
  return mayBeZero ? { min: 0, max: max * upm } : { min: min * upm, max: max * upm, positive: true };
}

