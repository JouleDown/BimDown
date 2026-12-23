// Project unit helpers.
//
// BimDown is "store-as-displayed": every coordinate in CSV / GeoJSON is in the
// unit declared by `project_metadata.json::units`. The editor never converts
// stored values; the screen may show another unit (utils/displayUnit.ts).

import type { ProjectUnit } from '../types.ts';
import { displayUnitOf, type LengthKind } from './displayUnit.ts';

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

const MIXED = String.raw`(?:\d+[ -]+)?\d+\/[1-9]\d*|\d+\.?\d*|\.\d+`;
const IMPERIAL = new RegExp(String.raw`^(?:(${MIXED})\s*')?\s*-?\s*(?:(${MIXED})\s*"?)?$`);
const FRACTION = /^(?:(\d+)[ -]+)?(\d+)\/([1-9]\d*)$/;

/** `6`, `6.5`, `1/2`, `6 1/2`, `6-1/2` (one of MIXED). */
function readMixed(s: string): number {
  const f = s.match(FRACTION);
  return f ? Number(f[1] ?? 0) + Number(f[2]) / Number(f[3]) : Number(s);
}

/** Feet and inches written out, as marks: `1 ft 6 in`, `1'6''`; decimal commas and thousands as in readNumber. */
const withMarks = (s: string): string => s.replace(/''/g, '"')
  .replace(/\s*(feet|foot|ft|英尺)\.?/g, "'").replace(/\s*(inches|inch|in|英寸)\.?/g, '"')
  .replace(/(\d),(?=\d{3}(?!\d))/g, '$1').replace(/(\d),(?=\d)/g, '$1.');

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
  // Each part a decimal, a fraction or both (6 1/2); the inch mark may be left out after feet (5'6)
  const m = body.match(IMPERIAL);
  if (!m || (!m[1] && !m[2]) || (!m[1] && !body.endsWith('"'))) return null;
  const totalInches = (m[1] ? readMixed(m[1]) : 0) * 12 + (m[2] ? readMixed(m[2]) : 0);
  return sign * (target === 'ft' ? totalInches / 12 : totalInches);
}

const LENGTH_SUFFIXES: Record<string, { unit: ProjectUnit; factor?: number }> = {
  mm: { unit: 'mm' }, '毫米': { unit: 'mm' },
  cm: { unit: 'mm', factor: 10 }, '厘米': { unit: 'mm', factor: 10 },
  m: { unit: 'm' }, '米': { unit: 'm' },
};

/** Full-width digits and signs (Chinese input), curly marks and the real minus, as plain characters. */
export const plain = (raw: string) => raw.replace(/(\d)(?=[¼½¾⅐-⅞])/g, '$1 ').replace(/[’′＇]/g, "'").replace(/[”″＂]/g, '"').normalize('NFKC').replace(/⁄/g, '/').replace(/−/g, '-').replace(/。/g, '.').trim();

const hasThousands = (s: string) => /^[+-]?[1-9]\d{0,2}(,\d{3})+(\.\d*)?$/.test(s);

/** A typed number: `12,000` has thousands, `1,2` is 1.2. Null for anything else, never a part of it. */
export function readNumber(raw: string): number | null {
  let s = plain(raw);
  if (hasThousands(s)) s = s.replace(/,/g, '');
  else if (/^[^,.]*,[^,.]*$/.test(s)) s = s.replace(',', '.');
  return /^[+-]?(\d+\.?\d*|\.\d+)$/.test(s) ? Number(s) : null;
}

/** A length as read: `bare` without a unit of its own, `point` with a decimal point (`4.0` as well as `4.5`, not `4,000`). */
export interface TypedLength { value: number; unit: ProjectUnit; bare: boolean; point?: boolean }

