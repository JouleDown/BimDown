// @vitest-environment happy-dom
/** An end that goes up or down takes its node and the runs on it along, in the files too; what can't is refused with the reason. */
import { describe, expect, it } from 'vitest';
import type { CanonicalElement, SpatialLineElement } from '../model/elements.ts';
import { levelElements } from '../state/levelEdits.ts';
import type { EditorAction, EditorState } from '../state/editorTypes.ts';
import { fc } from '../test/memoryDataSource.ts';
import { ProjectShell } from '../test/projectShell.ts';

const BASE = 3;
type Row = [id: string, a: number[], b: number[], from: string, to: string, more?: Record<string, string>];
const table = (rows: Record<string, string>[]) => {
  const keys = [...new Set(rows.flatMap(r => Object.keys(r)))];
  return `${keys.join(',')}\n${rows.map(r => keys.map(k => r[k] ?? '').join(',')).join('\n')}\n`;
};
const at = (id: string, p: number[]) => ({ type: 'Feature', properties: { id }, geometry: { type: 'Point', coordinates: p.slice(0, 2) } });
const runFiles = (lv: string, name: string, runs: Row[], base = BASE) => ({
  [`${lv}/${name}.csv`]: table(runs.map(([id, a, b, from, to, more]) => ({ id, size_x: '0.2', size_y: '0.2', system_type: 'SA', start_z: String(a[2]), end_z: String(b[2]), from, to, ...more }))),
  [`${lv}/${name}.geojson`]: fc(runs.map(([id, a, b]) => ({ type: 'Feature', properties: { id }, geometry: { type: 'LineString', coordinates: [a, b].map(([x, y, z]) => [x, y, z + base]) } }))),
});
const Z = 2.5;
/** A trunk of three runs, a branch and a riser on n-2, a loose run; `d-1` starts on a terminal. */
const files = (more: Record<string, string> = {}, node: Record<string, string> = {}): Record<string, string> => ({
  'project_metadata.json': JSON.stringify({ format_version: '3.0', units: 'm', spatial_z: 'absolute' }),
  'global/level.csv': `id,number,name,elevation\nlv-1,1,L1,0\nlv-2,2,L2,${BASE}\n`,
  'lv-1/wall.csv': 'id,number,thickness\nw-1,1,0.2\n',
  'lv-1/wall.geojson': fc([{ type: 'Feature', properties: { id: 'w-1' }, geometry: { type: 'LineString', coordinates: [[0, 9], [5, 9]] } }]),
  'lv-2/terminal.csv': 'id,number,base_offset,system_type\nt-1,T1,2.5,SA\n',
  'lv-2/terminal.geojson': fc([at('t-1', [0, 0])]),
  'lv-2/mep_node.csv': table([{ id: 'n-1', base_offset: String(Z), system_type: 'SA', ...node }, { id: 'n-2', base_offset: String(Z), system_type: 'SA' }, { id: 'n-3', base_offset: '1', system_type: 'SA' }, { id: 'n-4', base_offset: String(Z), system_type: 'SA' }]),
  'lv-2/mep_node.geojson': fc([at('n-1', [4, 0]), at('n-2', [8, 0]), at('n-3', [8, 0]), at('n-4', [12, 0])]),
  ...runFiles('lv-2', 'duct', [
    ['d-1', [0, 0, Z], [4, 0, Z], 't-1', 'n-1'], ['d-2', [4, 0, Z], [8, 0, Z], 'n-1', 'n-2'], ['d-3', [8, 0, Z], [12, 0, Z], 'n-2', 'n-4'],
    ['d-4', [8, 5, Z], [8, 0, Z], '', 'n-2'], ['d-5', [8, 0, 1], [8, 0, Z], 'n-3', 'n-2'], ['d-6', [8, 0, 1], [8, -4, 1], 'n-3', ''], ['d-7', [12, 0, Z], [12, 4, Z], 'n-4', ''], ['d-9', [0, 20, Z], [5, 20, Z], '', ''],
  ]),
  ...more,
});

