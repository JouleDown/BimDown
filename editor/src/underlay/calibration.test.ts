import { describe, it, expect } from 'vitest';
import { defaultDrawingUnit, isPlausibleSize, suggestUnit } from './calibration.ts';

describe('underlay calibration units', () => {
  it('starts in millimetres on metric projects, else in the project unit', () => {
    expect((['m', 'mm', 'ft', 'in'] as const).map(defaultDrawingUnit)).toEqual(['mm', 'mm', 'ft', 'in']);
  });

  it('accepts a detail and a large site plan, not a 16 km building', () => {
    expect([1.2, 16, 400, 1800].every(isPlausibleSize)).toBe(true);
    expect([0.016, 16000].some(isPlausibleSize)).toBe(false);
  });

  it('suggests the unit the number was written in', () => {
    expect(suggestUnit('m', 16000)).toBe('mm'); // "12000" taken as metres
    expect(suggestUnit('mm', 0.016)).toBe('m'); // "12" taken as millimetres
    expect(suggestUnit('mm', 1e-9)).toBeNull();
  });
});
