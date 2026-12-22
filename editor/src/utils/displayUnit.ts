/**
 * The unit lengths are shown and typed in. `units` in project_metadata.json is
 * the unit every stored number is in, so it can't be switched without
 * rewriting the whole model; this is a preference of this browser that only
 * changes the screen: values are converted on the way in and out, the files
 * keep their unit. Without a choice, lengths show in the project's own unit.
 */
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

export function displayUnitOf(project: ProjectUnit): ProjectUnit {
  return chosen ?? project;
}

export function setDisplayUnit(unit: ProjectUnit | null): void {
  chosen = unit;
  try {
    if (unit) localStorage.setItem(KEY, unit); else localStorage.removeItem(KEY);
  } catch { /* private mode: until the page closes */ }
  listeners.forEach(l => l());
}

const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };

/** The unit to show, re-rendering when it changes. */
export function useDisplayUnit(project: ProjectUnit): ProjectUnit {
  const read = () => chosen;
  return useSyncExternalStore(subscribe, read, read) ?? project;
}

/** Decimals worth showing in an input (about a tenth of a millimetre). */
const DIGITS: Record<ProjectUnit, number> = { m: 4, mm: 1, ft: 4, in: 3 };

const isNumber = (s: string) => s.trim() !== '' && Number.isFinite(Number(s));

/** A stored number as text in the shown unit; anything else (empty, half typed) as it is. */
export function toShown(value: string, project: ProjectUnit): string {
  const to = displayUnitOf(project);
  if (to === project || !isNumber(value)) return value;
  return String(Number(convertLength(Number(value), project, to).toFixed(DIGITS[to])));
}

/** A number in the shown unit as text in the project's unit. */
export function fromShown(value: string, project: ProjectUnit): string {
  const from = displayUnitOf(project);
  if (from === project || !isNumber(value)) return value;
  // A micrometre is finer than anything built, and drops the float noise (8 ft = 2.4384 m)
  const digits = Math.max(0, Math.round(6 - Math.log10(unitsPerMetreOf(project))));
  return String(Number(convertLength(Number(value), from, project).toFixed(digits)));
}

/** A step or limit of a number field in the shown unit; steps go to a round number (0.1 m → 0.5 ft). */
export function shownStep(step: number, project: ProjectUnit): number {
  const to = displayUnitOf(project);
  if (to === project) return step;
  const v = convertLength(step, project, to);
  const mag = 10 ** Math.floor(Math.log10(v) + 1e-9);
  const n = v / mag;
  return Number(((n < 1.5 ? 1 : n < 3.5 ? 2 : n < 7.5 ? 5 : 10) * mag).toPrecision(3));
}
