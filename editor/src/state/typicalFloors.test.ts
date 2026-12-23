// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import '../elements/registerAll.ts';
import { nameSeries, nextLevelName, storeyHeight, typicalFloors } from './typicalFloors.ts';
import { belowEmptyLevel, copyFromBelow } from './fromBelow.ts';
import { levelElements } from './levelEdits.ts';
import { createHarness } from '../test/authorHarness.ts';
import { fc } from '../test/memoryDataSource.ts';
import { modelOf, modelOnDisk, ProjectShell } from '../test/projectShell.ts';
import type { EditorState } from './editorTypes.ts';
import type { Level } from '../types.ts';

const L = (id: string, name: string, elevation: number, number = id.slice(3)): Level => ({ id, name, number, elevation });
const office = [L('lv-1', 'Ground Floor', 0), L('lv-2', 'Level 2', 4), L('lv-R', 'Roof', 8)];
const st = (levels: Level[]) => ({ project: { levels }, history: { undoStack: [], redoStack: [] } }) as unknown as EditorState;
const copyName = (l: Level) => `${l.name} copy`;
const show = (ls: Level[]) => ls.map(l => `${l.name} ${l.elevation} #${l.number}`);

const line = (id: string, a: number[], b: number[]) => ({ type: 'Feature', properties: { id }, geometry: { type: 'LineString', coordinates: [a, b] } });
const files = (): Record<string, string> => ({
  'project_metadata.json': JSON.stringify({ format_version: '3.0', units: 'm', spatial_z: 'absolute' }),
  'global/level.csv': 'id,number,name,elevation\nlv-1,1,Level 1,0\nlv-2,R,Roof,3\n',
  'lv-1/wall.csv': 'id,number,thickness,top_level_id\nw-1,1,0.2,lv-2\n',
  'lv-1/wall.geojson': fc([line('w-1', [0, 0], [10, 0])]),
  'lv-1/door.csv': 'id,number,host_id,position,width,height\nd-1,D101,w-1,3,0.9,2.1\n',
  'lv-2/beam.csv': 'id,number,size_x,size_y\nb-1,B1,0.2,0.4\n',
  'lv-2/beam.geojson': fc([line('b-1', [0, 0, 3], [10, 0, 3])]),
});

