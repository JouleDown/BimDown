import '../elements/registerAll.ts';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import i18next from 'i18next';
import { exportUnitOf, setDisplayUnit, toShown } from './displayUnit.ts';
import { formatElevation, formatLength } from './units.ts';
import { LAYER_LIMIT, WALL_LENGTH_LIMIT, lengthLimitOf, readLengthField, typedReading, typedUnit } from './lengthText.ts';
import { clearNotice, currentNotice, noticedSince } from '../state/modifyUi.ts';
import { editDimension } from '../annotation/geometry.ts';
import { parseTypedLength, resolveTypedPoint, resolveTypedRectCorner, sayNotPlaced, typedKey } from '../tools/typedInput.ts';
import { readNumberField } from '../components/NumberInput.tsx';
import type { TypedInput } from '../state/editorTypes.ts';

beforeAll(() => i18next.init({ lng: 'en', resources: {} }));
afterEach(async () => { setDisplayUnit(null); await i18next.changeLanguage('en'); });

const thickness = lengthLimitOf('wall', 'thickness', 'm');
const value = (raw: string, limit = thickness) => { const r = readLengthField(raw, 'm', limit); return 'error' in r ? r.error.key : [r.value, r.note?.key]; };

describe('Chinese defaults', () => {
  it('lengths in mm, elevations in m; files and other languages as before', async () => {
    await i18next.changeLanguage('zh-CN');
    expect([formatLength(8, 'm'), toShown('0.2', 'm'), formatElevation(3.6, 'm'), formatElevation(3600, 'mm')]).toEqual(['8000 mm', '200', '3.600 m', '3.600 m']);
    expect(exportUnitOf('m')).toBe('m');
    expect(formatLength(8, 'ft')).toBe('8.00 ft');
    setDisplayUnit('m');
    expect([formatLength(8, 'm'), formatElevation(3.6, 'm')]).toEqual(['8.000 m', '3.600 m']);
    setDisplayUnit(null);
    await i18next.changeLanguage('en');
    expect([formatLength(8, 'm'), formatElevation(3.6, 'm')]).toEqual(['8.000 m', '3.600 m']);
  });
});

describe('a typed length', () => {
  it('takes a unit whatever is shown', () => {
    expect([value('200mm'), value('0.2m'), value('20cm'), value('0,2')]).toEqual([[0.2, undefined], [0.2, undefined], [0.2, undefined], [0.2, undefined]]);
    setDisplayUnit('mm');
    expect([value('200'), value('0.2m')]).toEqual([[0.2, undefined], [0.2, undefined]]);
  });

  it('that the field cannot hold is read in the other metric unit, and says so', () => {
    expect(value('200')).toEqual([0.2, 'input.readAs']);
    expect(value('3500', {})).toEqual([3.5, 'input.readAs']);
    setDisplayUnit('mm');
    expect(value('0.2')).toEqual([0.2, 'input.readAs']);
    expect(value('2.5', lengthLimitOf('door', 'height', 'm'))).toEqual([2.5, 'input.readAs']);
  });

  it('is refused with a reason when no reading fits', () => {
    expect([value('200m'), value('0'), value('-1'), value('1.2.3'), value('abc')]).toEqual(['input.tooLarge', 'input.positive', 'input.positive', 'input.notLength', 'input.notLength']);
    expect(value('20', { positive: true, min: 0.1, max: 12, tooLarge: 'input.tooLongForWall' })).toBe('input.tooLongForWall');
    setDisplayUnit('ft');
    expect(value('200')).toBe('input.tooLarge');
  });

  it('steps of the wheel are never re-read', () => {
    expect(readLengthField('1000', 'm', {}, undefined, true)).toEqual({ value: 1000 });
  });
});

describe('a typed number', () => {
  it('keeps whole numbers whole and ranges closed', () => {
    const key = (raw: string, rules: Parameters<typeof readNumberField>[1]) => { const r = readNumberField(raw, rules); return 'error' in r ? r.error.key : r.value; };
    expect([key('2.85', { integer: true }), key('18', { integer: true, min: 1 }), key('0', { min: 1 }), key('-3', { min: 0 }), key('90', { max: 80 }), key('-45', {}), key('12,5', {})])
      .toEqual(['input.integer', '18', 'input.tooSmall', 'input.notNegative', 'input.tooLarge', '-45', '12.5']);
  });
});

