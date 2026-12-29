import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { build } from '../build/index.js';
import { merge } from '../commands/merge.js';
import { readCsv } from '../utils/csv.js';
import { validate } from '../validate/index.js';
import { freeTypicalName, typicalRowId } from './table.js';

const HEAD = 'id,level_id,name,element_id,field,state\n', T = '2026-12-28T16:00:00.120Z';
const line = (id: string, y: number) => ({ type: 'Feature', properties: { id }, geometry: { type: 'LineString', coordinates: [[0, y], [8, y]] } });
const fc = (...features: object[]) => JSON.stringify({ type: 'FeatureCollection', features });
/** Levels lv-1.. of 3 m; each has walls w-1, w-2 and a door in w-1. */
const building = (levels: number, more: Record<string, string> = {}): Record<string, string> => ({
  'project_metadata.json': JSON.stringify({ format_version: '3.0', units: 'm', spatial_z: 'absolute', project_name: 'P' }),
  'global/level.csv': `id,number,name,elevation\n${Array.from({ length: levels }, (_, i) => `lv-${i + 1},${i + 1},Level ${i + 1},${i * 3}`).join('\n')}\n`,
  ...Object.fromEntries(Array.from({ length: levels }, (_, i) => [
    [`lv-${i + 1}/wall.csv`, 'id,number,thickness\nw-1,,0.2\nw-2,,0.2\n'],
    [`lv-${i + 1}/wall.geojson`, fc(line('w-1', 0), line('w-2', 5))],
    [`lv-${i + 1}/door.csv`, 'id,number,host_id,position,width,height\nd-1,,w-1,2,0.9,2.1\n'],
  ]).flat()),
  ...more,
});
let root: string;
beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'bd-typical-')); });
afterEach(() => { rmSync(root, { recursive: true, force: true }); vi.restoreAllMocks(); });
function put(files: Record<string, string>, name = 'p'): string {
  for (const [p, text] of Object.entries(files)) { mkdirSync(dirname(join(root, name, p)), { recursive: true }); writeFileSync(join(root, name, p), text); }
  return join(root, name);
}
const table = (...rows: string[]) => ({ 'global/typical_floor.csv': HEAD + rows.map((r) => `${r}\n`).join('') });

describe('global/typical_floor.csv', () => {
  it('is known, with levels, single changes and one of a deleted element', () => {
    expect(validate(put(building(3, table(`tf-lv-1,lv-1,A,,,${T}`, `tf-lv-2,lv-2,A,,,joining ${T}`, `tf-lv-2.d-1.width,lv-2,A,d-1,width,${T}`, `tf-lv-2.w-7,lv-2,A,w-7,,check ${T}`))))).toEqual([]);
  });

  it.each<[string, string[], RegExp[]]>([
    ['a level that is gone, and so a floor of one', [`tf-lv-1,lv-1,A,,,${T}`, `tf-lv-9,lv-9,A,,,${T}`], [/:2 .*only this level left/, /:3 .*level_id "lv-9" references non-existent id/]],
    ['a level in two floors', ['tf-lv-1,lv-1,A,,,', 'tf-lv-2,lv-2,A,,,', 'tf-lv-3,lv-3,B,,,', 'tf-lv-4,lv-4,B,,,', 'tf-lv-2.,lv-2,B,,,'], [/:6 .*lv-2 is in typical floor A already/, /:6 .*id "tf-lv-2." must be "tf-lv-2"/]],
    ['an id that is not made of the row', ['tf-1,lv-1,A,,,', 'tf-lv-2,lv-2,A,,,'], [/:2 .*must be "tf-lv-1"/]],
    ['a change on a level that is no member', ['tf-lv-1,lv-1,A,,,', 'tf-lv-2,lv-2,A,,,', 'tf-lv-3.d-1,lv-3,A,d-1,,'], [/:4 .*lv-3 is not in typical floor A/]],
    ['a field of no element, and an unknown word', ['tf-lv-1,lv-1,A,,width,', 'tf-lv-2,lv-2,A,,,later 2026'], [/:2 .*must be/, /:2 .*field needs element_id/, /:3 .*state "later 2026"/]],
  ])('reports %s', (_, rows, want) => {
    const issues = validate(put(building(4, table(...rows)))).filter((i) => i.startsWith('global/typical_floor.csv'));
    for (const w of want) expect(issues.some((i) => w.test(i)), `${w} in\n${issues.join('\n')}`).toBe(true);
    expect(issues).toHaveLength(want.length);
  });

  it('is for global/ only', () => {
    expect(validate(put(building(2, { 'lv-1/typical_floor.csv': HEAD }))).join('\n')).toMatch(/typical_floor/);
  });

  it('names', () => {
    expect([typicalRowId('lv-9'), typicalRowId('lv-9', 'd-3', 'width'), typicalRowId('lv-9', 'w-1')]).toEqual(['tf-lv-9', 'tf-lv-9.d-3.width', 'tf-lv-9.w-1']);
    expect([freeTypicalName(new Set()), freeTypicalName(new Set(['A', 'C'])), freeTypicalName(new Set(Array.from({ length: 26 }, (_, i) => String.fromCharCode(65 + i))))]).toEqual(['A', 'B', 'A2']);
  });
});

