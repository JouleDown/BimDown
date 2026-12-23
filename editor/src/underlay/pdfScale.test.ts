import { describe, expect, it } from 'vitest';
import { ratioOfScale, readRatio, scaleOfRatio, withoutOne } from './pdfScale.ts';
import { readNumber } from '../utils/units.ts';

const A3 = { width: 1190.55, height: 841.89 };

describe('drawing scale of a PDF page (100)', () => {
  it('1:100 on a sheet: 72 points are 2.54 m, in the unit of the project', () => {
    expect(scaleOfRatio(100, 1) * 72).toBeCloseTo(2.54, 9);
    expect(scaleOfRatio(100, 1000) * 72).toBeCloseTo(2540, 6);
    expect(ratioOfScale(scaleOfRatio(50, 1000), 1000)).toBeCloseTo(50, 9);
  });

  it('reads the scale as drawings write it', () => {
    for (const [text, ratio] of [
      ['GROUND FLOOR PLAN\nSCALE 1:100', 100], ['比例 1：50', 50], ['出图比例\n1 : 150\n', 150], ['Plan 1:200 1:200', 200],
      ['Scale: 1:100 @ A3', 100], ['SCALE: 1/4" = 1\'-0"', 48], ['1/8" = 1\'-0"', 96], ['Scale 1" = 20\'', 240], ['SCALE: 1 1/2" = 1\'-0"', 8],
      ['Scale 1:100   Detail A 1:20', 100],
    ] as const) expect(readRatio(text, A3), text).toBe(ratio);
  });

  it('says nothing rather than guess', () => {
    for (const text of [
      'GROUND FLOOR PLAN', 'Detail 1:20  Plan 1:100', 'Scale 1:100  Scale 1:50', 'Ramp slope 1:20', '坡度 1:12', '1:37', '11:100', '1:100,000', '10:1:100',
      'Scale 1:100 @ A1',
    ]) expect(readRatio(text, A3), text).toBeNull();
  });
});

describe('a scale typed with its own "1:"', () => {
  it('means the same as the number alone', () => {
    expect(['1:50', '1 : 50', '1：50', '50', '1'].map(withoutOne).map(readNumber)).toEqual([50, 50, 50, 50, 1]);
  });
});
