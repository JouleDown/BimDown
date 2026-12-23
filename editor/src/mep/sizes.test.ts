import { describe, it, expect } from 'vitest';
import { formatMepSize, readSize, sizeFromDisplay, sizeOptions, sizeSeries, sizeToDisplay, upToSeries, ROUND_DUCT_MM } from './sizes.ts';
import { sizeFieldText } from './MepSizeInput.tsx';
import { mepTypeName } from './mepTypes.ts';
import { sizeDuct, sizePipe } from './calc.ts';
import type { ProjectUnit } from '../types.ts';
import type { CanonicalElement } from '../model/elements.ts';

describe('MEP sizes', () => {
  it('format in mm / DN / de / inches', () => {
    expect(formatMepSize('pipe', 'round', 0.065, 0)).toBe('DN65');
    expect(formatMepSize('pipe', 'round', 0.015, 0)).toBe('DN15');
    expect(formatMepSize('pipe', 'round', 0.11, 0, { material: 'pvc' })).toBe('de110');
    expect(formatMepSize('duct', 'rect', 0.35, 0.25)).toBe('350×250');
    expect(formatMepSize('duct', 'round', 0.315, 0)).toBe('Ø315');
    expect(formatMepSize('pipe', 'round', 0.065, 0, { unit: 'ft' })).toBe('2-1/2"');
  });

  it('show field values in mm (DN for pipes), project units respected', () => {
    expect(sizeFieldText('pipe', 'size_x', {}, '0.065', 'm')).toBe('DN65');
    expect(sizeFieldText('duct', 'size_x', { shape: 'rect' }, '0.35', 'm')).toBe('350');
    expect(sizeFieldText('duct', 'size_y', { shape: 'rect' }, '250', 'mm')).toBe('250');
    expect(sizeToDisplay(1, 'ft')).toBe(12);
    // The box never shows another size than the stored one
    expect(['0.24', '0.0065', '0.0603'].map(v => sizeFieldText('pipe', 'size_x', {}, v, 'm'))).toEqual(['Ø240', 'Ø6.5', 'Ø60.3']);
    expect(sizeFieldText('duct', 'size_x', { shape: 'rect' }, '0.01234', 'm')).toBe('12.34');
    expect([sizeFieldText('pipe', 'size_x', {}, '0.02', 'ft'), sizeFieldText('pipe', 'size_x', {}, String(2.5 / 12), 'ft')]).toEqual(['Ø0.24"', '2-1/2"']);
  });

  it('parse typed sizes back to project units', () => {
    const stored = (raw: string, unit: ProjectUnit, table?: string) => { const r = readSize(raw, unit, table); return 'error' in r ? r.error : sizeFromDisplay(r.value, unit); };
    expect([stored('DN65', 'm'), stored('400', 'm'), stored('Ø250', 'mm'), stored('1-1/2"', 'in'), stored('abc', 'm')]).toEqual([0.065, 0.4, 250, 1.5, 'input.notSize']);
    // Units after the number, a decimal comma
    expect(['200mm', '20cm', '0.2m', '1,5m', '6"', '3/4"'].map(s => stored(s, 'mm'))).toEqual([200, 200, 200, 1500, 152, 19]);
    expect(['40000', '0', '-5', '1.2.3', '2'].map(s => stored(s, 'm'))).toEqual(['input.tooLarge', 'input.tooSmall', 'input.tooSmall', 'input.notSize', 'input.tooSmall']);
  });

  it('a small number typed with a decimal point is metres where a run can be that big', () => {
    const read = (raw: string, table: string) => { const r = readSize(raw, 'm', table); return 'error' in r ? r.error : [r.value, r.note?.value]; };
    expect([read('0.2', 'duct'), read('1.0', 'duct'), read('1,5', 'duct'), read('1.5', 'pipe')]).toEqual([[200, '200 mm'], [1000, '1000 mm'], [1500, '1500 mm'], [1500, '1500 mm']]);
    // 9.5 mm tube, and no 4 m pipe or 1.5 m conduit
    expect([read('9.5', 'pipe'), read('4.0', 'pipe'), read('1.5', 'conduit'), read('4.0', 'duct')]).toEqual([[9.5, undefined], [4, undefined], 'input.tooSmall', 'input.tooSmall']);
  });

  it('DN, de and mm are millimetres in a feet and inch project', () => {
    const feet = (raw: string) => { const r = readSize(raw, 'ft', 'pipe'); return 'error' in r ? r.error : sizeFromDisplay(r.value, 'ft'); };
    const picked = sizeOptions('pipe', 'size_x', 'round', '', 'ft').find(o => o.label === '2-1/2"')!.value;
    expect(feet('DN65')).toBeCloseTo(picked, 4);
    expect(feet('65mm')).toBeCloseTo(picked, 4);
    expect(feet('de110')).toBeCloseTo(0.11 / 0.3048, 4);
    expect(sizeFieldText('pipe', 'size_x', {}, String(feet('DN65')), 'ft')).toBe('2-1/2"');
    expect([feet('6'), feet('2-1/2'), feet('DN65"')]).toEqual([0.5, 0.208333, 'input.notSize']);
  });

  it('offer the standard series by table, shape and material', () => {
    expect(sizeSeries('duct', 'size_x', 'round')).toBe(ROUND_DUCT_MM);
    expect(sizeOptions('pipe', 'size_x', 'round', 'ppr', 'm').slice(0, 3).map(o => o.label)).toEqual(['de16', 'de20', 'de25']);
    expect(sizeOptions('pipe', 'size_x', 'round', '', 'm').find(o => o.label === 'DN65')?.value).toBe(0.065);
    expect(upToSeries(301, ROUND_DUCT_MM)).toBe(315);
  });

  it('sizing snaps to the series (round duct, plastic pipe by its bore)', () => {
    expect(ROUND_DUCT_MM).toContain(Math.round(sizeDuct(400, 'round', 0)!.sizeX * 1000));
    const metal = sizePipe(2)!, plastic = sizePipe(2, 'ppr')!;
    expect(metal.sizeX).toBe(0.05);
    expect(plastic.sizeX).toBeGreaterThan(0.05); // de63: the bore of de50 is too small
  });
});

describe('MEP type names', () => {
  const el = (tableName: string, attrs: Record<string, string>) => ({ id: 'x', tableName, attrs } as unknown as CanonicalElement);
  it('group equipment by family / type, runs and accessories by size', () => {
    expect(mepTypeName(el('equipment', { family: 'Pump - Inline', type: 'Standard' }))).toBe('Pump - Inline: Standard');
    expect(mepTypeName(el('equipment', { equipment_type: 'cooling_tower' }))).toBe('Cooling Tower');
    expect(mepTypeName(el('pipe', { shape: 'round', size_x: '0.065', material: 'steel' }))).toBe('Pipe DN65 Steel');
    expect(mepTypeName(el('duct', { shape: 'rect', size_x: '400', size_y: '300', flexible: 'true' }), undefined, 1000)).toBe('Duct 400×300 Flexible');
    expect(mepTypeName(el('mep_node', { kind: 'gate_valve', shape: 'round', size_w: '0.065' }))).toBe('Gate Valve DN65');
    expect(mepTypeName(el('mep_node', { kind: '' }), { kind: 'elbow', table: 'duct', shape: 'rect', sizeX: 0.4, sizeY: 0.3 })).toBe('Duct Elbow 400×300');
    expect(mepTypeName(el('wall', {}))).toBeNull();
  });
});
