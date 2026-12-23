import { describe, expect, it, vi } from 'vitest';
import { COLUMN_WIDTH, MIN_CANVAS, dragColumn, layoutColumns, loadColumns, saveColumns, type ColumnsInput } from './sideColumns.ts';

const first = { properties: COLUMN_WIDTH.properties.default, side: COLUMN_WIDTH.side.default };
const both = (width: number, widths = first): ColumnsInput => ({ width, stacked: false, open: { properties: true, side: true }, widths });
const free = (i: ColumnsInput) => { const l = layoutColumns(i); return i.width - l.right - (l.foldLeft ? 12 : 228); };

describe('the columns on the right', () => {
  it('both keep their widths beside the levels at 1280 and 1440', () => {
    for (const w of [1280, 1440]) expect(layoutColumns(both(w))).toMatchObject({ widths: first, foldLeft: false });
    expect(free(both(1280))).toBeGreaterThanOrEqual(MIN_CANVAS);
  });

  it('gives way in order: the widths first, then the levels and layers', () => {
    const wide = layoutColumns(both(1280, { properties: 400, side: 500 }));
    expect(wide.widths.properties).toBeLessThan(400);
    expect(wide.foldLeft).toBe(false);
    expect(layoutColumns(both(1200)).foldLeft).toBe(false);
    expect(layoutColumns(both(1100))).toMatchObject({ widths: first, foldLeft: true });
    for (let w = 1024; w <= 1920; w += 7) expect(free(both(w)), `at ${w}`).toBeGreaterThanOrEqual(MIN_CANVAS - 1);
  });

  it('shares one column in a narrow window, and takes no room when closed', () => {
    const stacked = layoutColumns({ ...both(900), stacked: true });
    expect(stacked.widths.properties).toBe(stacked.widths.side);
    expect(stacked.right).toBe(12 + stacked.widths.side + 8);
    expect(layoutColumns({ ...both(1280), open: { properties: false, side: false } }).right).toBe(12);
  });

  it('a dragged column takes the free room, then the other one\'s, never the canvas\'s', () => {
    for (const w of [1100, 1280, 1440]) {
      const dragged = both(w, dragColumn('properties', 9999, both(w)));
      expect(dragged.widths.properties, `at ${w}`).toBeGreaterThan(first.properties);
      expect(layoutColumns(dragged).widths).toEqual(dragged.widths);
      expect(layoutColumns(dragged).foldLeft).toBe(w === 1100);
      expect(free(dragged)).toBeGreaterThanOrEqual(MIN_CANVAS);
    }
    expect(dragColumn('side', 0, both(1440))).toEqual({ ...first, side: COLUMN_WIDTH.side.min });
  });
});

describe('what is remembered', () => {
  const kept = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => { kept.set(k, v); } });
  it('widths and a closed panel come back; a broken value does not', () => {
    saveColumns({ widths: { properties: 300, side: 400 }, propertiesOpen: false });
    expect(loadColumns()).toEqual({ widths: { properties: 300, side: 400 }, propertiesOpen: false });
    localStorage.setItem('bimdown:columns', '{"properties":9999,"side":"x"}');
    expect(loadColumns()).toEqual({ widths: { properties: COLUMN_WIDTH.properties.max, side: first.side }, propertiesOpen: true });
    localStorage.setItem('bimdown:columns', '{');
    expect(loadColumns().widths).toEqual(first);
  });
});
