// @vitest-environment happy-dom
/** `space.geojson` holds outlines that `bimdown build` derived: they go with the room's row, and never make a room. */
import { describe, expect, it } from 'vitest';
import { fc } from '../test/memoryDataSource.ts';
import { ProjectShell } from '../test/projectShell.ts';
import type { CanonicalElement } from '../model/elements.ts';
import type { EditorState } from '../state/editorTypes.ts';
import { freeLevelId, levelElements } from '../state/levelEdits.ts';

const square = (id: string, x: number) => ({ type: 'Feature', properties: { id, area: 9 }, geometry: { type: 'Polygon', coordinates: [[[x, 0], [x + 3, 0], [x + 3, 3], [x, 3], [x, 0]]] } });
const files = (rooms = 'sp-1,101,1,1,West\nsp-2,102,5,1,East\n'): Record<string, string> => ({
  'project_metadata.json': JSON.stringify({ format_version: '3.0', units: 'm', spatial_z: 'absolute' }),
  'global/level.csv': 'id,number,name,elevation\nlv-1,1,L1,0\nlv-2,2,L2,3\n',
  ...(rooms ? { 'lv-1/space.csv': `id,number,x,y,name\n${rooms}` } : {}),
  'lv-1/space.geojson': fc([square('sp-1', 0), square('sp-2', 4)]),
  'lv-1/opening.csv': 'id,number,host_id\nop-1,,\nop-2,,\n',
  'lv-1/opening.geojson': fc([square('op-1', 0), square('op-2', 4)]),
  'lv-2/wall.csv': 'id,number,thickness\nw-1,1,0.2\n',
  'lv-2/wall.geojson': fc([{ type: 'Feature', properties: { id: 'w-1' }, geometry: { type: 'LineString', coordinates: [[0, 0], [5, 0]] } }]),
});
const ids = (s: EditorState, table = 'space', level = 'lv-1') => [...levelElements(s, level).values()].filter(e => e.tableName === table).map(e => e.id).sort();
const outlines = (p: ProjectShell, table = 'space') => (JSON.parse(p.ds.files[`lv-1/${table}.geojson`] ?? '{"features":[]}') as { features: { properties: { id: string } }[] }).features.map(f => f.properties.id);

describe('a deleted room', () => {
  it('stays deleted over a reload, and its outline goes; the others keep theirs', async () => {
    const p = await ProjectShell.open(files());
    await p.dispatch({ type: 'SET_LEVEL', levelId: 'lv-1' }, { type: 'DELETE_ELEMENTS', ids: ['lv-1:sp-1'] });
    expect([outlines(p), ids((await ProjectShell.open({ ...p.ds.files })).state)]).toEqual([['sp-2'], ['sp-2']]);
    await p.dispatch({ type: 'UNDO' });
    expect(ids((await ProjectShell.open({ ...p.ds.files })).state)).toEqual(['sp-1', 'sp-2']);
    await p.dispatch({ type: 'DELETE_ELEMENTS', ids: ['lv-1:sp-1', 'lv-1:sp-2'] });
    expect(Object.keys(p.ds.files).filter(f => f.includes('space'))).toEqual([]);
  });

  it('gets its outline back with an undo; another room under its id does not get it', async () => {
    const p = await ProjectShell.open(files()), was = JSON.parse(p.ds.files['lv-1/space.geojson']!);
    await p.dispatch({ type: 'SET_LEVEL', levelId: 'lv-1' }, { type: 'DELETE_ELEMENTS', ids: ['lv-1:sp-1', 'lv-1:sp-2'] });
    expect(outlines(p)).toEqual([]);
    await p.dispatch({ type: 'UNDO' });
    expect(JSON.parse(p.ds.files['lv-1/space.geojson']!)).toEqual(was);
    await p.dispatch({ type: 'REDO' });
    expect(outlines(p)).toEqual([]);
    const room = { id: 'sp-1', tableName: 'space', discipline: 'architecture', geometry: 'point', position: { x: 30, y: 1 }, width: 0, height: 0, attrs: { id: 'sp-1', name: 'Other' } } as unknown as CanonicalElement;
    await p.dispatch({ type: 'CREATE_ELEMENT', element: room });
    expect([ids(p.state), outlines(p)]).toEqual([['sp-1'], []]);
  });

  it('back with an undo, does not get an outline again that a build has dropped since', async () => {
    const p = await ProjectShell.open(files());
    await p.dispatch({ type: 'SET_LEVEL', levelId: 'lv-1' }, { type: 'DELETE_ELEMENTS', ids: ['lv-1:sp-1'] });
    await p.dispatch({ type: 'UNDO' });
    expect(outlines(p).sort()).toEqual(['sp-1', 'sp-2']);
    p.ds.files['lv-1/space.geojson'] = fc([square('sp-2', 4)]);
    await p.dispatch({ type: 'UPDATE_ATTRS', id: 'sp-1', attrs: { name: 'Hall' } });
    expect(outlines(p)).toEqual(['sp-2']);
  });

  it('also from another level', async () => {
    const p = await ProjectShell.open(files());
    await p.dispatch({ type: 'SET_LEVEL', levelId: 'lv-2' }, { type: 'DELETE_ELEMENTS', ids: ['lv-1:sp-1'] });
    expect([outlines(p), ids(p.state)]).toEqual([['sp-2'], ['sp-2']]);
  });

  it.each([['one row left', 'sp-2,102,5,1,East\n', ['sp-2']], ['no rows left', '', []]])('a project saved with the outline left behind (%s) opens without the room; nothing is written until a room is edited', async (_, rows, rooms) => {
    const f = files(rows), p = await ProjectShell.open(f), was = { ...p.ds.files };
    await p.dispatch({ type: 'SET_LEVEL', levelId: 'lv-1' });
    expect([ids(p.state), p.ds.files]).toEqual([rooms, was]);
    if (!rows) return;
    await p.dispatch({ type: 'UPDATE_ATTRS', id: 'sp-2', attrs: { name: 'Office' } });
    expect(outlines(p)).toEqual(['sp-2']);
  });
});

it('a slab opening drawn in both files goes from both', async () => {
  const p = await ProjectShell.open(files());
  await p.dispatch({ type: 'SET_LEVEL', levelId: 'lv-1' }, { type: 'DELETE_ELEMENTS', ids: ['lv-1:op-1'] });
  expect([outlines(p, 'opening'), ids((await ProjectShell.open({ ...p.ds.files })).state, 'opening')]).toEqual([['op-2'], ['op-2']]);
});

it('a new level never gets the files of a deleted one', async () => {
  const p = await ProjectShell.open(files());
  await p.dispatch({ type: 'REMOVE_LEVEL', levelId: 'lv-2' });
  const { id, n } = freeLevelId(p.state);
  expect(n).toBe(2);
  await p.dispatch({ type: 'ADD_LEVEL', level: { id, number: String(n), name: 'New', elevation: 3 } });
  expect(ids((await ProjectShell.open({ ...p.ds.files })).state, 'wall', id)).toEqual([]);
});