const mm = (v: number) => Math.round(v * 1000) / 1000;
const read = (els: ReadonlyMap<string, CanonicalElement>) => Object.fromEntries([...els].filter(([id]) => /^[dnp]-/.test(id)).sort(([a], [b]) => (a < b ? -1 : 1)).map(([id, el]) => {
  if (el.geometry !== 'spatial_line') return [id, mm(Number(el.attrs.base_offset))];
  const r = el as SpatialLineElement;
  // (a file read has the heights in the geometry alone)
  expect([mm(Number(r.attrs.start_z || r.startZ)), mm(Number(r.attrs.end_z || r.endZ))], id).toEqual([mm(r.startZ), mm(r.endZ)]);
  return [id, [mm(r.startZ), mm(r.endZ)]];
}));
const heights = (s: EditorState) => read(levelElements(s, 'lv-2'));
/** What a reload finds in the files. */
const saved = async (p: ProjectShell) => heights((await ProjectShell.open({ ...p.ds.files })).state);
const open = async (f = files()) => { const p = await ProjectShell.open(f); await p.dispatch({ type: 'SET_LEVEL', levelId: 'lv-2' }); return p; };
const set = (id: string, attrs: Record<string, string>): EditorAction => ({ type: 'UPDATE_ATTRS', id, attrs });
const many = (ids: string[], attrs: Record<string, string>): EditorAction => ({ type: 'UPDATE_ATTRS_MANY', ids, attrs });
const said = (s: EditorState) => s.refusal && { key: s.refusal.key, ...s.refusal.values };
const told = (runs: number, held = 0, why: string[] = [], asked = 1) => ({ key: 'runEnds', asked, held, why, runs });
const was = async () => heights((await open()).state);

/** The edit's outcome in the model and in the files, then undo and redo of it. */
async function check(p: ProjectShell, action: EditorAction | EditorAction[], change: Record<string, unknown>, notice: ReturnType<typeof told> | undefined) {
  const before = heights(p.state), steps = p.state.history.undoStack.length;
  const s = await p.dispatch(...[action].flat());
  const after = { ...before, ...change };
  expect(heights(s)).toEqual(after);
  expect(said(s)).toEqual(notice);
  expect(await saved(p)).toEqual(after);
  const changed = Object.keys(change).length > 0;
  expect(s.history.undoStack.length).toBe(steps + Number(changed));
  if (!changed) return;
  expect(heights(await p.dispatch({ type: 'UNDO' }))).toEqual(before);
  expect(await saved(p)).toEqual(before);
  expect(heights(await p.dispatch({ type: 'REDO' }))).toEqual(after);
  expect(await saved(p)).toEqual(after);
}

