/**
 * A typed length read for a field: units after the number, what the field can
 * hold, and millimetres typed where metres are shown (or the other way round).
 */
import type { ProjectUnit } from '../types.ts';
import { displayUnitOf, type LengthKind } from './displayUnit.ts';
import { convertLength, readLength, unitsPerMetreOf, type TypedLength } from './units.ts';

/** What a field can hold, in the project's unit. */
export interface LengthLimit {
  min?: number;
  max?: number;
  /** Refuses 0 and below. */
  positive?: boolean;
  /** Beyond `max` with a unit typed after it is taken as meant. */
  soft?: boolean;
  /** Largest value a bare number may become when it is read as metres in a mm field (`max` unless given). */
  asMetres?: number;
  /** Bare numbers with a decimal point below this are metres in a mm field (10 unless given). */
  pointBelow?: number;
  /** A whole number too small to be mm is refused, never read as metres (thicknesses). */
  noWhole?: boolean;
  /** i18n key said instead of "At most …" (gets `max`). */
  tooLarge?: string;
}

/** An i18n key with its values. */
export interface FieldMessage { key: string; values?: Record<string, string> }

export type LengthReading = { value: number; note?: FieldMessage } | { error: FieldMessage };

/** Text of a length for messages: `200 mm`, `0.2 m`. */
export function lengthText(value: number, from: ProjectUnit, to: ProjectUnit): string {
  return `${Number(convertLength(value, from, to).toPrecision(to === 'ft' || to === 'in' ? 4 : 6))} ${to}`;
}

/** What to say to a text that is no length, with examples in the unit shown. */
export const notLengthKey = (project: ProjectUnit): string => (/^(ft|in)$/.test(displayUnitOf(project)) ? 'input.notLengthFeet' : 'input.notLength');

/** A bare number this large can't be metres: 3500 is millimetres. */
const NOT_METRES = 1000;
/** Nor is a small number typed with a decimal point millimetres: 4.5 is metres, and so is 4.0. */
export const notMillimetres = (r: TypedLength, below: number) => !!r.point && Math.abs(r.value) < below;

/**
 * Reads what was typed into a length field. A bare number is in the unit shown,
 * unless the field can't hold that and can hold it as mm (or m): then it is
 * that, with a note saying so. `exact`: never the other unit (steps of the wheel).
 */
export function readLengthField(raw: string, project: ProjectUnit, limit: LengthLimit = {}, kind?: LengthKind, exact = false): LengthReading {
  const shown = displayUnitOf(project, kind);
  const read = readLength(raw, shown);
  if (!read) return { error: { key: notLengthKey(project) } };
  const over = (v: number) => limit.max !== undefined && Math.abs(v) > limit.max * (1 + 1e-9);
  const under = (v: number) => limit.min !== undefined && v < limit.min * (1 - 1e-9);
  const refused = (v: number) => over(v) || under(v) || (!!limit.positive && v <= 0);
  const value = convertLength(read.value, read.unit, project);
  if (read.bare && !exact && (shown === 'm' || shown === 'mm')) {
    const other = shown === 'm' ? 'mm' : 'm';
    const alt = convertLength(read.value, other, project);
    const absurd = shown === 'm' ? over(value) || Math.abs(read.value) >= NOT_METRES
      : notMillimetres(read, limit.pointBelow ?? 10) || value > 0 && under(value) && !limit.noWhole;
    const tooBig = shown === 'mm' && limit.asMetres !== undefined && Math.abs(alt) > limit.asMetres * (1 + 1e-9);
    if (absurd && !tooBig && !refused(alt)) {
      return { value: alt, note: { key: 'input.readAs', values: { typed: `${read.value} ${other}`, value: lengthText(alt, project, shown) } } };
    }
  }
  // 6.5 meant metres, and that is more than the field takes
  if (read.bare && !exact && shown === 'mm' && notMillimetres(read, limit.pointBelow ?? 10) && under(value) && value > 0) {
    const most = Math.min(limit.max ?? Infinity, limit.asMetres ?? Infinity);
    if (convertLength(read.value, 'm', project) > most) return { error: { key: limit.tooLarge && most === limit.max ? limit.tooLarge : 'input.tooLarge', values: { max: lengthText(most, project, shown) } } };
  }
  if (limit.positive && value <= 0) return { error: { key: 'input.positive' } };
  if (under(value)) return { error: limit.min === 0 ? { key: 'input.notNegative' } : { key: 'input.tooSmall', values: { min: lengthText(limit.min!, project, shown) } } };
  if (over(value) && !(limit.soft && (exact || !read.bare))) return { error: { key: limit.tooLarge ?? 'input.tooLarge', values: { max: lengthText(limit.max!, project, shown) } } };
  return { value };
}

/** Nothing built is shorter than this many mm: 5 is metres, as in the Length box of a wall. */
const SHORTEST_BUILT = 50;

/** A length typed at the cursor, in project units, and the unit it was read in; null while it isn't one.
 *  `built`: the size of something being drawn (a wall, a slab edge, a pipe run), not a distance to move or a coordinate. */
export function readTypedLength(raw: string, project: ProjectUnit, built = false): { value: number; unit: ProjectUnit; bare: boolean } | null {
  const read = readLength(raw, displayUnitOf(project));
  if (!read) return null;
  const unit = !read.bare ? read.unit
    : read.unit === 'm' && Math.abs(read.value) >= NOT_METRES ? 'mm'
    : read.unit === 'mm' && (notMillimetres(read, 100) || (built && read.value !== 0 && Math.abs(read.value) < SHORTEST_BUILT)) ? 'm' : read.unit;
  return { value: convertLength(read.value, unit, project), unit, bare: read.bare };
}