describe('typical floors', () => {
  it('each copy stands on the last, the roof moves up, the names count on', () => {
    const p = typicalFloors(st(office), 'lv-2', 3, 4, copyName)!;
    expect(show(p.copies)).toEqual(['Level 3 8 #3', 'Level 4 12 #4', 'Level 5 16 #5']);
    expect(show(p.others)).toEqual(['Ground Floor 0 #1', 'Level 2 4 #2', 'Roof 20 #R']);
    expect(new Set([...p.copies, ...p.others].map(l => l.id)).size).toBe(6);
    expect(p.renamed).toEqual([]);
  });

  it('default names above count on; names the user gave stay', () => {
    const levels = [...office.slice(0, 2), L('lv-3', 'Level 3', 8), L('lv-4', 'Studio', 11), L('lv-5', 'Level 5', 14)];
    const p = typicalFloors(st(levels), 'lv-2', 2, 4, copyName)!;
    expect(show(p.copies)).toEqual(['Level 3 8 #3', 'Level 4 12 #4']);
    expect(show(p.others.slice(2))).toEqual(['Level 5 16 #5', 'Studio 19 #6', 'Level 7 22 #7']);
    expect(p.renamed.map(r => `${r.from.name}>${r.to.name}`)).toEqual(['Level 3>Level 5', 'Level 5>Level 7']);
  });

  it('other names: a copy of the name, or what was typed counting on', () => {
    const levels = [L('lv-1', 'Lab', 0), L('lv-2', 'T4', 3)];
    expect(typicalFloors(st(levels), 'lv-1', 2, 3, copyName)!.copies.map(l => l.name)).toEqual(['Lab copy', 'Lab copy 2']);
    expect(typicalFloors(st(levels), 'lv-1', 3, 3, copyName, 'T2')!.copies.map(l => l.name)).toEqual(['T2', 'T3', 'T5']);
    expect(nameSeries('02 - Floor copy', 2, new Set(), true)).toEqual(['02 - Floor copy', '02 - Floor copy 2']);
    expect(nameSeries('F08', 3, new Set())).toEqual(['F08', 'F09', 'F10']);
  });

  it('the top level is copied on top of itself; the next name follows the highest', () => {
    expect(storeyHeight(office, 'lv-1')).toBe(4);
    expect(storeyHeight(office, 'lv-R')).toBe(4);
    expect(storeyHeight([office[0]], 'lv-1')).toBeNull();
    expect(show(typicalFloors(st([office[0]]), 'lv-1', 2, 3, copyName)!.copies)).toEqual(['Level 2 3 #2', 'Level 3 6 #3']);
    expect(nextLevelName(office)).toBe('Level 3');
    expect(nextLevelName([])).toBe('Level 1');
  });

  it('one step: what ended at the roof ends at the first copy, as high as it was; undo takes all of it back', () => {
    const h = createHarness([L('lv-1', 'Level 1', 0), L('lv-2', 'Roof', 3)]);
    h.pick('wall', { top_level_id: 'lv-2' });
    for (const [x, y] of [[0, 0], [6, 0], [6, 4]]) h.click(x, y);
    h.done();
    h.pick('door'); h.click(2, 0); h.done();
    const tops = (id: string) => [...levelElements(h.state, id).values()].filter(e => e.tableName === 'wall').map(e => e.attrs.top_level_id);
    expect(tops('lv-1')).toEqual(['lv-2', 'lv-2']);
    const p = typicalFloors(h.state, 'lv-1', 8, 3, copyName)!;
    h.dispatch({ type: 'DUPLICATE_LEVEL', levelId: 'lv-1', copies: p.copies, others: p.others });
    const levels = h.state.project!.levels;
    expect(levels.map(l => l.elevation)).toEqual([0, 3, 6, 9, 12, 15, 18, 21, 24, 27]);
    expect(levels.at(-1)!.name).toBe('Roof');
    levels.slice(0, -1).forEach((l, i) => expect(tops(l.id)).toEqual([levels[i + 1].id, levels[i + 1].id]));
    const doors = levels.slice(0, -1).flatMap(l => [...levelElements(h.state, l.id).values()].filter(e => e.tableName === 'door').map(e => e.attrs.number));
    expect(doors).toEqual(['D101', 'D201', 'D301', 'D401', 'D501', 'D601', 'D701', 'D801', 'D901']);
    h.dispatch({ type: 'UNDO' });
    expect(show(h.state.project!.levels)).toEqual(['Level 1 0 #1', 'Roof 3 #2']);
    expect(tops('lv-1')).toEqual(['lv-2', 'lv-2']);
    h.dispatch({ type: 'REDO' });
    expect(h.state.project!.levels).toHaveLength(10);
  });

  const numbered = async (doors: Record<string, string[]>, copy: string, count: number) => {
    const h = await ProjectShell.open({
      'project_metadata.json': files()['project_metadata.json'],
      'global/level.csv': `id,number,name,elevation\n${Object.keys(doors).map((id, i) => `${id},${i + 1},Level ${i + 1},${i * 3}`).join('\n')}\n`,
      ...Object.fromEntries(Object.entries(doors).flatMap(([lv, ns]) => [
        [`${lv}/wall.csv`, 'id,number,thickness\nw-1,1,0.2\n'], [`${lv}/wall.geojson`, fc([line('w-1', [0, 0], [40, 0])])],
        [`${lv}/door.csv`, `id,number,host_id,position,width,height\n${ns.map((n, i) => `d-${i + 1},${n},w-1,${2 + i * 2},0.9,2.1`).join('\n')}\n`]])),
    });
    const add = async (from: string, n: number) => {
      const p = typicalFloors(h.state, from, n, 3, copyName)!;
      await h.dispatch({ type: 'DUPLICATE_LEVEL', levelId: from, copies: p.copies, others: p.others });
    };
    await add(copy, count);
    const read = () => Object.fromEntries([...h.state.project!.levels].sort((a, b) => a.elevation - b.elevation)
      .map(l => [l.name, [...levelElements(h.state, l.id).values()].filter(e => e.tableName === 'door').map(e => e.attrs.number)]));
    return { h, add, read };
  };

  it('in the middle: doors of the new levels fit them and keep their order, the ones there keep their numbers, and it is said', async () => {
    const { h, read } = await numbered({ 'lv-1': ['D101'], 'lv-2': ['D203', 'D201', 'D202'], 'lv-3': ['D301', 'D303'], 'lv-4': [] }, 'lv-2', 2);
    expect(read()).toEqual({
      'Level 1': ['D101'], 'Level 2': ['D203', 'D201', 'D202'], 'Level 3': ['D305', 'D302', 'D304'], 'Level 4': ['D403', 'D401', 'D402'],
      'Level 5': ['D301', 'D303'], 'Level 6': [],
    });
    expect(h.state.refusal).toMatchObject({ key: 'notice.numbersKept', values: { number: 'D301', levels: [{ name: 'Level 5' }] } });
  });

  it('a level that moved up is copied into the numbers of the new level, not on from its old ones', async () => {
    const { add, read, h } = await numbered({ 'lv-1': ['D101'], 'lv-2': ['D201'], 'lv-3': ['D301', 'D302'] }, 'lv-2', 2);
    const top = h.state.project!.levels.find(l => l.name === 'Level 5')!;
    await add(top.id, 1);
    expect(read()).toMatchObject({ 'Level 3': ['D303'], 'Level 5': ['D301', 'D302'], 'Level 6': ['D601', 'D602'] });
  });

  it('nothing in the way: the plain numbers and nothing said', async () => {
    const { h, read } = await numbered({ 'lv-1': ['D101', 'D102'], 'lv-2': [] }, 'lv-1', 1);
    expect(read()).toMatchObject({ 'Level 2': ['D201', 'D202'] });
    expect(h.state.refusal).toBeUndefined();
  });

  it('saved as it stands: eight copies, a beam under the roof that moved up, and all of it undone', async () => {
    const p = await ProjectShell.open(files());
    const was = await modelOnDisk(p.ds.files);
    const plan = typicalFloors(p.state, 'lv-1', 8, 3, copyName)!;
    await p.dispatch({ type: 'DUPLICATE_LEVEL', levelId: 'lv-1', copies: plan.copies, others: plan.others });
    expect(await modelOnDisk(p.ds.files)).toEqual(modelOf(p.state));
    expect(p.ds.files['lv-2/beam.geojson']).toMatch(/27/);
    await p.dispatch({ type: 'UNDO' });
    expect(await modelOnDisk(p.ds.files)).toEqual(was);
  });

  it('an empty level offers the walls and doors of the one below, once', async () => {
    const p = await ProjectShell.open(files());
    expect(belowEmptyLevel(p.state)).toBeNull();
    await p.dispatch({ type: 'ADD_LEVEL', level: L('lv-3', 'Level 2', 1) }, { type: 'SET_LEVEL', levelId: 'lv-3' });
    const below = belowEmptyLevel(p.state)!;
    expect(below.level.id).toBe('lv-1');
    await p.dispatch({ type: 'APPLY_LEVEL_EDITS', description: 'x', patches: copyFromBelow(p.state, below) });
    expect([...levelElements(p.state, 'lv-3').values()].map(e => e.tableName).sort()).toEqual(['door', 'wall']);
    expect(belowEmptyLevel(p.state)).toBeNull();
  });
});
