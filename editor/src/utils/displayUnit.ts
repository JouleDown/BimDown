/**
 * The unit lengths are shown and typed in. `units` in project_metadata.json is
 * the unit every stored number is in, so it can't be switched without
 * rewriting the whole model; this is a preference of this browser that only
 * changes the screen: values are converted on the way in and out, the files
 * keep their unit. Without a choice, lengths show in the project's own unit; in
 * the Chinese UI a metric project shows millimetres, with elevations in metres,
 * as Chinese drawings do.
 */
import i18next from 'i18next';
import { useSyncExternalStore } from 'react';
import type { ProjectUnit } from '../types.ts';
import { convertLength, unitsPerMetreOf } from './units.ts';

export const DISPLAY_UNITS: readonly ProjectUnit[] = ['m', 'mm', 'ft', 'in'];

const KEY = 'bimdown:displayUnit';

function load(): ProjectUnit | null {
  try {
    const v = globalThis.localStorage?.getItem(KEY) as ProjectUnit | null;
    return v && DISPLAY_UNITS.includes(v) ? v : null;
  } catch { return null; }
}

let chosen = load();
const listeners = new Set<() => void>();

/** Elevations have their own default unit. */
export type LengthKind = 'length' | 'elevation';

/** The unit shown without a choice. */
export function defaultUnitOf(project: ProjectUnit, kind: LengthKind = 'length'): ProjectUnit {
  const metric = project === 'm' || project === 'mm';
  if (!metric || !i18next.language?.toLowerCase().startsWith('zh')) return project;
  return kind === 'elevation' ? 'm' : 'mm';
}

export function displayUnitOf(project: ProjectUnit, kind?: LengthKind): ProjectUnit {
  return chosen ?? defaultUnitOf(project, kind);
}

/** The unit of exported tables: a default of the screen doesn't change files. */
export const exportUnitOf = (project: ProjectUnit): ProjectUnit => chosen ?? project;

export function setDisplayUnit(unit: ProjectUnit | null): void {
  chosen = unit;
  try {
    if (unit) localStorage.setItem(KEY, unit); else localStorage.removeItem(KEY);
  } catch { /* private mode: until the page closes */ }
  listeners.forEach(l => l());
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  i18next.on('languageChanged', l);
  return () => { listeners.delete(l); i18next.off('languageChanged', l); };
};

/** The unit to show, re-rendering when it changes. */
export function useDisplayUnit(project: ProjectUnit, kind?: LengthKind): ProjectUnit {
  const read = () => displayUnitOf(project, kind);
  return useSyncExternalStore(subscribe, read, read);
}

/** Decimals of an input: metric ones show all that is stored (a micrometre), feet and inches start here. */
const DIGITS: Record<ProjectUnit, number> = { m: 6, mm: 3, ft: 4, in: 3 };

/** A length in `unit` as text, with the decimals it takes to tell it from another one (a hundredth of a millimetre in feet and inches). */
export function lengthDigits(value: number, unit: ProjectUnit): string {
  let digits = DIGITS[unit];
  const lost = () => Math.abs(Number(value.toFixed(digits)) - value) / unitsPerMetreOf(unit);
  // A thin layer needs more: 0.2 mm is 0.00066 ft
  while (digits < 6 && lost() > Math.min(1e-5, Math.abs(value) / unitsPerMetreOf(unit) * 1e-3)) digits++;
  return String(Number(value.toFixed(digits)));
}

const isNumber = (s: string) => s.trim() !== '' && Number.isFinite(Number(s));

/** A stored number as text in the shown unit; anything else (empty, half typed) as it is. */
export function toShown(value: string, project: ProjectUnit, kind?: LengthKind): string {
  const to = displayUnitOf(project, kind);
  if (to === project || !isNumber(value)) return value;
  return lengthDigits(convertLength(Number(value), project, to), to);
}

/** A number in the shown unit as text in the project's unit. */
export function fromShown(value: string, project: ProjectUnit, kind?: LengthKind): string {
  const from = displayUnitOf(project, kind);
  if (from === project || !isNumber(value)) return value;
  return storedLength(convertLength(Number(value), from, project), project);
}

/** A length in the project's unit as stored text: to a micrometre, finer than anything built, without float noise (8 ft = 2.4384 m). */
export function storedLength(value: number, project: ProjectUnit): string {
  return String(Number(value.toFixed(Math.max(0, Math.round(6 - Math.log10(unitsPerMetreOf(project)))))));
}

/** A step or limit of a number field in the shown unit; steps go to a round number (0.1 m → 0.5 ft). */
export function shownStep(step: number, project: ProjectUnit, kind?: LengthKind): number {
  const to = displayUnitOf(project, kind);
  if (to === project) return step;
  const v = convertLength(step, project, to);
  const mag = 10 ** Math.floor(Math.log10(v) + 1e-9);
  const n = v / mag;
  return Number(((n < 1.5 ? 1 : n < 3.5 ? 2 : n < 7.5 ? 5 : 10) * mag).toPrecision(3));
}