/** The unit to write after a length being typed: the one it is read in, none when it has its own. */
export function typedUnit(raw: string, project: ProjectUnit, built = false): string {
  const read = readTypedLength(raw, project, built);
  return read ? (read.bare ? read.unit : '') : /[a-z'"]/i.test(raw) ? '' : displayUnitOf(project);
}

/** What follows a length being typed: its unit, and the result where it is read in another one than shown (`5` → ` m = 5000 mm`). */
export function typedReading(raw: string, project: ProjectUnit, built = false): string {
  const unit = typedUnit(raw, project, built), shown = displayUnitOf(project);
  const read = unit && unit !== shown ? readTypedLength(raw, project, built) : null;
  return `${unit && ` ${unit}`}${read ? ` = ${lengthText(read.value, project, shown)}` : ''}`;
}

/** Largest size of a field that isn't a typing slip, in metres (`table/key` before `key`). */
const MAX_METRES: Record<string, number> = {
  thickness: 1, 'foundation/thickness': 5, 'wall/thickness': 2, 'structure_wall/thickness': 2, 'roof/thickness': 2, 'stair_landing/thickness': 2,
  'slab/thickness': 4, 'structure_slab/thickness': 4,
  insulation_thickness: 1, flange: 1, web: 1, root_radius: 1, frame_width: 1,
  mullion_width: 2, mullion_depth: 2, baluster_size: 1, top_rail_size: 1, cable_size: 1,
  width: 20, size_x: 20, size_y: 20, 'foundation/length': 100, length: 100, height: 100,
  __dormer_width: 50, __dormer_front: 20, __overhang: 20, deck_rise: 50,
  distance: 100, spacing: 50, u_spacing: 50, v_spacing: 50, baluster_spacing: 5,
};
/** Largest size a bare number is read as metres for where mm are shown: 3 is no 3 m thick web. */
const AS_METRES: Record<string, number> = {
  flange: 0.2, web: 0.2, root_radius: 0.2, thickness: 0.2, insulation_thickness: 0.5, cable_size: 0.2,
  frame_width: 0.5, mullion_width: 0.5, mullion_depth: 0.5, baluster_size: 0.3, top_rail_size: 0.3, baluster_spacing: 2,
  size_x: 3, size_y: 3, 'column/size_x': 2, 'column/size_y': 2, 'structure_column/size_x': 2, 'structure_column/size_y': 2,
  'beam/size_x': 2, 'brace/size_x': 2, 'brace/size_y': 2,
  'stair/width': 5, 'stair_run/width': 5, 'ramp/width': 10, 'door/width': 6, 'door/height': 6, 'railing/height': 3, 'furniture/height': 3,
};
/** A layer of a type, by model units per metre: 0.24 is 240 mm; whole numbers and 1.5 are mm, a 0.2 mm membrane is typed with its unit. */
export const LAYER_LIMIT = (upm: number): LengthLimit => ({ positive: true, min: 0.0001 * upm, max: upm, pointBelow: 1, noWhole: true });
/** The length of a wall: under 50 mm it is a typing slip, metres. */
export const WALL_LENGTH_LIMIT = (upm: number): LengthLimit => ({ positive: true, min: SHORTEST_BUILT / 1000 * upm, pointBelow: 100, asMetres: 100 * upm });
const OPENINGS = new Set(['door', 'window', 'opening']);
/** Main sizes and spacings: never under a centimetre, so 1.5 in a mm box is metres. */
const MAIN = new Set(['width', 'length', 'height', 'deck_rise', 'size_x', 'size_y', 'spacing', 'u_spacing', 'v_spacing']);
/** Built parts: at least a centimetre thick (a steel web may be a millimetre). */
const THICK = new Set(['wall', 'structure_wall', 'slab', 'structure_slab', 'roof', 'foundation', 'stair_landing']);

/** The limit of a table's length field (sizes; offsets and heights when bare numbers are beyond 100 m).
 *  `kind`: of a foundation; the thickness of a pile is its depth. */
export function lengthLimitOf(table: string, key: string, project: ProjectUnit, kind?: string): LengthLimit {
  const upm = unitsPerMetreOf(project);
  const t = table.replace(/_type$/, '');
  if (t === 'foundation' && key === 'thickness' && kind === 'pile') return { min: 0.1 * upm, max: 100 * upm, positive: true, pointBelow: 100 };
  const max = MAX_METRES[`${t}/${key}`] ?? MAX_METRES[key];
  if (max === undefined) return /offset$|_z$/.test(key) ? { max: 100 * upm, soft: true } : {};
  // An offset distance may be a few mm, but 1.5 is still metres
  if (key === 'distance') return { max: max * upm, positive: true };
  const built = THICK.has(t) && key === 'thickness', main = MAIN.has(key);
  const asMetres = built ? max : AS_METRES[`${t}/${key}`] ?? AS_METRES[key] ?? max;
  const shared = { max: max * upm, asMetres: asMetres * upm };
  if (key === 'insulation_thickness' || key === 'root_radius' || key === '__overhang' || key === 'cable_size') return { min: 0, ...shared };
  const min = OPENINGS.has(t) && (key === 'width' || key === 'height') ? 0.1 : main || built ? 0.01 : 0.001;
  return { min: min * upm, ...shared, positive: true, ...(main ? { pointBelow: 100 } : {}), ...(/thickness$|^web$|^flange$/.test(key) ? { noWhole: true } : {}) };
}
