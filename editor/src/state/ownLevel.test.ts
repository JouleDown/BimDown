// @vitest-environment happy-dom
/** An edit reaches the element it names on its own level; locked elements stay; nothing identical is stacked. */
import { describe, expect, it } from 'vitest';
import { fc } from '../test/memoryDataSource.ts';
import { ProjectShell } from '../test/projectShell.ts';
import type { LineElement } from '../model/elements.ts';
import { cutSelection } from './clipboardCommands.ts';
import { withoutStacked } from '../model/stacked.ts';
import { levelElements } from './levelEdits.ts';
import { getSelectedElementData } from './selectors.ts';
import { rootReducer } from './EditorContext.tsx';
import type { EditorAction, EditorState } from './editorTypes.ts';

const line = (id: string, a: number[], b: number[]) => ({ type: 'Feature', properties: { id }, geometry: { type: 'LineString', coordinates: [a, b] } });
const files = (): Record<string, string> => ({
  'project_metadata.json': JSON.stringify({ format_version: '3.0', units: 'm', spatial_z: 'absolute' }),
  'global/level.csv': 'id,number,name,elevation\nlv-1,1,L1,0\nlv-2,2,L2,3\nlv-3,3,L3,6\n',
  'global/wall.csv': 'id,number,thickness,base_level_id,top_level_id\nw-9,9,0.3,lv-1,lv-3\n',
  'global/wall.geojson': fc([line('w-9', [0, 9], [5, 9])]),
  ...Object.fromEntries(['lv-1', 'lv-2'].flatMap(lv => [
    [`${lv}/wall.csv`, `id,number,thickness\nw-1,${lv},0.2\nw-2,2,0.2\nw-9,own,0.2\n`],
    [`${lv}/wall.geojson`, fc([line('w-1', [0, 0], [10, 0]), line('w-2', [20, 0], [20, 5]), line('w-9', [30, 0], [30, 5])])],
    [`${lv}/door.csv`, 'id,number,host_id,position,width,height\nd-1,D1,w-1,3,0.9,2.1\n'],
  ])),
});
const ids = (s: EditorState, lv: string) => [...levelElements(s, lv).keys()].sort();
const globalIds = (s: EditorState) => s.project!.globalLayers.flatMap(l => [...l.csvRows.keys()]).filter(id => id.startsWith('w-')).sort();
const start = (s: EditorState, lv: string, id: string) => (levelElements(s, lv).get(id) as LineElement).start;
const in3D = async () => {
  const p = await ProjectShell.open(files());
  await p.dispatch({ type: 'SET_LEVEL', levelId: 'lv-1' }, { type: 'SET_VIEW_MODE', mode: '3d' });
  return p;
};
const ALL = ['d-1', 'w-1', 'w-2', 'w-9'];

