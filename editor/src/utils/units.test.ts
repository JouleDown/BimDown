import { describe, it, expect } from 'vitest';
import { convertLength, formatElevation, parseLength, readLength, readNumber } from './units.ts';

describe('formatElevation', () => {
  it('keeps one unit and precision for every floor', () => {
    expect(['-1.25', '0', '-0.15', '4', '12.5'].map(v => formatElevation(Number(v), 'm')))
      .toEqual(['-1.250 m', '0.000 m', '-0.150 m', '4.000 m', '12.500 m']);
    expect(formatElevation(3000, 'mm')).toBe('3000 mm');
    expect(formatElevation(10, 'ft')).toBe(`10'-0"`);
    expect([formatElevation(-1.5, 'ft'), formatElevation(-0.001, 'ft'), formatElevation(18, 'in')]).toEqual([`-1'-6"`, `0'-0"`, `18"`]);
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
    for (const bad of ['', '0', '-3', 'abc', '12 km', '1.2.3', '1,2,3', '12,00,000', '3 4']) expect(parseLength(bad, 'm')).toBeNull();
  });

  it('reads a decimal comma, thousands, a sign and full-width digits', () => {
    expect([readNumber('1,2'), readNumber('0,125'), readNumber('12,000'), readNumber('1,234.5'), readNumber('-45'), readNumber('12.5')]).toEqual([1.2, 0.125, 12000, 1234.5, -45, 12.5]);
    expect(readNumber('２００')).toBe(200);
    expect([readNumber('-'), readNumber('.'), readNumber('5e3'), readNumber('2x')]).toEqual([null, null, null, null]);
    expect(readLength('-20cm', 'm')).toEqual({ value: -200, unit: 'mm', bare: false });
    expect(readLength(`5'6`, 'ft')).toEqual({ value: 5.5, unit: 'ft', bare: false });
  });

  it('converts between units', () => {
    expect(convertLength(12000, 'mm', 'm')).toBeCloseTo(12);
    expect(convertLength(1, 'ft', 'in')).toBeCloseTo(12);
  });

  it('reads the usual feet and inch forms', () => {
    const inches = (raw: string) => { const r = readLength(raw, 'ft'); return r && Number(convertLength(r.value, r.unit, 'in').toFixed(4)); };
    expect([`1'-6 1/2"`, `1'6-1/2"`, `1' 6.5"`, `1'-1/2"`, `1/4"`, `6 1/2"`, `6½"`, `1’-6½”`, `1'6''`, `5'6`, `1 ft 6 in`, `18 in`, `1.5 ft`, `-1'-6"`, `1,5'`, `1 1/2`, `1.5`].map(inches))
      .toEqual([18.5, 18.5, 18.5, 12.5, 0.25, 6.5, 6.5, 18.5, 18, 66, 18, 18, 18, -18, 18, 18, 18]);
    expect([`1'-6 1/0"`, `1"6'`, `1/`, `'`, `1'2'3`].map(inches)).toEqual([null, null, null, null, null]);
    expect(readLength('1/2', 'mm')).toBeNull();
  });
});
