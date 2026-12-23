import { describe, expect, it } from 'vitest';
import '../elements/registerAll.ts';
import { fitRow, inTheWay } from './optionsRow.ts';
import { rowOf, sameValue } from './barRow.ts';
import { getDrawingFields } from '../model/drawingSchema.ts';
import { allElementModules } from '../elements/registry.ts';

const bar = { widths: [100, 100, 100], fixed: 60, more: 28, name: 30 };

describe('the one row of the settings bar', () => {
  it('drops the name first, then the least wanted', () => {
    const at = (free: number, hasMore = false) => fitRow({ ...bar, free, hasMore });
    expect(at(1000)).toEqual({ count: 3, name: true });
    expect(at(375)).toEqual({ count: 3, name: false });
    // Something hidden: the button that shows it needs room too
    expect(at(375, true)).toEqual({ count: 2, name: true });
    expect(at(300)).toEqual({ count: 2, name: false });
    expect(at(10)).toEqual({ count: 0, name: false });
  });

  it('steps back for a pointer close by and for a line drawn under it', () => {
    const box = { left: 200, top: 680, right: 600, bottom: 720 };
    expect(inTheWay(box, { x: 400, y: 600 }, null)).toBe(false);
    expect(inTheWay(box, { x: 400, y: 660 }, null)).toBe(true);
    expect(inTheWay(box, { x: 100, y: 700 }, { x: 800, y: 700 })).toBe(true);
    expect(inTheWay(box, { x: 100, y: 600 }, { x: 800, y: 600 })).toBe(false);
    expect(inTheWay(box, { x: 100, y: 700 }, { x: 150, y: 400 })).toBe(false);
  });

  it('tells a changed value from the same one written another way', () => {
    expect(sameValue('0', '0.0')).toBe(true);
    expect(sameValue(undefined, '')).toBe(true);
    expect(sameValue('', '0')).toBe(false);
    expect(sameValue('hip', 'flat')).toBe(false);
  });

  it('every tool with settings has some in the row', () => {
    const without: string[] = [];
    for (const m of allElementModules()) {
      for (const v of [undefined, ...(m.toolbarVariants ?? []).map(v => v.id)]) {
        const row = new Set(rowOf(m.table, v)), fields = getDrawingFields(m.table, [], v).map(f => (f.key === 'top_offset' ? ['top_offset', 'height'] : [f.key])).flat();
        if (fields.length && !fields.some(f => row.has(f))) without.push(`${m.table}:${v ?? ''}`);
      }
    }
    // An imported mesh is not drawn; a room separator has its ways of drawing
    expect(without.sort()).toEqual(['mesh:', 'room_separator:']);
  });
});
