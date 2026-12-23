// @vitest-environment happy-dom
/** A wall over several storeys: its base and top can be set again, also back to one level, with what refers to it. */
import { describe, expect, it } from 'vitest';
import '../elements/registerAll.ts';
import { fc } from '../test/memoryDataSource.ts';
import { ProjectShell } from '../test/projectShell.ts';
import type { LineElement } from '../model/elements.ts';
import { REF_ATTRS } from '../model/refs.ts';
import { globalLines, globalLinesOnLevel } from '../model/globalHosts.ts';
import { loadGrids, loadProject } from '../utils/loader.ts';
import type { EditorAction, EditorState } from './editorTypes.ts';
import { levelElements } from './levelEdits.ts';
import { getSelectedElementData } from './selectors.ts';

const line = (id: string, a: number[], b: number[]) => ({ type: 'Feature', properties: { id }, geometry: { type: 'LineString', coordinates: [a, b] } });
/** Four levels; everything is on lv-2. */
const files = (): Record<string, string> => ({
  'project_metadata.json': JSON.stringify({ format_version: '3.0', units: 'm', spatial_z: 'absolute' }),
  'global/level.csv': 'id,number,name,elevation\nlv-1,1,L1,0\nlv-2,2,L2,3\nlv-3,3,L3,6\nlv-4,4,L4,9\n',
  'lv-2/wall.csv': 'id,number,thickness\nw-1,1,0.2\nw-2,2,0.2\n',
  'lv-2/wall.geojson': fc([line('w-1', [0, 0], [10, 0]), line('w-2', [10, 0], [10, 5])]),
  'lv-2/door.csv': 'id,number,host_id,position,width,height\nd-1,D1,w-1,3,0.9,2.1\n',
  'lv-2/slab.csv': 'id,number,function,thickness,boundary_walls,boundary_face\nsl-1,S1,floor,0.2,w-1;w-2,centerline\n',
  'lv-2/slab.geojson': fc([{ type: 'Feature', properties: { id: 'sl-1' }, geometry: { type: 'Polygon', coordinates: [[[0, 0], [10, 0], [10, 5], [0, 5], [0, 0]]] } }]),
  'lv-2/tag.csv': 'id,host_id,x,y,content\ntg-1,w-1,5,1,number\n',
  'lv-2/dimension.csv': 'id,start_x,start_y,end_x,end_y,start_ref,end_ref,direction,offset,text\ndm-1,0,0,10,0,w-1:start,w-2,0,1,\n',
});
const REFS = { 'd-1': 'w-1', 'sl-1': 'w-1;w-2', 'tg-1': 'w-1', 'dm-1': 'w-1:start w-2' };
const refs = (s: EditorState, lv: string) => Object.fromEntries([...levelElements(s, lv).values()]
  .map(e => [e.id, [...new Set([...REF_ATTRS.map(k => e.attrs[k]), e.hostId])].filter(Boolean).join(' ')] as const).filter(([, r]) => r));
const set = (id: string, attrs: Record<string, string>): EditorAction => ({ type: 'UPDATE_ATTRS', id, attrs });
const UNDO: EditorAction = { type: 'UNDO' }, REDO: EditorAction = { type: 'REDO' };
const stands = (s: EditorState) => s.project!.levels.filter(l => globalLinesOnLevel(s.project, l.id).length > 0).map(l => l.id);
const span = (s: EditorState) => globalLines(s.project).map(w => [w.id, w.attrs.base_level_id, w.attrs.top_level_id]);
const reload = async (p: ProjectShell) => (await ProjectShell.open({ ...p.ds.files })).state;
/** The wall of lv-2 raised to the roof. */
async function raised(f = files()) {
  const p = await ProjectShell.open(f);
  await p.dispatch({ type: 'SET_LEVEL', levelId: 'lv-2' }, { type: 'SELECT', ids: ['lv-2:w-1'] }, set('lv-2:w-1', { top_level_id: 'lv-4' }));
  return p;
}
const doorOn = (p: ProjectShell, levelId: string): EditorAction => {
  const w = globalLines(p.state.project)[0]!;
  return { type: 'CREATE_ELEMENT', element: { ...w, id: 'd-5', tableName: 'door', start: { x: 1.55, y: 0 }, end: { x: 2.45, y: 0 }, hostId: w.id, locationParam: 2, attrs: { host_id: w.id, position: '2', width: '0.9', height: '2.1', number: levelId } } as LineElement };
};

