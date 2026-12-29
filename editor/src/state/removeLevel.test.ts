// @vitest-environment happy-dom
/** Deleting a level moves nothing on the others: what was measured from it is measured from the next one, and undo brings all of it back. */
import { describe, expect, it } from 'vitest';
import { fc } from '../test/memoryDataSource.ts';
import { modelOf, modelOnDisk, ProjectShell } from '../test/projectShell.ts';
import type { CanonicalElement } from '../model/elements.ts';
import { globalElementBase, globalLinesOnLevel, withGlobalHosts } from '../model/globalHosts.ts';
import { parseLayer } from '../model/parse.ts';
import { verticalSpan } from '../geometry/verticalSpan.ts';
import { isShaft, shaftRange } from '../model/crossLevel.ts';
import { loadGrids, loadProject } from '../utils/loader.ts';
import type { EditorAction, EditorState } from './editorTypes.ts';
import { levelElements } from './levelEdits.ts';
import { keptWithout } from './removeLevel.ts';

const at = (id: string, type: string, coordinates: unknown, more = {}) => ({ type: 'Feature', properties: { id, ...more }, geometry: { type, coordinates } });
const square = [[[0, 0], [2, 0], [2, 2], [0, 2], [0, 0]]];
const files = (): Record<string, string> => ({
  'project_metadata.json': JSON.stringify({ format_version: '3.0', units: 'm', spatial_z: 'absolute' }),
  'global/level.csv': 'id,number,name,elevation\nlv-1,1,L1,0\nlv-2,2,L2,3\nlv-3,3,L3,7\nlv-4,4,L4,10\nlv-5,5,L5,13.5\n',
  // w-11 lv-2 to lv-5, w-12 lv-1 to lv-4, w-13 with no base and no top named
  'global/wall.csv': 'id,number,thickness,base_level_id,top_level_id\nw-11,,0.2,lv-2,lv-5\nw-12,,0.2,lv-1,lv-4\nw-13,,0.2,,\n',
  'global/wall.geojson': fc([at('w-11', 'LineString', [[0, 0], [10, 0]], { base_offset: 0.2 }), at('w-12', 'LineString', [[0, 9], [10, 9]], { top_offset: -0.5 }), at('w-13', 'LineString', [[0, 20], [10, 20]])]),
  'global/structure_column.csv': 'id,number,shape,size_x,size_y,base_level_id,top_level_id\nsc-11,,rect,0.4,0.4,lv-1,lv-3\n',
  'global/structure_column.geojson': fc([at('sc-11', 'Point', [30, 0])]),
  'global/slab.csv': 'id,number,function,thickness\nsl-11,,floor,0.2\n',
  'global/slab.geojson': fc([at('sl-11', 'Polygon', square, { base_offset: 1 })]),
  'lv-1/opening.csv': 'id,number,top_level_id,base_offset,top_offset\nop-1,,lv-4,0,0.3\n',
  'lv-1/opening.geojson': fc([at('op-1', 'Polygon', square)]),
  'lv-1/stair.csv': 'id,number,top_level_id,width,step_count,multistory_top_level_id\nst-1,,lv-2,1.2,18,lv-4\n',
  'lv-1/stair.geojson': fc([at('st-1', 'LineString', [[20, 0, 0], [25, 0, 3]])]),
  ...Object.fromEntries(['lv-1', 'lv-2', 'lv-3', 'lv-4'].flatMap(lv => [
    [`${lv}/wall.csv`, `id,number,thickness,top_level_id\nw-1,1,0.2,\nw-2,2,0.2,${lv.replace(/\d/, d => String(+d + 1))}\n`],
    [`${lv}/wall.geojson`, fc([at('w-1', 'LineString', [[50, 0], [60, 0]]), at('w-2', 'LineString', [[50, 5], [60, 5]], { top_offset: -0.25 })])],
    [`${lv}/door.csv`, `id,number,host_id,position,width,height\nd-1,,w-1,3,0.9,2.1\n${lv === 'lv-1' ? '' : 'd-2,,w-11,3,0.9,2.1\n'}`],
  ])),
});
const round = (n: number) => Math.round(n * 1e4) / 1e4;
/** Bottom and top in space of all that has them, by place, and the walls over several storeys on each level. */
function space(s: EditorState): Record<string, unknown> {
  const levels = s.project!.levels, e = new Map(levels.map(l => [l.id, l.elevation]));
  const of = (el: CanonicalElement, base: number, levelId: string) => {
    if (isShaft(el)) return shaftRange({ el, levelId, elevation: base }, e);
    if (el.tableName === 'slab') return base + Number(el.attrs.base_offset);
    const v = verticalSpan(el.attrs, base, e, 3);
    return [base + v.baseOffset, base + v.baseOffset + v.height].map(round);
  };
  return Object.fromEntries([
    ...s.project!.globalLayers.flatMap(l => parseLayer(l)).map(el => [`global ${el.id}`, of(el, globalElementBase(el, e), 'global')]),
    ...levels.flatMap(l => [
      ...[...levelElements(s, l.id).values()].filter(el => /^(w|op)-/.test(el.id)).map(el => [`${l.id} ${el.id}`, of(el, l.elevation, l.id)]),
      [`on ${l.id}`, globalLinesOnLevel(s.project, l.id).map(w => w.id).sort()],
    ]),
  ]);
}
const orphans = (s: EditorState) => s.project!.levels.flatMap(l => {
  const there = levelElements(s, l.id), hosts = withGlobalHosts(s.project, l.id, there);
  return [...there.values()].filter(d => d.tableName === 'door' && !hosts.has(d.hostId!)).map(d => `${l.id} ${d.id}`);
});
const UNDO: EditorAction = { type: 'UNDO' }, REDO: EditorAction = { type: 'REDO' };