describe('merge', () => {
  const rows = () => readCsv(join(root, 'out', 'global', 'typical_floor.csv')).rows;
  it('keeps the floor, with the new ids of levels and elements, one on every level', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const a = put({ ...building(3, table('tf-lv-2,lv-2,A,,,', 'tf-lv-3,lv-3,A,,,', `tf-lv-3.d-1.width,lv-3,A,d-1,width,${T}`)) }, 'a');
    // The second project has a level below, so all levels move up by one
    const b = put({ ...building(1), 'global/level.csv': 'id,number,name,elevation\nlv-1,-1,Basement,-3\n' }, 'b');
    await merge([a, b], join(root, 'out'));
    const door = (lv: string) => readCsv(join(root, 'out', lv, 'door.csv')).rows[0]!.id;
    expect(door('lv-3')).toBe(door('lv-4'));
    expect(rows().map((r) => [r.id, r.level_id, r.element_id, r.state])).toEqual([['tf-lv-3', 'lv-3', '', ''], ['tf-lv-4', 'lv-4', '', ''], [`tf-lv-4.${door('lv-4')}.width`, 'lv-4', door('lv-4'), T]]);
    expect(validate(join(root, 'out')).filter((i) => i.includes('typical'))).toEqual([]);
  });

  it('one floor in both stays one; another of the same name gets its own; overlapping ones stay the first\'s', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const a = put(building(6, table('tf-lv-1,lv-1,A,,,', 'tf-lv-2,lv-2,A,,,')), 'a');
    const same = put(building(6, table('tf-lv-1,lv-1,X,,,', 'tf-lv-2,lv-2,X,,,', 'tf-lv-2.d-1,lv-2,X,d-1,,')), 'b');
    const other = put(building(6, table('tf-lv-3,lv-3,A,,,', 'tf-lv-4,lv-4,A,,,')), 'c');
    const over = put(building(6, table('tf-lv-4,lv-4,C,,,', 'tf-lv-5,lv-5,C,,,', 'tf-lv-6,lv-6,C,,,')), 'd');
    await merge([a, same, other, over], join(root, 'out'));
    expect(rows().filter((r) => !r.element_id).map((r) => r.level_id + r.name)).toEqual(['lv-1A', 'lv-2A', 'lv-3B', 'lv-4B', 'lv-5C', 'lv-6C']);
    expect(rows().filter((r) => r.element_id).map((r) => r.name)).toEqual(['A']);
    expect(warn.mock.calls.join()).toMatch(/lv-4/);
  });

  it('a record of an element that is gone does not go to another project\'s', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const floor = ['tf-lv-1,lv-1,A,,,', 'tf-lv-2,lv-2,A,,,'];
    const a = put(building(2, table(...floor)), 'a');
    // d-1 is deleted on lv-2 only and stays noted; nothing in b is called w-3
    const b = put({ ...building(2, table(...floor, `tf-lv-2.w-3,lv-2,A,w-3,,${T}`, `tf-lv-2.d-1,lv-2,A,d-1,,${T}`)), 'lv-2/door.csv': 'id,number,host_id,position,width,height\n' }, 'b');
    await merge([a, b], join(root, 'out'));
    const doors = readCsv(join(root, 'out', 'lv-1', 'door.csv')).rows.map((r) => r.id);
    expect(rows().filter((r) => r.element_id).map((r) => r.element_id)).toEqual([doors[1]]);
  });

  it('without the table there is none', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    await merge([put(building(2), 'a'), put(building(2), 'b')], join(root, 'out'));
    expect(existsSync(join(root, 'out', 'global', 'typical_floor.csv'))).toBe(false);
  });
});