describe('one run', () => {
  it('its start takes the node and the end on it along', async () => {
    await check(await open(), set('d-2', { start_z: '2.3' }), { 'd-2': [2.3, Z], 'n-1': 2.3, 'd-1': [Z, 2.3] }, told(1));
  });
  it('its end takes a branch along, and the riser there gets shorter', async () => {
    await check(await open(), set('d-2', { end_z: '2.3' }), { 'd-2': [Z, 2.3], 'n-2': 2.3, 'd-3': [2.3, Z], 'd-4': [Z, 2.3], 'd-5': [1, 2.3] }, told(3));
  });
  it('both ends, one after the other', async () => {
    const p = await open();
    await p.dispatch(set('d-3', { start_z: '2.6' }));
    await check(p, set('d-3', { end_z: '2.6' }), { 'd-3': [2.6, 2.6], 'n-4': 2.6, 'd-7': [2.6, Z] }, told(1));
  });
  it('an end on nothing moves by itself, whatever is on the other one', async () => {
    const p = await open();
    await check(p, set('d-9', { start_z: '1' }), { 'd-9': [1, Z] }, undefined);
    await check(p, set('d-7', { end_z: '1' }), { 'd-7': [Z, 1] }, undefined);
  });
  it('a value it already has, or none, changes nothing around it', async () => {
    const p = await open(), before = await was();
    for (const v of ['2.5', '']) expect(heights(await p.dispatch(set('d-2', { start_z: v }))), v).toMatchObject({ 'n-1': before['n-1'], 'd-1': before['d-1'] });
    expect(said(p.state)).toBeUndefined();
  });
  it('sizes leave the heights alone', async () => {
    await check(await open(), [], {}, undefined);
    const p = await open(), before = heights(p.state);
    expect(heights(await p.dispatch(set('d-2', { size_x: '0.4', size_y: '0.3', shape: 'round' })))).toEqual(before);
  });
  it('on another level than the open one', async () => {
    const p = await open();
    await p.dispatch({ type: 'SET_LEVEL', levelId: 'lv-1' }, { type: 'SET_VIEW_MODE', mode: '3d' });
    await check(p, set('lv-2:d-2', { start_z: '2.3' }), { 'd-2': [2.3, Z], 'n-1': 2.3, 'd-1': [Z, 2.3] }, told(1));
    const s = await p.dispatch(set('lv-2:d-1', { start_z: '2' }));
    expect(said(s)).toEqual(told(0, 1, ['device']));
  });
});

describe('several at once', () => {
  it('a node they share moves once, the same in any order', async () => {
    const change = { 'd-2': [Z, 2.3], 'd-3': [Z, 2.3], 'd-4': [Z, 2.3] };
    for (const ids of [['d-2', 'd-3', 'd-4'], ['d-4', 'd-3', 'd-2'], ['d-3', 'd-2', 'd-4']]) {
      await check(await open(), many(ids, { end_z: '2.3' }), { ...change, 'd-3': [2.3, 2.3], 'n-2': 2.3, 'n-4': 2.3, 'd-5': [1, 2.3], 'd-7': [2.3, Z] }, told(2, 0, [], 3));
    }
  });
  it('ends a little apart on one node: still the same in any order', async () => {
    const f = () => files(runFiles('lv-2', 'duct', [['d-1', [0, 0, 2.52], [4, 0, 2.52], '', 'n-1'], ['d-2', [8, 0, Z], [4, 0, Z], '', 'n-1'], ['d-3', [4, 5, 2.55], [4, 0, 2.55], '', 'n-1']]));
    const results: Record<string, unknown>[] = [];
    for (const ids of [['d-1', 'd-2'], ['d-2', 'd-1']]) results.push(heights(await (await open(f())).dispatch(many(ids, { end_z: '2.3' }))));
    expect(results[1]).toEqual(results[0]);
    expect(results[0]).toMatchObject({ 'n-1': 2.3, 'd-1': [2.52, 2.3], 'd-2': [Z, 2.3], 'd-3': [2.55, 2.35] });
  });
  it('those that can are changed, the others said', async () => {
    for (const ids of [['d-1', 'd-3', 'd-9'], ['d-9', 'd-3', 'd-1']]) {
      await check(await open(), many(ids, { start_z: '2.4' }), { 'd-3': [2.4, Z], 'n-2': 2.4, 'd-2': [Z, 2.4], 'd-4': [Z, 2.4], 'd-5': [1, 2.4], 'd-9': [2.4, Z] }, told(3, 1, ['device'], 3));
    }
  });
  it('on two levels: one step, one sentence', async () => {
    const p = await open(files(runFiles('lv-1', 'duct', [['d-1', [0, 0, Z], [4, 0, Z], '', 'n-1'], ['d-2', [4, 0, Z], [8, 0, Z], 'n-1', '']], 0)));
    p.ds.files['lv-1/mep_node.csv'] = 'id,base_offset\nn-1,2.5\n';
    const q = await open({ ...p.ds.files, 'lv-1/mep_node.geojson': fc([at('n-1', [4, 0])]) });
    const s = await q.dispatch(many(['lv-1:d-2', 'lv-2:d-2', 'lv-2:d-1'], { start_z: '2.3' }));
    expect(said(s)).toEqual(told(2, 1, ['device'], 3));
    expect(read(levelElements(s, 'lv-1'))).toEqual({ 'd-1': [Z, 2.3], 'd-2': [2.3, Z], 'n-1': 2.3 });
    expect(heights(s)).toMatchObject({ 'd-1': [Z, 2.3], 'd-2': [2.3, Z], 'n-1': 2.3 });
    expect(s.history.undoStack.length).toBe(1);
    expect(heights(await q.dispatch({ type: 'UNDO' }))).toEqual(await was());
  });
});

