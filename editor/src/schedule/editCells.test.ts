import { describe, it, expect } from 'vitest';
import '../elements/registerAll.ts';
import { cellTargets, fieldOfColumn } from './editCells.ts';
import { SCHEDULES, searchRows, type ScheduleRow } from './schedules.ts';

const row = (table: string, id: string, levelId = 'lv-1', values: ScheduleRow['values'] = {}): ScheduleRow => ({ sid: `${levelId}:${id}`, id, levelId, table, values });
const count = (r: ScheduleRow, column: string, picked: ScheduleRow[] = []) => cellTargets(r, column, picked).length;

describe('cells of a schedule that can be edited', () => {
  it('are fields of the element, not what is calculated', () => {
    const a = row('space', 'sp-1'), w = row('wall', 'w-1');
    expect(['number', 'name', 'level', 'area', 'perimeter', 'count'].map(c => count(a, c))).toEqual([1, 1, 0, 0, 0, 0]);
    expect(['type_name', 'thickness', 'qheight', 'length', 'volume', 'category'].map(c => count(w, c))).toEqual([1, 1, 1, 0, 0, 0]);
    expect(fieldOfColumn('grade', 'structure_column')?.key).toBe('material_grade');
  });

  it('are not on elements of the whole building or doors of a curtain wall', () => {
    expect(count(row('wall', 'w-90', 'global'), 'thickness')).toBe(0);
    expect(count({ ...row('curtain_wall', 'cw-1#door0'), sid: 'lv-1:cw-1' }, 'number')).toBe(0);
  });

  it('reach every picked row, or all a collapsed one stands for; a number only one element', () => {
    const rows = [row('wall', 'w-1'), row('wall', 'w-2', 'lv-2'), row('wall', 'w-9', 'global')];
    expect(cellTargets(rows[0], 'thickness', rows).map(r => r.sid)).toEqual(['lv-1:w-1', 'lv-2:w-2']);
    expect(count(row('wall', 'w-3'), 'thickness', rows)).toBe(1);
    expect(count(rows[0], 'number', rows)).toBe(0);
    const group = { ...rows[0], members: rows.slice(0, 2) };
    expect([count(group, 'thickness'), count(group, 'number')]).toEqual([2, 0]);
  });
});

it('the search finds what a column shows', () => {
  const columns = SCHEDULES[0].columns, rows = [row('space', 'sp-1', 'lv-1', { name: 'Office', area: 12.345 }), row('space', 'sp-2', 'lv-1', { name: '厨房', area: 7 })];
  const find = (q: string) => searchRows(rows, columns, q, 'm').map(r => r.id);
  expect([find('off'), find('厨'), find('12.3'), find(' '), find('x')]).toEqual([['sp-1'], ['sp-2'], ['sp-1'], ['sp-1', 'sp-2'], []]);
});