describe('typing at the cursor', () => {
  const type = (keys: string) => [...keys].reduce<TypedInput | undefined>((t, key) => typedKey({ key } as KeyboardEvent, t).typed, undefined);
  it('takes units and a decimal comma, and refuses other letters instead of starting a tool', () => {
    expect([type('200mm')!.length, type('20cm')!.length, type('3.5m')!.length, type('1,2')!.length]).toEqual(['200mm', '20cm', '3.5m', '1,2']);
    expect(parseTypedLength('1,2', 'm')).toBe(1.2);
    for (const key of ['d', 'x', 'w', 'V']) expect(typedKey({ key } as KeyboardEvent, type('200')), key).toEqual({ handled: true, typed: type('200') });
    // Units still work, and a letter is a shortcut while nothing is typed
    expect([type('3ft')!.length, type('9in')!.length, type('3mm')!.length]).toEqual(['3ft', '9in', '3mm']);
    expect(typedKey({ key: 'd' } as KeyboardEvent, undefined).handled).toBe(false);
    expect(typedKey({ key: 'd' } as KeyboardEvent, { length: '', angle: '', field: 'angle' }).handled).toBe(false);
    expect(typedKey({ key: ' ' } as KeyboardEvent, type('200')).handled).toBe(false);
  });
  it('reads 3500 as millimetres and names the unit', () => {
    expect([parseTypedLength('3500', 'm'), parseTypedLength('3500m', 'm'), parseTypedLength('12', 'm')]).toEqual([3.5, 3500, 12]);
    expect([typedUnit('12', 'm'), typedUnit('3500', 'm'), typedUnit('20cm', 'm'), typedUnit('', 'm')]).toEqual(['m', 'mm', '', 'm']);
  });
  it('reads 3.6 as metres where millimetres are shown', () => {
    setDisplayUnit('mm');
    expect([parseTypedLength('3.6', 'm'), parseTypedLength('3600', 'm'), parseTypedLength('3.6mm', 'm')]).toEqual([3.6, 3.6, 0.0036]);
    const offset = lengthLimitOf('wall', 'base_offset', 'm');
    expect([value('0.5', offset), value('-0.15', offset), value('12.5', offset), value('5', offset)]).toEqual([[0.5, 'input.readAs'], [-0.15, 'input.readAs'], [0.0125, undefined], [0.005, undefined]]);
  });
  it('never stores a size of 1.5 mm where millimetres are shown', () => {
    setDisplayUnit('mm');
    for (const [table, key] of [['foundation', 'width'], ['column', 'size_x'], ['wall', 'distance'], ['beam', 'height']]) {
      expect(value('1.5', lengthLimitOf(table, key, 'm'))).toEqual([1.5, 'input.readAs']);
    }
    expect(value('5', lengthLimitOf('wall', 'distance', 'm'))).toEqual([0.005, undefined]);
    expect(value('8.5', lengthLimitOf('column', 'web', 'm'))).toEqual([0.0085, undefined]);
  });
  it('goes by the decimal point typed, not by the number', () => {
    setDisplayUnit('mm');
    expect(['4.5', '4.0', '4,0', '4', '4,000'].map(s => parseTypedLength(s, 'm'))).toEqual([4.5, 4, 4, 0.004, 4]);
    const offset = lengthLimitOf('wall', 'base_offset', 'm');
    expect([value('4.0', offset), value('4', offset)]).toEqual([[4, 'input.readAs'], [0.004, undefined]]);
    expect(value('12.0', lengthLimitOf('foundation', 'width', 'm'))).toEqual([12, 'input.readAs']);
  });
  it('small whole numbers: no thickness of metres, other sizes only where one is that big', () => {
    setDisplayUnit('mm');
    for (const table of ['wall', 'structure_wall', 'slab', 'roof', 'foundation']) expect([table, value('5', lengthLimitOf(table, 'thickness', 'm')), value('2', lengthLimitOf(table, 'thickness', 'm'))]).toEqual([table, 'input.tooSmall', 'input.tooSmall']);
    expect(value('0.2', lengthLimitOf('wall', 'thickness', 'm'))).toEqual([0.2, 'input.readAs']);
    expect([value('5', lengthLimitOf('structure_column', 'size_x', 'm')), value('5', lengthLimitOf('beam', 'size_x', 'm')), value('9', lengthLimitOf('stair', 'width', 'm'))]).toEqual(['input.tooSmall', 'input.tooSmall', 'input.tooSmall']);
    expect([value('1', lengthLimitOf('column', 'size_x', 'm')), value('2', lengthLimitOf('stair', 'width', 'm'))]).toEqual([[1, 'input.readAs'], [2, 'input.readAs']]);
    // Tube of 48.5 mm, web of 8.5 mm
    expect([value('48.5', lengthLimitOf('column', 'size_x', 'm')), value('8.0', lengthLimitOf('beam', 'web', 'm'))]).toEqual([[0.0485, undefined], [0.008, undefined]]);
    // The thickness of a pile is its depth
    expect([value('15', lengthLimitOf('foundation', 'thickness', 'm', 'pile')), value('15000', lengthLimitOf('foundation', 'thickness', 'm', 'pile'))]).toEqual([[15, 'input.readAs'], [15, undefined]]);
    setDisplayUnit('m');
    expect([value('5'), value('2'), value('200')]).toEqual(['input.tooLarge', [2, undefined], [0.2, 'input.readAs']]);
  });
  it('a layer of 0.24 is 240 mm, thin ones are typed with their unit', () => {
    setDisplayUnit('mm');
    const layer = LAYER_LIMIT(1);
    expect([value('0.24', layer), value('0.2mm', layer), value('1.5', layer), value('5', layer), value('200', layer)])
      .toEqual([[0.24, 'input.readAs'], [0.0002, undefined], [0.0015, undefined], [0.005, undefined], [0.2, undefined]]);
  });
  it('a wall length in the mm of a wall, or metres', () => {
    setDisplayUnit('mm');
    const length = WALL_LENGTH_LIMIT(1);
    expect(['6.5', '7.25', '1,2', '5', '12'].map(s => value(s, length))).toEqual([6.5, 7.25, 1.2, 5, 12].map(v => [v, 'input.readAs']));
    expect([value('6500', length), value('20mm', length), value('0', length)]).toEqual([[6.5, undefined], 'input.tooSmall', 'input.positive']);
  });
  it('the box shows all that is stored', () => {
    setDisplayUnit('mm');
    expect(['0.00024', '0.2405', '0.006667', '8'].map(v => toShown(v, 'm'))).toEqual(['0.24', '240.5', '6.667', '8000']);
    setDisplayUnit('ft');
    expect(['0.0002', '0.3048', '2.4384'].map(v => Number(toShown(v, 'm')))).toEqual([0.000656, 1, 8]);
  });
  it('a refusal speaks of what was meant', () => {
    setDisplayUnit('mm');
    const said = (raw: string, table: string, key: string) => { const r = readLengthField(raw, 'm', lengthLimitOf(table, key, 'm')); return 'error' in r ? [r.error.key, r.error.values?.max ?? r.error.values?.min] : r.value; };
    expect([said('6.5', 'wall', 'thickness'), said('6.5', 'column', 'size_x'), said('6', 'column', 'size_x')])
      .toEqual([['input.tooLarge', '2000 mm'], ['input.tooLarge', '2000 mm'], ['input.tooSmall', '10 mm']]);
  });
  it('an edit box of a dimension hides nothing', () => {
    setDisplayUnit('ft');
    expect([editDimension(0.4572, 'm'), editDimension(0.0002, 'm')]).toEqual([`1'-6"`, '0.000656']);
    setDisplayUnit('m');
    expect([editDimension(6.5, 'm'), editDimension(6.66667, 'm')]).toEqual(['6.50', '6.66667']);
  });
  it('hints follow the unit shown', () => {
    setDisplayUnit('ft');
    expect(value('abc')).toBe('input.notLengthFeet');
    expect(value(`1'-6 1/2"`, {})).toEqual([expect.closeTo(0.46990, 5), undefined]);
    expect(value('6 1/2', {})).toEqual([expect.closeTo(6.5 * 0.3048, 5), undefined]);
  });
  it('a fraction of an inch can be typed at the cursor; the space bar otherwise pans', () => {
    expect(type(`1'-6 1/2"`)!.length).toBe(`1'-6 1/2"`);
    expect(typedKey({ key: ' ' } as KeyboardEvent, type('200')).handled).toBe(false);
  });
  it('5 is 5 m for what is drawn, 5 mm for a distance to move', () => {
    setDisplayUnit('mm');
    const built = (raw: string) => parseTypedLength(raw, 'm', true);
    expect(['5', '49', '50', '200', '5mm', '0', '4.5'].map(built)).toEqual([5, 49, 0.05, 0.2, 0.005, 0, 4.5]);
    expect(parseTypedLength('5', 'm')).toBe(0.005);
    expect([typedReading('5', 'm', true), typedReading('4.5', 'm', true), typedReading('200', 'm', true), typedReading('5', 'm'), typedReading('5m', 'm', true)]).toEqual([' m = 5000 mm', ' m = 4500 mm', ' mm', ' mm', '']);
    const typed = { length: '5', angle: '4', field: 'length' as const };
    expect(resolveTypedRectCorner({ x: 0, y: 0 }, null, typed, 'm')).toEqual({ x: 5, y: 4 });
    expect(resolveTypedPoint({ x: 0, y: 0 }, null, { ...typed, angle: '0' }, 'm')).toEqual({ x: 0.005, y: 0 });
    setDisplayUnit('m');
    expect([built('5'), built('0.02')]).toEqual([5, 0.02]);
  });
  it('0 says why nothing is drawn', () => {
    const said = (length: string, opts?: Parameters<typeof sayNotPlaced>[2], angle = '') => { const at = Date.now(); clearNotice(); sayNotPlaced({ length, angle, field: 'length' }, 'm', opts); return noticedSince(at) ? currentNotice() : null; };
    expect([said('0'), said('0', { moving: true }), said('4', { rect: true }, '0'), said('5')])
      .toEqual(['input.zeroLength', 'input.zeroDistance', 'input.zeroLength', null]);
  });
  it('Enter does nothing on half a number', () => {
    expect(typedKey({ key: 'Enter' } as KeyboardEvent, { length: '1.2.3', angle: '45', field: 'length' }).commit).toBe(false);
  });
});