describe('from and to the wrong way round, as an import can have them', () => {
  const ducts = (...rows: Row[]) => files(runFiles('lv-2', 'duct', rows));
  const left = (from: string, to: string): Row => ['d-1', [0, 0, Z], [4, 0, Z], from, to], mid = (from: string, to: string): Row => ['d-2', [4, 0, Z], [8, 0, Z], from, to], right: Row = ['d-3', [8, 0, Z], [12, 0, Z], 'n-2', 'n-4'];
  it('the edited run: the node its end really is on goes', async () => {
    await check(await open(ducts(left('t-1', 'n-1'), mid('n-2', 'n-1'), right)), set('d-2', { start_z: '2.3' }), { 'd-2': [2.3, Z], 'n-1': 2.3, 'd-1': [Z, 2.3] }, told(1));
    await check(await open(ducts(left('t-1', 'n-1'), mid('n-2', 'n-1'), right)), set('d-2', { end_z: '2.3' }), { 'd-2': [Z, 2.3], 'n-2': 2.3, 'd-3': [2.3, Z] }, told(1));
  });
  it('a neighbour: its near end goes', async () => {
    await check(await open(ducts(mid('n-1', 'n-2'), ['d-3', [8, 0, Z], [12, 0, Z], 'n-4', 'n-2'])), set('d-2', { end_z: '2.3' }), { 'd-2': [Z, 2.3], 'n-2': 2.3, 'd-3': [2.3, Z] }, told(1));
  });
  it('one named end only', async () => {
    const f = () => ducts(left('n-1', ''), mid('n-1', 'n-2'));
    await check(await open(f()), set('d-1', { start_z: '2.3' }), { 'd-1': [2.3, Z] }, undefined);
    await check(await open(f()), set('d-1', { end_z: '2.3' }), { 'd-1': [Z, 2.3], 'n-1': 2.3, 'd-2': [2.3, Z] }, told(1));
  });
  it('on a device: the end that is there stays', async () => {
    const p = await open(ducts(left('n-1', 't-1'), mid('n-1', 'n-2')));
    await check(p, set('d-1', { start_z: '2.3' }), {}, told(0, 1, ['device']));
    await check(p, set('d-1', { end_z: '2.3' }), { 'd-1': [Z, 2.3], 'n-1': 2.3, 'd-2': [2.3, Z] }, told(1));
  });
  it('up to 2 m off its nodes a long run is still told; a height of its own on a node changes nothing', async () => {
    await check(await open(ducts(['d-2', [5.5, 0, Z], [9.5, 0, Z], 'n-2', 'n-1'])), set('d-2', { start_z: '2.3' }), { 'd-2': [2.3, Z], 'n-1': 2.3 }, undefined);
    await check(await open(files({}, { base_offset: '0.6' })), set('d-2', { start_z: '2.3' }), { 'd-2': [2.3, Z], 'n-1': 0.4, 'd-1': [Z, 2.3] }, told(1));
  });
  it('a short run that is as near the one as the other: not changed, nor is what would move it', async () => {
    const f = ducts(left('t-1', 'n-1'), ['d-2', [4.05, 1.5, Z], [4.15, 1.5, Z], 'n-1', 'n-9']);
    f['lv-2/mep_node.csv'] += 'n-9,2.5,SA\n';
    f['lv-2/mep_node.geojson'] = JSON.stringify({ type: 'FeatureCollection', features: [...JSON.parse(f['lv-2/mep_node.geojson']).features, at('n-9', [4.02, 0])] });
    await check(await open(f), set('d-2', { start_z: '2.3' }), {}, told(0, 1, ['unsure']));
    await check(await open(f), set('d-1', { end_z: '2.3' }), {}, told(0, 1, ['unsure']));
  });
});