describe('ids repeat on every level: a reference is to its own level', () => {
  it('a door whose wall is gone on its level is reported, also when another level has one of that id', () => {
    const dir = put(building(3));
    expect(validate(dir)).toEqual([]);
    writeFileSync(join(dir, 'lv-3/wall.csv'), 'id,number,thickness\nw-2,,0.2\n');
    writeFileSync(join(dir, 'lv-3/wall.geojson'), fc(line('w-2', 5)));
    expect(validate(dir)).toEqual([expect.stringMatching(/^lv-3\/door\.csv:2 {2}host_id "w-1" is not on lv-3 or in global\//)]);
    // In global/ it may be
    writeFileSync(join(dir, 'global/wall.csv'), 'id,number,thickness,base_level_id,top_level_id\nw-1,,0.2,lv-1,lv-3\n');
    writeFileSync(join(dir, 'global/wall.geojson'), fc(line('w-1', 0)));
    expect(validate(dir).filter((i) => i.includes('host_id'))).toEqual([]);
  });

  const nodes = (z: number) => fc({ type: 'Feature', properties: { id: 'mn-1' }, geometry: { type: 'Point', coordinates: [0, 0, z] } });
  const pipe = { 'lv-1/pipe.csv': 'id,number,shape,size_x,system_type,from,to\npi-1,,round,0.1,DCW,mn-1,\n', 'lv-1/pipe.geojson': fc({ type: 'Feature', properties: { id: 'pi-1' }, geometry: { type: 'LineString', coordinates: [[0, 0, 5], [0, 4, 5]] } }) };
  const node = (n: number, z: number) => ({ [`lv-${n}/mep_node.csv`]: 'id,number,kind\nmn-1,,\n', [`lv-${n}/mep_node.geojson`]: nodes(z) });
  it('a pipe may end at the one node of another level; with several it is not guessed: a warning, no error', () => {
    const joined = (dir: string) => { const r = build(dir); expect([r.issues, validate(dir)]).toEqual([[], []]); return r.warnings.filter((w) => w.includes('_ref]')); };
    expect(joined(put(building(3, { ...pipe, ...node(2, 5) }), 'one'))).toEqual([]);
    expect(joined(put(building(3, { ...pipe, ...node(2, 5), ...node(3, 8) }), 'two'))).toEqual([expect.stringMatching(/pi-1: \[ambiguous_ref\].*several other levels have one: lv-2, lv-3/)]);
  });

  it('a device may be on the circuit of a panel on another level: its own first, then global/, then the only one', () => {
    const panel = (n: number, rating = 16) => ({
      [`lv-${n}/equipment.csv`]: 'id,number,equipment_type\neq-1,LP,panelboard\n', [`lv-${n}/circuit.csv`]: `id,number,host_id,voltage,poles,rating\nci-1,C${n},eq-1,230,1,${rating}\n`,
      [`lv-${n}/equipment.geojson`]: fc({ type: 'Feature', properties: { id: 'eq-1' }, geometry: { type: 'Point', coordinates: [1, 1, n * 3] } }),
    });
    const outlet = (n: number) => ({
      [`lv-${n}/terminal.csv`]: 'id,number,terminal_type,load,circuit_id\ntm-1,,power_outlet,3000,ci-1\n',
      [`lv-${n}/terminal.geojson`]: fc({ type: 'Feature', properties: { id: 'tm-1' }, geometry: { type: 'Point', coordinates: [2, 2, n * 3] } }),
    });
    const told = (files: Record<string, string>, name: string) => { const dir = put(building(4, files), name), r = build(dir); expect([r.issues, validate(dir)]).toEqual([[], []]); return r.warnings.filter((w) => /circuit/.test(w)); };
    // (its load counts for that circuit)
    expect(told({ ...panel(1), ...outlet(2) }, 'other')).toEqual([expect.stringMatching(/lv-1\/circuit.*circuit_overload.*3000 W/)]);
    expect(told({ ...panel(1), ...panel(3), ...outlet(2) }, 'several')).toEqual([expect.stringMatching(/^lv-2\/terminal\.csv {2}tm-1: \[ambiguous_ref\].*lv-1, lv-3/)]);
    expect(told({ ...panel(1), ...panel(3), ...outlet(3) }, 'own')).toEqual([expect.stringMatching(/lv-3\/circuit.*circuit C3: 3000 W/)]);
  });

  it('a group on another level is one error', () => {
    const dir = put(building(2, { 'lv-1/model_group.csv': 'id,name,x,y,rotation\nmg-1,G,0,0,0\n', 'lv-1/wall.csv': 'id,number,thickness,group_id\nw-1,,0.2,mg-1\nw-2,,0.2,\n', 'lv-2/wall.csv': 'id,number,thickness,group_id\nw-1,,0.2,mg-1\nw-2,,0.2,\n' }));
    expect(validate(dir)).toEqual([expect.stringMatching(/^lv-2\/wall\.csv:2 {2}group_id "mg-1"/)]);
  });

  it('a wall top attached to a slab two far levels have gets a warning', () => {
    const slab = (n: number) => ({ [`lv-${n}/slab.csv`]: 'id,number,thickness\nsl-1,,0.2\n', [`lv-${n}/slab.geojson`]: fc({ type: 'Feature', properties: { id: 'sl-1' }, geometry: { type: 'Polygon', coordinates: [[[0, 0], [9, 0], [9, 9], [0, 9], [0, 0]]] } }) });
    const walls = { 'lv-1/wall.csv': 'id,number,thickness,top_level_id,top_attach_id\nw-1,,0.2,lv-2,sl-1\nw-2,,0.2,lv-2,\n' };
    const warned = (dir: string) => build(dir).warnings.filter((w) => w.includes('top_attach_id'));
    expect(warned(put(building(5, { ...walls, ...slab(4), ...slab(5) }), 'far'))).toEqual([expect.stringMatching(/^lv-1\/wall\.csv {2}w-1: .*lv-4, lv-5/)]);
    expect(warned(put(building(5, { ...walls, ...slab(2), ...slab(5) }), 'top'))).toEqual([]);
    expect(warned(put(building(5, { ...walls, ...slab(5) }), 'one'))).toEqual([]);
    expect(readFileSync(join(root, 'far', 'lv-1/wall.csv'), 'utf8')).toContain('sl-1');
  });
});