describe('what is highlighted is what is changed', () => {
  it('picking an element of another level opens that level, layers switched off stay off', async () => {
    const p = await in3D();
    await p.dispatch({ type: 'TOGGLE_LAYER', key: 'architecture/door' });
    const s = await p.dispatch({ type: 'SELECT', ids: ['lv-2:w-1'] });
    expect([s.currentLevel, s.document!.levelId, [...s.selectedIds]]).toEqual(['lv-2', 'lv-2', ['lv-2:w-1']]);
    expect(s.visibleLayers.has('architecture/door')).toBe(false);
    expect(getSelectedElementData(s).get('lv-2:w-1')!.csv.number).toBe('lv-2');
    await p.dispatch({ type: 'DELETE_ELEMENTS', ids: [...s.selectedIds] });
    expect([ids(p.state, 'lv-1'), ids(p.state, 'lv-2')]).toEqual([ALL, ['w-2', 'w-9']]);
  });

  it.each<[string, EditorAction, (s: EditorState, lv: string) => unknown, unknown, unknown]>([
    ['delete', { type: 'DELETE_ELEMENTS', ids: ['lv-2:w-1'] }, ids, ALL, ['w-2', 'w-9']],
    ['a property', { type: 'UPDATE_ATTRS', id: 'lv-2:w-1', attrs: { thickness: '0.5' } }, (s, lv) => levelElements(s, lv).get('w-1')!.attrs.thickness, '0.2', '0.5'],
    ['a move', { type: 'MOVE_ELEMENTS', ids: ['lv-2:w-2'], dx: 1, dy: 0 }, (s, lv) => start(s, lv, 'w-2').x, 20, 21],
  ])('%s on another level (not open) reaches it there, is saved, and is one step', async (_, action, read, other, changed) => {
    const p = await in3D();
    const s = await p.dispatch(action);
    expect([s.currentLevel, read(s, 'lv-1'), read(s, 'lv-2'), s.history.undoStack.length]).toEqual(['lv-1', other, changed, 1]);
    const saved = await ProjectShell.open({ ...p.ds.files });
    expect([read(saved.state, 'lv-1'), read(saved.state, 'lv-2')]).toEqual([other, changed]);
    expect(read(await p.dispatch({ type: 'UNDO' }), 'lv-2')).toEqual(other);
  });

  it('a selection across levels is edited level by level in one step; the plan keeps what is on its level', async () => {
    const p = await in3D();
    await p.dispatch({ type: 'SELECT', ids: ['lv-1:w-2'] }, { type: 'SELECT', ids: ['lv-2:w-1'], additive: true });
    expect([p.state.currentLevel, getSelectedElementData(p.state).get('lv-2:w-1')!.csv.number]).toEqual(['lv-1', 'lv-2']);
    expect([...rootReducer(p.state, { type: 'SET_VIEW_MODE', mode: '2d' }).selectedIds]).toEqual(['lv-1:w-2']);
    const s = await p.dispatch({ type: 'DELETE_ELEMENTS', ids: [...p.state.selectedIds] });
    expect([ids(s, 'lv-1'), ids(s, 'lv-2'), s.history.undoStack.length, s.selectedIds.size]).toEqual([['d-1', 'w-1', 'w-9'], ['w-2', 'w-9'], 1, 0]);
    const back = await p.dispatch({ type: 'UNDO' });
    expect([ids(back, 'lv-1'), ids(back, 'lv-2')]).toEqual([ALL, ALL]);
  });

  it('cut removes only what it copied: elements of other levels stay, with a reason', async () => {
    const p = await in3D();
    await p.dispatch({ type: 'SELECT', ids: ['lv-1:w-2'] }, { type: 'SELECT', ids: ['lv-2:w-1'], additive: true });
    const cuts: EditorAction[] = [];
    expect(cutSelection(p.state, a => { cuts.push(a); })).toBe(true);
    const s = await p.dispatch(...cuts);
    expect([ids(s, 'lv-1'), ids(s, 'lv-2'), s.refusal?.key]).toEqual([['d-1', 'w-1', 'w-9'], ALL, 'notice.cutHere']);
  });

  it('a multi-storey element says it cannot be edited, and the level\'s wall of that id stays', async () => {
    const p = await in3D();
    for (const action of [{ type: 'DELETE_ELEMENTS', ids: ['global:w-9'] }, { type: 'UPDATE_ATTRS', id: 'global:w-9', attrs: { thickness: '1' } }] as EditorAction[]) {
      const seq = p.state.refusal?.seq ?? 0;
      const s = await p.dispatch(action);
      expect([ids(s, 'lv-1'), s.history.undoStack.length, s.refusal]).toEqual([ALL, 0, { seq: seq + 1, key: 'notice.globalElement', values: undefined }]);
    }
  });

  it('raising a top past a level moves the wall to global/, keeps the level\'s files, and undo takes it back', async () => {
    const p = await ProjectShell.open(files());
    await p.dispatch({ type: 'SET_LEVEL', levelId: 'lv-1' }, { type: 'UPDATE_ATTRS_MANY', ids: ['lv-1:w-2'], attrs: { top_level_id: 'lv-3' } });
    // (lv-2 has a w-2 as well: in global/ it is another number)
    const where = () => [/^w-2,/m.test(p.ds.files['lv-1/wall.csv'] ?? ''), /^w-3,/m.test(p.ds.files['global/wall.csv'] ?? '')];
    expect(where()).toEqual([false, true]);
    expect(p.ds.files['lv-1/wall.csv']).toMatch(/^w-1,/m);
    await p.dispatch({ type: 'SET_LEVEL', levelId: 'lv-2' }, { type: 'UNDO' });
    expect([p.state.currentLevel, ...where()]).toEqual(['lv-1', true, false]);
    await p.dispatch({ type: 'REDO' });
    expect(where()).toEqual([false, true]);
    // Its id is taken there: it goes under another one
    await p.dispatch({ type: 'UPDATE_ATTRS_MANY', ids: ['lv-1:w-9'], attrs: { top_level_id: 'lv-3' } });
    expect([ids(p.state, 'lv-1'), ...globalIds(p.state)]).toEqual([['d-1', 'w-1'], 'w-3', 'w-4', 'w-9']);
  });
});