describe('a deleted level', () => {
  it.each(['lv-1', 'lv-2', 'lv-3', 'lv-4', 'lv-5'].flatMap(id => ['lv-3', id].map(open => [id, open])))('%s (open: %s): the rest stays where it is, undo and redo go there and back', async (id, open) => {
    const p = await ProjectShell.open(files());
    await p.dispatch({ type: 'SET_LEVEL', levelId: open });
    const was = modelOf(p.state), disk = await modelOnDisk(p.ds.files), before = space(p.state);
    const rest = Object.fromEntries(Object.entries(before).filter(([k]) => !k.includes(id)));
    const check = async (s: EditorState) => {
      expect(space(s)).toEqual(rest);
      expect(orphans(s)).toEqual([]);
      expect(JSON.stringify([modelOf(s).elements, modelOf(s).global])).not.toContain(`"${id}"`);
      expect(await modelOnDisk(p.ds.files)).toEqual(modelOf(s));
      expect(space((await ProjectShell.open({ ...p.ds.files })).state)).toEqual(rest);
    };
    await check(await p.dispatch({ type: 'REMOVE_LEVEL', levelId: id }));
    expect(p.state.history.undoStack).toHaveLength(1);
    const s = await p.dispatch(UNDO);
    expect(modelOf(s)).toEqual(was);
    expect(await modelOnDisk(p.ds.files)).toEqual(disk);
    await check(await p.dispatch(REDO));
    expect(modelOf(await p.dispatch(UNDO))).toEqual(was);
  });

  it('is measured from the next level, and the dialog can say how much is', async () => {
    const p = await ProjectShell.open(files());
    // w-11, w-13 (blank: up to the level above the lowest), and on lv-1 both walls and the stair
    expect(keptWithout(p.state, 'lv-2')).toMatchObject({ count: 5, stairs: 0 });
    expect(keptWithout(p.state, 'lv-4')).toMatchObject({ count: 4, stairs: 1 });
    const s = await p.dispatch({ type: 'REMOVE_LEVEL', levelId: 'lv-2' });
    const w = s.project!.globalLayers.find(l => l.tableName === 'wall')!.csvRows.get('w-11')!;
    expect([w.base_level_id, w.base_offset, w.top_level_id]).toEqual(['lv-3', '-3.8', 'lv-5']);
  });

  it('a stair repeated up to it ends at the level below', async () => {
    const p = await ProjectShell.open(files());
    const top = (s: EditorState) => levelElements(s, 'lv-1').get('st-1')!.attrs.multistory_top_level_id ?? '';
    expect(top(await p.dispatch({ type: 'REMOVE_LEVEL', levelId: 'lv-4' }))).toBe('lv-3');
    expect(top(await p.dispatch({ type: 'REMOVE_LEVEL', levelId: 'lv-3' }))).toBe('');
    expect(top(await p.dispatch(UNDO, UNDO))).toBe('lv-4');
  });

  it('nothing else is touched when nothing starts or ends at it', async () => {
    const p = await ProjectShell.open(files());
    await p.dispatch({ type: 'ADD_LEVEL', level: { id: 'lv-9', number: '9', name: 'N', elevation: 20 } });
    const global = p.ds.files['global/wall.csv'];
    expect(keptWithout(p.state, 'lv-9')).toMatchObject({ count: 0, stairs: 0 });
    await p.dispatch({ type: 'REMOVE_LEVEL', levelId: 'lv-9' });
    expect([p.ds.files['global/wall.csv'], p.state.history.undoStack.at(-1)!.multi]).toEqual([global, undefined]);
  });
});