describe('a wall over several storeys', () => {
  it('stands on the level it was raised on, also after a reload', async () => {
    const p = await raised();
    for (const s of [p.state, await reload(p)]) expect([span(s), stands(s)]).toEqual([[['w-1', 'lv-2', 'lv-4']], ['lv-2', 'lv-3']]);
    expect(p.ds.files['global/wall.csv']).toMatch(/base_level_id/);
    expect([...p.state.selectedIds]).toEqual(['global:w-1']);
  });

  it('comes back to its level with its door, tag, dimension and floor; undo and redo go there and back', async () => {
    const p = await ProjectShell.open((await raised()).ds.files);
    const was = p.ds.files['global/wall.csv'];
    await p.dispatch({ type: 'SET_LEVEL', levelId: 'lv-3' }, { type: 'SELECT', ids: ['global:w-1'] }, set('global:w-1', { top_level_id: 'lv-3' }));
    const back = (s: EditorState) => {
      const w = levelElements(s, 'lv-2').get('w-1') as LineElement;
      expect([span(s), refs(s, 'lv-2'), w.end, w.attrs.top_level_id, w.attrs.base_level_id]).toEqual([[], REFS, { x: 10, y: 0 }, 'lv-3', undefined]);
    };
    back(p.state);
    // Still selected, on its own level now, which the plan opens; there it is edited as any other
    expect([p.state.currentLevel, [...getSelectedElementData(p.state).keys()]]).toEqual(['lv-2', ['lv-2:w-1']]);
    back(await reload(p));
    const s = await p.dispatch(UNDO);
    expect([span(s), levelElements(s, 'lv-2').has('w-1'), refs(s, 'lv-2')]).toEqual([[['w-1', 'lv-2', 'lv-4']], false, REFS]);
    expect(p.ds.files['global/wall.csv']).toBe(was);
    back(await p.dispatch(REDO));
    back(await reload(p));
    await p.dispatch(set('lv-2:w-1', { thickness: '0.4' }));
    expect(levelElements(await reload(p), 'lv-2').get('w-1')!.attrs.thickness).toBe('0.4');
  });

  it('gets another base, top and offset while it stays over several, in one step each', async () => {
    const p = await raised();
    const n = p.state.history.undoStack.length;
    let s = await p.dispatch(set('global:w-1', { base_offset: '0.5' }), set('global:w-1', { base_offset: '-0.5' }));
    expect([span(s), globalLines((await reload(p)).project)[0]!.attrs.base_offset, s.history.undoStack.length]).toEqual([[['w-1', 'lv-2', 'lv-4']], '-0.5', n + 2]);
    s = await p.dispatch(set('global:w-1', { base_level_id: 'lv-1' }));
    expect([span(s), stands(s)]).toEqual([[['w-1', 'lv-1', 'lv-4']], ['lv-1', 'lv-2', 'lv-3']]);
    s = await p.dispatch(UNDO, UNDO, UNDO);
    expect([span(s), globalLines(s.project)[0]!.attrs.base_offset ?? '']).toEqual([[['w-1', 'lv-2', 'lv-4']], '']);
  });

  it('with its base a little above the floor is still on its base level, with its doors', async () => {
    const f = files();
    f['lv-2/wall.csv'] = 'id,number,thickness\nw-1,1,0.2\nw-2,2,0.2\n';
    f['lv-2/wall.geojson'] = f['lv-2/wall.geojson']!.replace('"id":"w-1"', '"id":"w-1","base_offset":0.15');
    const p = await raised(f);
    for (const s of [p.state, await reload(p)]) expect([globalLines(s.project)[0]!.attrs.base_offset, stands(s)]).toEqual(['0.15', ['lv-2', 'lv-3']]);
    const s = await p.dispatch(set('global:w-1', { base_offset: '3' }));
    expect([s.refusal?.key, globalLines(s.project)[0]!.attrs.base_offset]).toEqual(['notice.spanHeld', '0.15']);
  });

  it('is not taken from under a door on a level it would leave; a top below the base is refused', async () => {
    const p = await raised();
    await p.dispatch({ type: 'SET_LEVEL', levelId: 'lv-3' }, doorOn(p, 'lv-3'));
    const steps = p.state.history.undoStack.length;
    let s = await p.dispatch(set('global:w-1', { top_level_id: 'lv-3' }));
    expect([span(s), s.refusal?.key, (s.refusal?.values?.levels as { id: string }[]).map(l => l.id), s.history.undoStack.length]).toEqual([[['w-1', 'lv-2', 'lv-4']], 'notice.spanHeld', ['lv-3'], steps]);
    s = await p.dispatch(set('global:w-1', { top_level_id: 'lv-1' }));
    expect([span(s), s.refusal?.key]).toEqual([[['w-1', 'lv-2', 'lv-4']], 'notice.topBelowBase']);
    s = await p.dispatch({ type: 'DELETE_ELEMENTS', ids: ['d-5'] }, set('global:w-1', { top_level_id: 'lv-3' }));
    expect([span(s), levelElements(s, 'lv-2').has('w-1')]).toEqual([[], true]);
  });

  it('on a level it leaves, its tag goes and a floor lets go of it; undo brings them back', async () => {
    const f = (await raised()).ds.files;
    f['global/wall.csv'] = f['global/wall.csv']!.replace('lv-2', 'lv-1');
    const p = await ProjectShell.open(Object.fromEntries(Object.entries(f).filter(([k]) => !k.includes('door'))));
    await p.dispatch({ type: 'SET_LEVEL', levelId: 'lv-1' });
    const { 'd-1': _, ...rest } = REFS;
    const s = await p.dispatch(set('global:w-1', { top_level_id: 'lv-2' }));
    expect([levelElements(s, 'lv-1').has('w-1'), refs(s, 'lv-2')]).toEqual([true, { 'dm-1': 'w-2' }]);
    expect(refs(await p.dispatch(UNDO), 'lv-2')).toEqual(rest);
    expect(refs(await reload(p), 'lv-2')).toEqual(rest);
  });

  it('takes a free id when its base level has a wall of that number', async () => {
    const f = (await raised()).ds.files;
    f['lv-1/wall.csv'] = 'id,number,thickness\nw-1,9,0.3\n';
    f['lv-1/wall.geojson'] = fc([line('w-1', [0, 50], [6, 50])]);
    const p = await ProjectShell.open(Object.fromEntries(Object.entries(f).filter(([k]) => k.startsWith('global') || k.startsWith('lv-1') || k.startsWith('project'))));
    const s = await p.dispatch(set('global:w-1', { base_level_id: 'lv-1', top_level_id: 'lv-2' }));
    expect([...levelElements(s, 'lv-1').values()].map(e => [e.id, (e as LineElement).start.y])).toEqual([['w-1', 50], ['w-2', 0]]);
    expect(span(await p.dispatch(UNDO))).toEqual([['w-1', 'lv-2', 'lv-4']]);
  });
});