describe('locked elements', () => {
  const pin = (id: string): EditorAction => ({ type: 'UPDATE_ATTRS_MANY', ids: [id], attrs: { pinned: 'true' } });

  it('are never deleted: alone, in a selection, nor with the wall they are in', async () => {
    const p = await ProjectShell.open(files());
    await p.dispatch({ type: 'SET_LEVEL', levelId: 'lv-1' }, pin('w-2'), pin('d-1'));
    const steps = p.state.history.undoStack.length;
    let s = await p.dispatch({ type: 'DELETE_ELEMENTS', ids: ['lv-1:w-2'] });
    expect([ids(s, 'lv-1'), s.history.undoStack.length, s.refusal?.values]).toEqual([ALL, steps, { count: 1 }]);
    await p.dispatch({ type: 'SELECT', ids: ALL.map(id => `lv-1:${id}`) });
    s = await p.dispatch({ type: 'DELETE_ELEMENTS', ids: [...p.state.selectedIds] });
    expect([ids(s, 'lv-1'), s.history.undoStack.length, s.refusal?.values]).toEqual([['d-1', 'w-1', 'w-2'], steps + 1, { count: 3 }]);
    expect([...s.selectedIds].sort()).toEqual(['lv-1:d-1', 'lv-1:w-1', 'lv-1:w-2']);
  });

  it('nor from another level', async () => {
    const p = await in3D();
    await p.dispatch(pin('lv-2:w-1'));
    const s = await p.dispatch({ type: 'DELETE_ELEMENTS', ids: ['lv-2:w-1', 'lv-2:w-2'] });
    expect([ids(s, 'lv-2'), s.refusal]).toEqual([['d-1', 'w-1', 'w-9'], { seq: 1, key: 'notice.lockedKept', values: { count: 1 } }]);
  });
});

describe('copies on top of identical elements', () => {
  it('are left out, and what refers to them uses the one there', () => {
    const wall = (id: string, x: number): LineElement => ({ id, tableName: 'wall', discipline: 'architecture', geometry: 'line', start: { x, y: 0 }, end: { x, y: 5 }, strokeWidth: 0.2, attrs: { id, number: id, thickness: '0.20' } });
    const door: LineElement = { ...wall('d-5', 0), tableName: 'door', start: { x: 0, y: 1 }, end: { x: 0, y: 2 }, hostId: 'w-5', attrs: { host_id: 'w-5', position: '1.5' } };
    const { elements, same } = withoutStacked([wall('w-5', 0), wall('w-6', 3), door], [{ ...wall('w-1', 0), attrs: { thickness: '0.2', number: 'other' } }, { ...wall('w-2', 3), attrs: { thickness: '0.3' } }]);
    expect([...same]).toEqual([['w-5', 'w-1']]);
    expect(elements.map(e => [e.id, e.hostId, e.attrs.host_id])).toEqual([['w-6', undefined, undefined], ['d-5', 'w-1', 'w-1']]);
  });
});
