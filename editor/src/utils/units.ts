// Project unit helpers.
//
// BimDown is "store-as-displayed": every coordinate in CSV / GeoJSON is in the
// unit declared by `project_metadata.json::units`. The editor never converts
// stored values; the screen may show another unit (utils/displayUnit.ts).

import type { ProjectUnit } from '../types.ts';
import { displayUnitOf } from './displayUnit.ts';

const VALID_UNITS: readonly ProjectUnit[] = ['m', 'ft', 'in', 'mm'];

/** Read the project's declared unit. Defaults to `'m'` for projects that
 *  predate the units field (or when no project is loaded). */
export function getProjectUnits(state: { project: { metadata?: { units?: string } } | null }): ProjectUnit {
  const raw = state.project?.metadata?.units;
  if (typeof raw === 'string' && (VALID_UNITS as readonly string[]).includes(raw)) {
    return raw as ProjectUnit;
  }
  return 'm';
}

/** Model units per metre (1000 for mm). */
export function unitsPerMetreOf(unit: ProjectUnit): number {
  return unit === 'mm' ? 1000 : unit === 'ft' ? 1 / 0.3048 : unit === 'in' ? 1 / 0.0254 : 1;
}

/** Suffix string to render next to numeric inputs, prefixed by a leading space
 *  so it composes cleanly with adjacent text (e.g. `'1.5' + ' m'`). */
export function getUnitSuffix(unit: ProjectUnit): string {
  switch (unit) {
    case 'm':  return ' m';
    case 'ft': return ' ft';
    case 'in': return ' in';
    case 'mm': return ' mm';
  }
}

/** Parse user input that may be imperial notation (`5'-6"`, `5'6"`, `5' 6"`,
 *  `5'`, `6"`, `5.5'`) and return the numeric value in `target` units. Plain
 *  decimal strings (no `'` or `"`) fall through to a normal float parse so the
 *  caller can stay agnostic.
 *
 *  Returns `null` for empty / unparsable input.
 */
export function parseImperialLength(raw: string, target: 'ft' | 'in'): number | null {
  const trimmed = raw.trim();
  if (trimmed === '' || trimmed === '-') return null;
  let sign = 1;
  let body = trimmed;
  if (body.startsWith('-') && (body.includes("'") || body.includes('"'))) {
    sign = -1;
    body = body.slice(1).trim();
  }
  if (!body.includes("'") && !body.includes('"')) {
    const n = parseFloat(trimmed);
    return Number.isFinite(n) ? n : null;
  }
  const m = body.match(/^(?:(\d+(?:\.\d+)?)\s*')?\s*-?\s*(?:(\d+(?:\.\d+)?)\s*")?$/);
  if (!m || (!m[1] && !m[2])) return null;
  const feet = m[1] ? parseFloat(m[1]) : 0;
  const inches = m[2] ? parseFloat(m[2]) : 0;
  const totalInches = feet * 12 + inches;
  return sign * (target === 'ft' ? totalInches / 12 : totalInches);
}

const LENGTH_SUFFIXES: Record<string, { unit: ProjectUnit; factor?: number }> = {
  mm: { unit: 'mm' }, '毫米': { unit: 'mm' },
  cm: { unit: 'mm', factor: 10 }, '厘米': { unit: 'mm', factor: 10 },
  m: { unit: 'm' }, '米': { unit: 'm' },
  ft: { unit: 'ft' }, feet: { unit: 'ft' }, '英尺': { unit: 'ft' },
  in: { unit: 'in' }, inch: { unit: 'in' }, inches: { unit: 'in' }, '英寸': { unit: 'in' },
};

/**
 * A length as written on a drawing: `12000`, `12,000`, `12000mm`, `12 m`,
 * `39.4 ft`, `39'-4"`. A bare number is in `fallback` units. Null when it isn't
 * a positive length.
 */
export function parseLength(raw: string, fallback: ProjectUnit): { value: number; unit: ProjectUnit } | null {
  const text = raw.trim().toLowerCase().replace(/[’′]/g, "'").replace(/[”″]/g, '"').replace(/,(?=\d{3}(?!\d))/g, '');
  let value: number | null, unit = fallback;
  if (/['"]/.test(text)) {
    unit = text.includes("'") ? 'ft' : 'in';
    value = parseImperialLength(text, unit as 'ft' | 'in');
  } else {
    const m = text.match(/^(\d+\.?\d*|\.\d+)\s*(\D*)$/);
    const suffix = m?.[2] ? LENGTH_SUFFIXES[m[2]] : { unit: fallback };
    if (!m || !suffix) return null;
    unit = suffix.unit;
    value = Number(m[1]) * (suffix.factor ?? 1);
  }
  return value !== null && value > 0 && Number.isFinite(value) ? { value, unit } : null;
}

/** Unit label of a length field on screen (the display unit). */
export function shownUnitLabel(project: ProjectUnit): string {
  return displayUnitOf(project);
}

/** Convert a length between units. */
export function convertLength(value: number, from: ProjectUnit, to: ProjectUnit): number {
  return from === to ? value : (value / unitsPerMetreOf(from)) * unitsPerMetreOf(to);
}

/** A length on screen, in the display unit (utils/displayUnit.ts): `value` is in
 *  project units. Three decimals in metres (two from 10 m), two in feet and
 *  inches, whole millimetres. */
export function formatLength(value: number, project: ProjectUnit): string {
  const unit = displayUnitOf(project);
  if (!Number.isFinite(value)) return `0${getUnitSuffix(unit)}`;
  const v = convertLength(value, project, unit);
  return `${v.toFixed(unit === 'mm' ? 0 : unit === 'm' && Math.abs(v) < 10 ? 3 : 2)}${getUnitSuffix(unit)}`;
}

/** Format a level elevation on screen, in the display unit: one fixed precision
 *  per unit, so a floor list reads `0.000 m`, `4.000 m`, `12.000 m`. */
export function formatElevation(value: number, project: ProjectUnit): string {
  const unit = displayUnitOf(project);
  const v = Number.isFinite(value) ? convertLength(value, project, unit) : 0;
  const digits = unit === 'm' ? 3 : unit === 'mm' ? 0 : 2;
  // toFixed keeps the sign of a tiny negative (-0.000); elevation 0 reads as 0
  const text = Math.abs(v) < 0.5 * 10 ** -digits ? (0).toFixed(digits) : v.toFixed(digits);
  return `${text}${getUnitSuffix(unit)}`;
}