describe('undo of a move to or from global/ after others changed the model', () => {
  const again = async (p: ProjectShell) => { await p.dispatch({ type: 'SET_PROJECT', model: 'm', project: await loadProject(p.ds), grids: await loadGrids(p.ds) }); };
  const said = (s: EditorState) => s.refusal?.key;

  it('leaves the wall over several storeys when someone else has moved it or put a door on it above', async () => {
    const p = await raised();
    p.ds.files['global/wall.geojson'] = p.ds.files['global/wall.geojson']!.replace('[0,0],[10,0]', '[0,8],[10,8]');
    await again(p);
    let s = await p.dispatch(UNDO);
    expect([span(s), levelElements(s, 'lv-2').has('w-1'), said(s)]).toEqual([[['w-1', 'lv-2', 'lv-4']], false, 'notice.othersKept']);
    s = await p.dispatch(REDO);
    expect([span(s), (globalLines(s.project)[0] as LineElement).start.y]).toEqual([[['w-1', 'lv-2', 'lv-4']], 8]);

    const q = await raised();
    q.ds.files['lv-3/door.csv'] = 'id,number,host_id,position,width,height\nd-9,D9,w-1,3,0.9,2.1\n';
    await again(q);
    s = await q.dispatch(UNDO);
    expect([span(s), levelElements(s, 'lv-2').has('w-1'), refs(s, 'lv-3'), said(s)]).toEqual([[['w-1', 'lv-2', 'lv-4']], false, { 'd-9': 'w-1' }, 'notice.othersKept']);
  });

  it('a return to one level is undone only while that wall is still there', async () => {
    const p = await raised();
    await p.dispatch(set('global:w-1', { top_level_id: 'lv-3' }));
    p.ds.files['lv-2/wall.geojson'] = p.ds.files['lv-2/wall.geojson']!.replace('[0,0],[10,0]', '[0,8],[10,8]');
    await again(p);
    const s = await p.dispatch(UNDO);
    expect([span(s), (levelElements(s, 'lv-2').get('w-1') as LineElement).start.y, said(s)]).toEqual([[], 8, 'notice.othersKept']);
  });
});