describe('a level deleted by someone else', () => {
  it.each(['lv-1', 'lv-2', 'lv-4', 'lv-5'].flatMap(id => ['lv-3', id].map(open => [id, open])))('%s (open: %s): shows what a reload shows; undo and redo of earlier steps still work', async (id, open) => {
    const p = await ProjectShell.open(files());
    await p.dispatch({ type: 'SET_LEVEL', levelId: open }, { type: 'SELECT', ids: ['global:w-11'] },
      { type: 'UPDATE_ATTRS', id: 'global:w-11', attrs: { top_offset: '0.4' } }, { type: 'MOVE_ELEMENTS', ids: [`${open}:w-2`], dx: 1, dy: 0 }, { type: 'REMOVE_LEVEL', levelId: 'lv-3' });
    for (const f of Object.keys(p.ds.files)) if (f.startsWith(`${id}/`)) delete p.ds.files[f];
    p.ds.files['global/level.csv'] = p.ds.files['global/level.csv']!.replace(new RegExp(`^${id},.*\n`, 'm'), '');
    await p.dispatch({ type: 'SET_PROJECT', model: 'm', project: await loadProject(p.ds), grids: await loadGrids(p.ds) });
    const same = async (s: EditorState) => {
      expect(modelOf(s)).toEqual(await modelOnDisk(p.ds.files));
      expect(space(s)).toEqual(space((await ProjectShell.open({ ...p.ds.files })).state));
      expect(s.project!.levels.map(l => l.id)).toContain(s.currentLevel);
    };
    await same(p.state);
    for (const step of [UNDO, UNDO, UNDO, REDO, REDO, REDO]) await same(await p.dispatch(step));
  });

  it.each([false, true])('one that comes back by undo is written again; one that redo had left (%s) and others deleted stays gone', async left => {
    const p = await ProjectShell.open(files());
    await p.dispatch({ type: 'REMOVE_LEVEL', levelId: 'lv-3' });
    if (left) await p.dispatch(UNDO);
    const others = async (material: string) => {
      p.ds.files['lv-1/wall.csv'] = `id,number,thickness,material\nw-1,1,0.2,${material}\nw-2,2,0.2,\n`;
      await p.dispatch({ type: 'SET_PROJECT', model: 'm', project: await loadProject(p.ds), grids: await loadGrids(p.ds) });
    };
    // Done again it stays, as others have worked since and it holds something; then they delete it
    await others('brick');
    await p.dispatch(REDO);
    expect(p.state.project!.levels.some(l => l.id === 'lv-3')).toBe(left);
    for (const f of Object.keys(p.ds.files)) if (f.startsWith('lv-3/')) delete p.ds.files[f];
    p.ds.files['global/level.csv'] = p.ds.files['global/level.csv']!.replace(/^lv-3,.*\n/m, '');
    await others('stone');
    const s = await p.dispatch(UNDO);
    expect([...levelElements(s, 'lv-3').keys()].sort()).toEqual(left ? [] : ['d-1', 'd-2', 'w-1', 'w-2']);
    expect(await modelOnDisk(p.ds.files)).toEqual(modelOf(s));
  });

  it('undo of an added level leaves it when others have made a wall go up to it', async () => {
    const p = await ProjectShell.open(files());
    await p.dispatch({ type: 'ADD_LEVEL', level: { id: 'lv-9', number: '9', name: 'N', elevation: 20 } });
    p.ds.files['global/wall.csv'] = p.ds.files['global/wall.csv']!.replace('lv-5', 'lv-9');
    await p.dispatch({ type: 'SET_PROJECT', model: 'm', project: await loadProject(p.ds), grids: await loadGrids(p.ds) });
    const s = await p.dispatch(UNDO);
    expect([s.project!.levels.some(l => l.id === 'lv-9'), space(s)['global w-11']]).toEqual([true, [3.2, 20]]);
  });

  it('undo of a deletion leaves the wall that others have moved since in its new place', async () => {
    const p = await ProjectShell.open(files());
    await p.dispatch({ type: 'REMOVE_LEVEL', levelId: 'lv-2' });
    p.ds.files['global/wall.geojson'] = p.ds.files['global/wall.geojson']!.replace('[0,0],[10,0]', '[0,3],[10,3]');
    await p.dispatch({ type: 'SET_PROJECT', model: 'm', project: await loadProject(p.ds), grids: await loadGrids(p.ds) });
    const s = await p.dispatch(UNDO), w = parseLayer(s.project!.globalLayers.find(l => l.tableName === 'wall')!).find(x => x.id === 'w-11')!;
    expect([(w as unknown as { start: { y: number } }).start.y, w.attrs.base_level_id, w.attrs.base_offset]).toEqual([3, 'lv-2', '0.2']);
    expect(orphans(s)).toEqual([]);
  });
});