/** A length as typed: `3000`, `200mm`, `-0.2 m`, `5'-6"`. A bare number is in `fallback` units (`bare`). */
export function readLength(raw: string, fallback: ProjectUnit): TypedLength | null {
  const text = plain(raw).toLowerCase();
  const marked = withMarks(text);
  if (/['"]/.test(marked)) {
    const unit = marked.includes("'") ? 'ft' : 'in';
    const value = parseImperialLength(marked, unit);
    return value === null ? null : { value, unit, bare: false };
  }
  // 6 1/2 where feet or inches are shown
  if (text.includes('/')) return (fallback === 'ft' || fallback === 'in') && FRACTION.test(text) ? { value: readMixed(text), unit: fallback, bare: true } : null;
  const m = text.match(/^([^a-z\u4e00-\u9fff]+)([a-z\u4e00-\u9fff]*)$/);
  const n = m ? readNumber(m[1]) : null;
  if (!m || n === null) return null;
  if (!m[2]) return { value: n, unit: fallback, bare: true, point: m[1].includes('.') || (m[1].includes(',') && !hasThousands(m[1])) };
  const suffix = Object.prototype.hasOwnProperty.call(LENGTH_SUFFIXES, m[2]) ? LENGTH_SUFFIXES[m[2]] : null;
  return suffix && { value: n * (suffix.factor ?? 1), unit: suffix.unit, bare: false };
}

/** A length as written on a drawing (`readLength`), null when it isn't positive. */
export function parseLength(raw: string, fallback: ProjectUnit): { value: number; unit: ProjectUnit } | null {
  const r = readLength(raw, fallback);
  return r && r.value > 0 ? { value: r.value, unit: r.unit } : null;
}

/** Unit label of a length field on screen (the display unit). */
export function shownUnitLabel(project: ProjectUnit, kind?: LengthKind): string {
  return displayUnitOf(project, kind);
}

/** Convert a length between units. */
export function convertLength(value: number, from: ProjectUnit, to: ProjectUnit): number {
  return from === to ? value : (value / unitsPerMetreOf(from)) * unitsPerMetreOf(to);
}

/** Feet and inches as on a drawing, to a quarter of an inch: `12'-0"`, `6"`, `-1'-6"`. */
export function feetInches(inches: number): string {
  const all = Math.round(Math.abs(inches) * 4) / 4, ft = Math.floor(all / 12);
  if (all === 0) return `0'-0"`;
  return `${inches < 0 && all > 0 ? '-' : ''}${ft > 0 ? `${ft}'-` : ''}${all - ft * 12}"`;
}

/** A length on screen, in the display unit (utils/displayUnit.ts): `value` is in
 *  project units. Three decimals in metres (two from 10 m), whole millimetres,
 *  feet and inches as on the dimensions. */
export function formatLength(value: number, project: ProjectUnit): string {
  const unit = displayUnitOf(project);
  if (!Number.isFinite(value)) return `0${getUnitSuffix(unit)}`;
  const v = convertLength(value, project, unit);
  if (unit === 'ft') return feetInches(v * 12);
  if (unit === 'in') return `${Math.round(v * 100) / 100}"`;
  return `${v.toFixed(unit === 'mm' ? 0 : Math.abs(v) < 10 ? 3 : 2)}${getUnitSuffix(unit)}`;
}

/** Format a level elevation on screen, in the display unit: one fixed precision
 *  per unit, so a floor list reads `0.000 m`, `4.000 m`, `12.000 m`. */
export function formatElevation(value: number, project: ProjectUnit): string {
  const unit = displayUnitOf(project, 'elevation');
  const v = Number.isFinite(value) ? convertLength(value, project, unit) : 0;
  if (unit === 'ft') return feetInches(v * 12);
  if (unit === 'in') return `${Math.round(v * 100) / 100}"`;
  const digits = unit === 'm' ? 3 : 0;
  // toFixed keeps the sign of a tiny negative (-0.000); elevation 0 reads as 0
  const text = Math.abs(v) < 0.5 * 10 ** -digits ? (0).toFixed(digits) : v.toFixed(digits);
  return `${text}${getUnitSuffix(unit)}`;
}
