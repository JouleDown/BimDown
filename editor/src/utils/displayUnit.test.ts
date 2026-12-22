import { afterEach, describe, expect, it } from 'vitest';
import { fromShown, setDisplayUnit, shownStep, toShown } from './displayUnit.ts';
import { formatElevation, formatLength } from './units.ts';
import { parseTypedLength } from '../tools/typedInput.ts';
import { parseShownDimension, showArea, showDimension } from '../annotation/geometry.ts';
import { cellInUnit, formatCell, unitSuffix } from '../schedule/schedules.ts';

afterEach(() => setDisplayUnit(null));

describe('display unit', () => {
  it('without a choice lengths show and are typed in the project unit', () => {
    expect([formatLength(0.9, 'm'), formatLength(8, 'm'), formatLength(900, 'mm'), formatLength(3, 'ft')]).toEqual(['0.900 m', '8.000 m', '900 mm', '3.00 ft']);
    expect(toShown('0.0125', 'm')).toBe('0.0125');
    expect(fromShown('8', 'm')).toBe('8');
    expect(parseTypedLength('8', 'm')).toBe(8);
  });

  it('one wall reads the same length everywhere on screen', () => {
    setDisplayUnit('mm');
    expect([formatLength(8, 'm'), toShown('8', 'm'), showDimension(8, 'm'), formatElevation(8, 'm')]).toEqual(['8000 mm', '8000', '8000', '8000 mm']);
    expect(formatCell(cellInUnit(8, 'length', 'm', 'mm'), 'length', 'mm')).toBe('8000');
    // Areas and volumes stay readable: m² and m³ beside millimetres, whatever the file's unit
    expect(formatCell(cellInUnit(7.5, 'area', 'm', 'mm'), 'area', 'mm') + unitSuffix('area', 'mm')).toBe('7.50m²');
    expect(formatCell(cellInUnit(7_500_000, 'area', 'mm', 'mm'), 'area', 'mm')).toBe('7.50');
    expect(unitSuffix('volume', 'in')).toBe('ft³');
    setDisplayUnit('m');
    expect([formatLength(8, 'm'), showDimension(8, 'm'), showDimension(3.625, 'm')]).toEqual(['8.000 m', '8.00', '3.625']);
    setDisplayUnit('ft');
    expect([formatLength(2.4384, 'm'), toShown('2.4384', 'm'), showDimension(2.4384, 'm')]).toEqual(['8.00 ft', '8', `8'-0"`]);
    expect(showArea(100, 'm')).toBe('1076.39 ft²');
  });

  it('typed values come back in project units', () => {
    setDisplayUnit('ft');
    expect(fromShown('8', 'm')).toBe('2.4384');
    expect(parseTypedLength(`8'-6"`, 'm')).toBeCloseTo(2.5908, 9);
    expect(parseShownDimension(`8'`, 'm')).toBeCloseTo(2.4384, 9);
    setDisplayUnit('mm');
    expect(fromShown('200', 'm')).toBe('0.2');
    expect(parseTypedLength('6000', 'm')).toBe(6);
    expect(fromShown('304.8', 'ft')).toBe('1');
    setDisplayUnit('m');
    expect([parseShownDimension('8', 'm'), parseShownDimension('3600', 'm')]).toEqual([8, 3.6]);
  });

  it('what is not a number passes through, steps go round', () => {
    setDisplayUnit('ft');
    expect([toShown('', 'm'), fromShown('-', 'm'), fromShown('', 'm')]).toEqual(['', '-', '']);
    expect(shownStep(0.1, 'm')).toBe(0.2);
    setDisplayUnit('mm');
    expect(shownStep(0.05, 'm')).toBe(50);
  });
});