describe('refused, with the reason', () => {
  const pipes = (code: string) => files({ ...runFiles('lv-2', 'pipe', [['p-1', [4, 0, Z], [4, 5, Z], 'n-1', '', { system_type: code }]]) });
  it.each<[string, Record<string, string>, EditorAction, string]>([
    ['on a device', files(), set('d-1', { start_z: '2.3' }), 'device'],
    ['the node is another level\'s too', files(runFiles('lv-1', 'pipe', [['p-9', [4, 0, 0], [4, 0, 5.5], '', 'n-1']], 0)), set('d-2', { start_z: '2.3' }), 'level'],
    ['its node is on another level', files(runFiles('lv-1', 'pipe', [['p-9', [4, 0, 0], [4, 0, 5.5], '', 'n-1']], 0)), set('lv-1:p-9', { end_z: '5' }), 'level'],
    ['the node is pinned', files({}, { pinned: 'true' }), set('d-2', { start_z: '2.3' }), 'locked'],
    ['a run on it is pinned', files(runFiles('lv-2', 'pipe', [['p-1', [4, 0, Z], [4, 5, Z], 'n-1', '', { pinned: 'true' }]])), set('d-2', { start_z: '2.3' }), 'locked'],
    ['a drain', pipes('SAN'), set('p-1', { start_z: '2.3' }), 'drain'],
    ['a drain on it', pipes('SAN'), set('d-2', { start_z: '2.3' }), 'drain'],
    ['the riser would be gone', files(), set('d-2', { end_z: '1' }), 'riser'],
    ['the riser would turn over', files(), set('d-2', { end_z: '0.5' }), 'riser'],
  ])('%s', async (_, f, action, why) => {
    const p = await open(f), stored = JSON.stringify(p.ds.files);
    await check(p, action, {}, told(0, 1, [why]));
    expect(JSON.stringify(p.ds.files)).toBe(stored);
  });
});

describe('dragged up or down in 3D', () => {
  const drag = (id: string, z: number): EditorAction => ({ type: 'RESIZE_ELEMENT', id, preview: true, wallJoins: [], changes: { startZ: z, attrs: { start_z: String(z) } } as Partial<SpatialLineElement> });
  const drop: EditorAction = { type: 'COMMIT_PREVIEW', description: 'Resize element' };
  it('takes them along as it goes; one step', async () => {
    const p = await open();
    expect(heights(await p.dispatch(drag('d-2', 2.45)))).toMatchObject({ 'd-1': [Z, 2.45], 'n-1': 2.45 });
    await check(await open(), [drag('d-2', 2.45), drag('d-2', 2.3), drop], { 'd-2': [2.3, Z], 'n-1': 2.3, 'd-1': [Z, 2.3] }, told(1));
  });
  it('Esc puts all of it back', async () => {
    await check(await open(), [drag('d-2', 2.3), { type: 'CANCEL_PREVIEW' }], {}, undefined);
  });
  it('stays where it is on a device', async () => {
    await check(await open(), [drag('d-1', 2.45), drag('d-1', 2.3), drop], {}, told(0, 1, ['device']));
  });
  it('a loose run moves by itself', async () => {
    await check(await open(), [drag('d-9', 2.3), drop], { 'd-9': [2.3, Z] }, undefined);
  });
});
