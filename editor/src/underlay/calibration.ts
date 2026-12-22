import type { ProjectUnit } from '../types.ts';
import { unitsPerMetreOf } from '../utils/units.ts';

/** Overall size a calibrated drawing normally ends up with, from a detail to a site plan (metres). */
const MIN_DRAWING_M = 1;
const MAX_DRAWING_M = 2000;
/** A typical plan sheet: of several plausible units, the one closest to this is suggested. */
const TYPICAL_DRAWING_M = 30;

export function isPlausibleSize(metres: number): boolean {
  return metres >= MIN_DRAWING_M && metres <= MAX_DRAWING_M;
}

/** Unit a dimension is usually written in: millimetres on metric drawings. */
export function defaultDrawingUnit(projectUnit: ProjectUnit): ProjectUnit {
  return projectUnit === 'ft' || projectUnit === 'in' ? projectUnit : 'mm';
}

/** The unit the user probably meant when `unit` gives a drawing `metres` across; null when none fits. */
export function suggestUnit(unit: ProjectUnit, metres: number): ProjectUnit | null {
  const off = (u: ProjectUnit) => Math.abs(Math.log((metres * unitsPerMetreOf(unit)) / unitsPerMetreOf(u) / TYPICAL_DRAWING_M));
  const fits = (['mm', 'm', 'ft', 'in'] as const)
    .filter(u => u !== unit && isPlausibleSize((metres * unitsPerMetreOf(unit)) / unitsPerMetreOf(u)))
    .sort((a, b) => off(a) - off(b));
  return fits[0] ?? null;
}

/** Overall drawing size for reading: metres / kilometres, or feet. */
export function formatDrawingSize(metres: number, projectUnit: ProjectUnit): string {
  if (projectUnit === 'ft' || projectUnit === 'in') return `${Math.round(metres / 0.3048).toLocaleString('en-US')} ft`;
  if (metres >= 1000) return `${(metres / 1000).toFixed(1)} km`;
  return metres >= 1 ? `${metres.toFixed(1)} m` : `${Math.round(metres * 1000)} mm`;
}
