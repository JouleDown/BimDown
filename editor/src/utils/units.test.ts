import { describe, it, expect } from 'vitest';
import { convertLength, formatElevation, parseLength } from './units.ts';

describe('formatElevation', () => {
  it('keeps one unit and precision for every floor', () => {
    expect(['-1.25', '0', '-0.15', '4', '12.5'].map(v => formatElevation(Number(v), 'm')))
      .toEqual(['-1.250 m', '0.000 m', '-0.150 m', '4.000 m', '12.500 m']);
    expect(formatElevation(3000, 'mm')).toBe('3000 mm');
    expect(formatElevation(10, 'ft')).toBe('10.00 ft');
  });

  it('never shows a negative zero', () => {
    expect(formatElevation(-0.0001, 'm')).toBe('0.000 m');
    expect(formatElevation(NaN, 'm')).toBe('0.000 m');
  });
});

describe('parseLength', () => {
  it('reads a dimension as written on a drawing', () => {
    expect(parseLength('12000', 'mm')).toEqual({ value: 12000, unit: 'mm' });
    expect(parseLength('12000mm', 'm')).toEqual({ value: 12000, unit: 'mm' });
    expect(parseLength('12,000 MM', 'm')).toEqual({ value: 12000, unit: 'mm' });
    expect(parseLength(' 12.5 m ', 'mm')).toEqual({ value: 12.5, unit: 'm' });
    expect(parseLength('360cm', 'm')).toEqual({ value: 3600, unit: 'mm' });
    expect(parseLength('12米', 'mm')).toEqual({ value: 12, unit: 'm' });
    expect(parseLength('40 ft', 'm')).toEqual({ value: 40, unit: 'ft' });
    expect(parseLength('39\u2019-6\u201d', 'm')).toEqual({ value: 39.5, unit: 'ft' });
    expect(parseLength('6"', 'm')).toEqual({ value: 6, unit: 'in' });
  });

  it('rejects what is not a positive length', () => {
    for (const bad of ['', '0', '-3', 'abc', '12 km', '3,5', '1.2.3']) expect(parseLength(bad, 'm')).toBeNull();
  });

  it('converts between units', () => {
    expect(convertLength(12000, 'mm', 'm')).toBeCloseTo(12);
    expect(convertLength(1, 'ft', 'in')).toBeCloseTo(12);
  });
});
