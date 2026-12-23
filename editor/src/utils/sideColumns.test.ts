import { describe, expect, it, vi } from 'vitest';
import { COLUMN_WIDTH, MIN_CANVAS, columnsBesidePane, dragColumn, layoutColumns, layoutPane, paneShareOf, loadColumns, saveColumns, type ColumnsInput } from './sideColumns.ts';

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

describe('an elevation beside the plan', () => {
  it('leaves the plan its half at every width, and folds the levels only when both columns are open in a small window', () => {
    const at = (width: number, open: boolean) => layoutPane(width, layoutColumns({ ...both(width), open: { properties: true, side: open } }), 0.5);
    expect(at(1280, false)).toEqual({ width: 392, foldLeft: false });
    expect(at(1600, true).foldLeft).toBe(false);
    expect(at(1280, true).foldLeft).toBe(true);
    expect(at(1280, true).width).toBeGreaterThanOrEqual(330);
  });
  it('the columns share one before the elevation gets too narrow for its buttons', () => {
    expect(columnsBesidePane(both(1280)).stacked).toBe(false);
    const c = columnsBesidePane(both(1100));
    expect(c.stacked).toBe(true);
    expect(layoutPane(1100, layoutColumns(c), 0.5).width).toBeGreaterThanOrEqual(330);
  });
  it('a dragged width stays what was asked, within the plan\'s least', () => {
    const c = layoutColumns(both(1440));
    expect(layoutPane(1440, c, paneShareOf(1440, c, 280)).width).toBe(330);
    expect(layoutPane(1440, c, paneShareOf(1440, c, 5000)).width).toBe(1440 - c.right - 12 - 8 - 330);
  });
});

describe('a window too small for the widths that were set', () => {
  const wide = { properties: 420, side: 560 };
  it('one column, or two that share one, give way before the canvas', () => {
    for (let w = 768; w < 1400; w += 9) for (const stacked of [true, false]) for (const open of [{ properties: true, side: true }, { properties: false, side: true }, { properties: true, side: false }]) {
      const l = layoutColumns({ width: w, stacked, open, widths: wide });
      expect(w - l.right - (l.foldLeft ? 12 : 228), `at ${w}`).toBeGreaterThanOrEqual(220);
    }
  });
  it('with an elevation open, it keeps the room for its buttons and the plan its own', () => {
    for (let w = 768; w < 1600; w += 9) for (const side of [true, false]) {
      const c = layoutColumns(columnsBesidePane({ width: w, stacked: w < 1024, open: { properties: true, side }, widths: wide }));
      const p = layoutPane(w, c, 0.5);
      const plan = w - c.right - p.width - 8 - (p.foldLeft ? 12 : 228);
      expect(plan, `plan at ${w}`).toBeGreaterThanOrEqual(160);
      expect(p.width, `elevation at ${w}`).toBeGreaterThanOrEqual(w < 830 ? 280 : 330);
    }
  });
  it('a drag never takes the canvas either', () => {
    const at: ColumnsInput = { width: 800, stacked: true, open: { properties: true, side: true }, widths: wide };
    const l = layoutColumns({ ...at, widths: dragColumn('side', 560, at) });
    expect(800 - l.right - 228).toBeGreaterThanOrEqual(220);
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
