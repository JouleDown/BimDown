// @vitest-environment happy-dom
/**
 * Undo and redo with someone else in the project: a step puts back only what
 * still is as it left it. What another person or the AI changed since stays, in
 * the model and in the files, and a notice says so.
 */
import { describe, expect, it } from 'vitest';
import { fc } from '../test/memoryDataSource.ts';
import { modelOf, modelOnDisk, ProjectShell } from '../test/projectShell.ts';
import { createHarness, saveHarness } from '../test/authorHarness.ts';
import type { CanonicalElement, LineElement } from '../model/elements.ts';
import { loadGrids, loadLayer, loadProject } from '../utils/loader.ts';
import type { EditorAction } from './editorTypes.ts';
import { levelElements } from './levelEdits.ts';

const UNDO: EditorAction = { type: 'UNDO' }, REDO: EditorAction = { type: 'REDO' };
const feature = (id: string, type: string, coordinates: unknown) => ({ type: 'Feature', properties: { id }, geometry: { type, coordinates } });
const files = (): Record<string, string> => ({
  'project_metadata.json': JSON.stringify({ format_version: '3.0', units: 'm', spatial_z: 'absolute', project_name: 'P' }),
  'global/level.csv': 'id,number,name,elevation\nlv-1,1,Level 1,0\nlv-2,2,Level 2,3\nlv-3,3,Level 3,6\n',
  'global/wall_type.csv': 'id,name,description,material,thickness\nwt-1,Brick,,brick,0.2\nwt-2,Block,,block,0.3\n',
  ...Object.fromEntries(['lv-1', 'lv-2', 'lv-3'].flatMap(lv => [
    [`${lv}/wall.csv`, 'id,number,type_id,thickness,material\nw-1,1,,0.1,brick\nw-2,2,,0.1,brick\nw-3,3,wt-1,,\n'],
    [`${lv}/wall.geojson`, fc([feature('w-1', 'LineString', [[0, 0], [10, 0]]), feature('w-2', 'LineString', [[0, 20], [10, 20]]), feature('w-3', 'LineString', [[0, 30], [10, 30]])])],
    [`${lv}/door.csv`, 'id,number,host_id,position,width,height\nd-1,D1,w-1,3,0.9,2.1\n'],
  ])),
});

/** Someone else does `actions` on `levelId`, on what the files hold; what they save comes in as the app reads it. */
async function others(p: ProjectShell, levelId: string, actions: EditorAction[], whole = false) {
  const f = p.ds.files, was = { ...f };
  const shell = await ProjectShell.open({ ...f });
  await shell.dispatch({ type: 'SET_LEVEL', levelId }, ...actions);
  for (const k of new Set([...Object.keys(f), ...Object.keys(shell.ds.files)])) if (shell.ds.files[k] === undefined) delete f[k]; else f[k] = shell.ds.files[k]!;
  if (whole) { await p.dispatch({ type: 'SET_PROJECT', model: 'm', project: await loadProject(p.ds), grids: await loadGrids(p.ds) }); return; }
  const tables = new Set(Object.keys({ ...was, ...f }).filter(k => was[k] !== f[k] && k.startsWith('lv-')).map(k => k.replace(/\.\w+$/, '')));
  for (const t of tables) {
    const [lv, tableName] = t.split('/') as [string, string];
    const elevation = p.state.project!.levels.find(l => l.id === lv)?.elevation;
    await p.dispatch({ type: 'EXTERNAL_LAYER_UPDATE', levelId: lv, tableName, layer: await loadLayer(p.ds, lv, tableName, elevation, p.state.project!.types) });
  }
}
const at = (p: ProjectShell, id: string, lv = 'lv-1') => levelElements(p.state, lv).get(id) as LineElement | undefined;
const val = (p: ProjectShell, id: string, k: string, lv = 'lv-1') => at(p, id, lv)?.attrs[k];
const set = (id: string, attrs: Record<string, string>): EditorAction => ({ type: 'UPDATE_ATTRS', id, attrs });
const move = (id: string, dy: number): EditorAction => ({ type: 'MOVE_ELEMENTS', ids: [id], dx: 0, dy, wallJoins: [] });
const kept = (p: ProjectShell) => (p.state.refusal?.key === 'notice.othersKept' ? p.state.refusal.values?.count : null);
/** The files hold what is shown, and nobody's change was written over there either. */
const saved = async (p: ProjectShell) => expect(await modelOnDisk(p.ds.files)).toEqual(modelOf(p.state));

describe.each([['the changed table', false], ['the whole project', true]] as const)('someone else changed it since (%s read again)', (_, whole) => {
  // Where the user is when they undo: on the level, or on another one
  describe.each([['on the open level', 'lv-1'], ['from another level', 'lv-2']])('%s', (_where, seenFrom) => {
    const go: EditorAction = { type: 'SET_LEVEL', levelId: seenFrom };

    it('the same field: theirs stays, on undo and on redo', async () => {
      const p = await ProjectShell.open(files());
      await p.dispatch(set('w-1', { thickness: '0.2' }), go);
      await others(p, 'lv-1', [set('w-1', { thickness: '0.5' })], whole);
      await p.dispatch(UNDO);
      expect([val(p, 'w-1', 'thickness'), at(p, 'w-1')!.strokeWidth, kept(p)]).toEqual(['0.5', 0.5, 1]);
      await saved(p);
      await p.dispatch(REDO);
      expect([val(p, 'w-1', 'thickness'), kept(p)]).toEqual(['0.5', 1]);
      await saved(p);
    });

    it('changed after the undo: the redo leaves it', async () => {
      const p = await ProjectShell.open(files());
      await p.dispatch(set('w-1', { thickness: '0.2' }), UNDO, go);
      await others(p, 'lv-1', [set('w-1', { thickness: '0.5' })], whole);
      await p.dispatch(REDO);
      expect([val(p, 'w-1', 'thickness'), kept(p)]).toEqual(['0.5', 1]);
      await saved(p);
    });

    it('another field of the same element: the step\'s own goes back, no notice', async () => {
      const p = await ProjectShell.open(files());
      await p.dispatch(set('w-1', { thickness: '0.2' }), go);
      await others(p, 'lv-1', [set('w-1', { material: 'glass' }), move('w-1', 2)], whole);
      await p.dispatch(UNDO);
      expect([val(p, 'w-1', 'thickness'), at(p, 'w-1')!.strokeWidth, val(p, 'w-1', 'material'), at(p, 'w-1')!.start.y, kept(p)]).toEqual(['0.1', 0.1, 'glass', 2, null]);
      await p.dispatch(REDO);
      expect([val(p, 'w-1', 'thickness'), val(p, 'w-1', 'material'), kept(p)]).toEqual(['0.2', 'glass', null]);
      await saved(p);
    });

    it('two fields in one step, one of them theirs now: the other goes back', async () => {
      const p = await ProjectShell.open(files());
      await p.dispatch(set('w-1', { thickness: '0.2', material: 'wood' }), go);
      await others(p, 'lv-1', [set('w-1', { material: 'glass' })], whole);
      await p.dispatch(UNDO);
      expect([val(p, 'w-1', 'thickness'), val(p, 'w-1', 'material'), kept(p)]).toEqual(['0.1', 'glass', 1]);
      await saved(p);
    });

    it('a place is one thing: a wall of which they moved one end is not put back by the other', async () => {
      const p = await ProjectShell.open(files());
      await p.dispatch(move('w-2', 3), go);
      await others(p, 'lv-1', [{ type: 'RESIZE_ELEMENT', id: 'w-2', changes: { end: { x: 14, y: 23 } }, wallJoins: [] }], whole);
      await p.dispatch(UNDO);
      const { start, end } = at(p, 'w-2')!;
      expect([start, end, kept(p)]).toEqual([{ x: 0, y: 23 }, { x: 14, y: 23 }, 1]);
      await saved(p);
    });

    it('edited, and deleted by them: not brought back', async () => {
      const p = await ProjectShell.open(files());
      await p.dispatch(set('w-2', { thickness: '0.2' }), go);
      await others(p, 'lv-1', [{ type: 'DELETE_ELEMENTS', ids: ['w-2'] }], whole);
      await p.dispatch(UNDO);
      expect([at(p, 'w-2'), kept(p)]).toEqual([undefined, 1]);
      await saved(p);
    });

    it('deleted: comes back whole; deleted again by redo only as long as nobody has changed it', async () => {
      const p = await ProjectShell.open(files());
      await p.dispatch({ type: 'DELETE_ELEMENTS', ids: ['w-2'] }, go);
      await others(p, 'lv-1', [set('w-1', { material: 'glass' })], whole);
      await p.dispatch(UNDO);
      expect([val(p, 'w-2', 'material'), at(p, 'w-2')!.start, kept(p)]).toEqual(['brick', { x: 0, y: 20 }, null]);
      await others(p, 'lv-1', [set('w-2', { material: 'glass' })], whole);
      await p.dispatch(REDO);
      expect([val(p, 'w-2', 'material'), kept(p)]).toEqual(['glass', 1]);
      await saved(p);
    });

    it('added, and changed by them: stays', async () => {
      const p = await ProjectShell.open(files());
      await p.dispatch({ type: 'DUPLICATE_ELEMENTS', ids: ['w-2'], offset: { dx: 0, dy: 30 } });
      const id = [...levelElements(p.state, 'lv-1').values()].find(e => (e as LineElement).start.y === 50)!.id;
      await p.dispatch(go);
      await others(p, 'lv-1', [set(id, { material: 'glass' })], whole);
      await p.dispatch(UNDO);
      expect([val(p, id, 'material'), kept(p)]).toEqual(['glass', 1]);
      await saved(p);
    });

    it('several elements in one step: only the changed one stays', async () => {
      const p = await ProjectShell.open(files());
      await p.dispatch({ type: 'UPDATE_ATTRS_MANY', ids: ['w-1', 'w-2'], attrs: { thickness: '0.2' } }, go);
      await others(p, 'lv-1', [set('w-2', { thickness: '0.5' })], whole);
      await p.dispatch(UNDO);
      expect([val(p, 'w-1', 'thickness'), val(p, 'w-2', 'thickness'), kept(p)]).toEqual(['0.1', '0.5', 1]);
      await saved(p);
    });

    it('a door they moved along its wall stays there', async () => {
      const p = await ProjectShell.open(files());
      const slide = (position: string): EditorAction => set('d-1', { position });
      await p.dispatch(slide('5'), go);
      await others(p, 'lv-1', [slide('7')], whole);
      await p.dispatch(UNDO);
      expect([Number(val(p, 'd-1', 'position')), kept(p)]).toEqual([7, 1]);
      await saved(p);
    });
  });

  it('one step on several levels: each level by itself', async () => {
    const p = await ProjectShell.open(files());
    const lvs = ['lv-1', 'lv-2', 'lv-3'];
    const thick = (el: CanonicalElement) => ({ ...el, strokeWidth: 0.2, attrs: { ...el.attrs, thickness: '0.2' } }) as CanonicalElement;
    await p.dispatch({ type: 'APPLY_LEVEL_EDITS', description: 'x', patches: new Map(lvs.map(lv => [lv, new Map([['w-1', thick(at(p, 'w-1', lv)!)], ['w-2', null]])])) });
    await others(p, 'lv-2', [set('w-1', { thickness: '0.5' })], whole);
    await p.dispatch(UNDO);
    expect([lvs.map(lv => val(p, 'w-1', 'thickness', lv)), lvs.map(lv => !!at(p, 'w-2', lv)), kept(p)]).toEqual([['0.1', '0.5', '0.1'], [true, true, true], 1]);
    await saved(p);
    await others(p, 'lv-3', [set('w-2', { material: 'glass' })], whole);
    await p.dispatch(REDO);
    expect([lvs.map(lv => val(p, 'w-1', 'thickness', lv)), lvs.map(lv => !!at(p, 'w-2', lv)), kept(p)]).toEqual([['0.2', '0.5', '0.2'], [false, false, true], 2]);
    await saved(p);
  });

  it('several steps back: each leaves what is theirs now', async () => {
    const p = await ProjectShell.open(files());
    await p.dispatch(set('w-1', { thickness: '0.2' }), set('w-1', { thickness: '0.3' }), set('w-2', { thickness: '0.3' }));
    await others(p, 'lv-1', [set('w-1', { thickness: '0.5' })], whole);
    await p.dispatch(UNDO, UNDO, UNDO);
    expect([val(p, 'w-1', 'thickness'), val(p, 'w-2', 'thickness')]).toEqual(['0.5', '0.1']);
    await p.dispatch(REDO, REDO, REDO);
    expect([val(p, 'w-1', 'thickness'), val(p, 'w-2', 'thickness')]).toEqual(['0.5', '0.3']);
    await saved(p);
  });

  it('a value that only follows the type others changed is no change of theirs to the element', async () => {
    const p = await ProjectShell.open(files());
    await p.dispatch({ type: 'SET_ELEMENT_TYPE', ids: ['w-1'], typeId: 'wt-1' });
    const f = p.ds.files;
    f['global/wall_type.csv'] = f['global/wall_type.csv']!.replace('brick,0.2', 'brick,0.4');
    await p.dispatch({ type: 'SET_PROJECT', model: 'm', project: await loadProject(p.ds), grids: await loadGrids(p.ds) });
    expect(val(p, 'w-1', 'thickness')).toBe('0.4');
    await p.dispatch(UNDO);
    expect([val(p, 'w-1', 'type_id') || '', val(p, 'w-1', 'thickness'), at(p, 'w-1')!.strokeWidth, kept(p)]).toEqual(['', '0.1', 0.1, null]);
    await saved(p);
  });
});

it('what the project keeps beside its elements: a section, a level, the project\'s name', async () => {
  const p = await ProjectShell.open(files());
  const section = (name: string, y = 0) => [{ id: 'vw-1', name, start: { x: 0, y }, end: { x: 9, y } }];
  await p.dispatch({ type: 'UPDATE_SECTIONS', persist: true, sections: section('A') });
  await p.dispatch({ type: 'UPDATE_SECTIONS', persist: true, sections: section('B', 4) });
  await p.dispatch({ type: 'RENAME_LEVEL', levelId: 'lv-2', name: 'Mine' } as EditorAction);
  await p.dispatch({ type: 'UPDATE_METADATA', persist: true, fields: { project_name: 'Mine' } });
  await others(p, 'lv-1', [
    { type: 'UPDATE_SECTIONS', persist: true, sections: section('Theirs', 4) },
    { type: 'RENAME_LEVEL', levelId: 'lv-2', name: 'Theirs' } as EditorAction,
    { type: 'UPDATE_METADATA', persist: true, fields: { project_name: 'Theirs' } },
  ], true);
  const now = () => [p.state.project!.metadata.project_name, p.state.project!.levels[1]!.name, p.state.project!.sections![0]?.name];
  for (let i = 0; i < 3; i++) { await p.dispatch(UNDO); expect([now(), kept(p)]).toEqual([['Theirs', 'Theirs', 'Theirs'], 1]); }
  expect(p.state.project!.sections![0]!.start.y).toBe(0);
  await p.dispatch(UNDO);
  expect([p.state.project!.sections!.length, kept(p)]).toEqual([1, 1]);
  await saved(p);
});

/** What the editor itself writes and reads back differs in form (rounded, left out, filled in): that is nobody's change. */
it.each<[string, [number, number][]]>([
  ['wall', [[0, 0], [8.12345, 0]]], ['curtain_wall', [[0, 0], [8, 0]]], ['structure_wall', [[0, 0], [8, 0]]], ['column', [[1.23456, 1]]], ['structure_column', [[1, 1]]],
  ['beam', [[0, 0], [5, 0]]], ['brace', [[0, 0], [5, 0]]], ['equipment', [[3, 3]]], ['terminal', [[3, 3]]], ['furniture', [[3, 3]]],
  ['duct', [[0, 0], [5, 0], [5, 5]]], ['pipe', [[0, 0], [5, 0], [5, 5]]], ['conduit', [[0, 0], [5, 0]]], ['cable_tray', [[0, 0], [5, 0]]], ['stair', [[0, 0], [5, 0]]],
  ['slab', [[0, 0], [5, 0], [5, 5], [0, 5], [0, 0]]], ['roof', [[0, 0], [5, 0], [5, 5], [0, 5], [0, 0]]], ['ramp', [[0, 0], [5, 0]]], ['railing', [[0, 0], [5, 0]]],
])('nobody changed the %s: read again from the files, it is undone and redone in full', async (table, clicks) => {
  const h = createHarness();
  h.pick(table);
  for (const [x, y] of clicks) h.click(x, y);
  h.done();
  const drawn = [...h.state.document!.elements.values()];
  expect(drawn).not.toEqual([]);
  const p = await ProjectShell.open(await saveHarness(createHarness()));
  await p.dispatch({ type: 'APPLY_PATCH', description: 'draw', patches: new Map(drawn.map(e => [e.id, e])) });
  await p.dispatch({ type: 'MOVE_ELEMENTS', ids: drawn.map(e => e.id), dx: 0.30004, dy: 1 });
  const reload = async () => p.dispatch({ type: 'SET_PROJECT', model: 'm', project: await loadProject(p.ds), grids: await loadGrids(p.ds) });
  const moved = modelOf(p.state);
  await reload();
  await p.dispatch(UNDO);
  expect(kept(p)).toBeNull();
  await reload();
  await p.dispatch(UNDO);
  expect([levelElements(p.state, 'lv-1').size, kept(p)]).toEqual([0, null]);
  await reload();
  await p.dispatch(REDO); await reload(); await p.dispatch(REDO);
  expect(kept(p)).toBeNull();
  expect(Object.keys((modelOf(p.state).elements as Record<string, object>)['lv-1']!)).toEqual(Object.keys((moved.elements as Record<string, object>)['lv-1']!));
  await reload();
  await p.dispatch(UNDO); await p.dispatch(UNDO);
  expect([levelElements(p.state, 'lv-1').size, kept(p)]).toEqual([0, null]);
});

describe('a room of four walls with its floor, a door and its tag', () => {
  const room = () => {
    const f = files();
    f['lv-1/wall.csv'] = 'id,number,type_id,thickness,material\nw-1,1,,0.1,brick\nw-2,2,,0.1,brick\nw-3,3,,0.1,brick\nw-4,4,,0.1,brick\nw-9,9,wt-1,,\n';
    f['lv-1/wall.geojson'] = fc([['w-1', [[0, 0], [10, 0]]], ['w-2', [[10, 0], [10, 6]]], ['w-3', [[10, 6], [0, 6]]], ['w-4', [[0, 6], [0, 0]]], ['w-9', [[0, 30], [10, 30]]]].map(([id, c]) => feature(id as string, 'LineString', c)));
    f['lv-1/slab.csv'] = 'id,number,function,thickness,boundary_walls,boundary_face\nsl-1,S1,floor,0.2,w-1;w-2;w-3;w-4,centerline\n';
    f['lv-1/slab.geojson'] = fc([feature('sl-1', 'Polygon', [[[0, 0], [10, 0], [10, 6], [0, 6], [0, 0]]])]);
    f['lv-1/tag.csv'] = 'id,host_id,x,y\ntg-1,d-1,3,1\n';
    return f;
  };
  const drag = (id: string, dx: number, dy: number): EditorAction => ({ type: 'MOVE_ELEMENTS', ids: [id], dx, dy });
  const thicker = (p: ProjectShell, thickness: string): EditorAction => ({ type: 'UPDATE_TYPES', types: { types: p.state.project!.types!.types.map(t => (t.id === 'wt-1' ? { ...t, values: { ...t.values, thickness } } : t)), saved: true } });

  it.each<[string, EditorAction, EditorAction]>([
    ['a door slid, its wall moved', set('d-1', { position: '5' }), drag('w-1', 0, -1)],
    ['a door widened, the door slid', set('d-1', { width: '1.2' }), set('d-1', { position: '6' })],
    ['a wall moved, its door slid', drag('w-1', 0, -1), set('d-1', { position: '6' })],
  ])('%s: undone in full, so no notice', async (_, mine, theirs) => {
    const p = await ProjectShell.open(room());
    const y = () => [at(p, 'w-1')!.start.y, at(p, 'w-4')!.end.y, val(p, 'd-1', 'width')];
    const before = y();
    await p.dispatch({ type: 'SET_LEVEL', levelId: 'lv-1' }, mine);
    await others(p, 'lv-1', [theirs], true);
    await p.dispatch(UNDO);
    expect(kept(p)).toBeNull();
    if (_ !== 'a door slid, its wall moved') expect(y()).toEqual(before);
    else expect(val(p, 'd-1', 'position')).toBe('3');
    await p.dispatch(REDO);
    expect(kept(p)).toBeNull();
    await saved(p);
  });

  it('a wall they moved on or changed the length of stays, one notice, and the corners stay closed', async () => {
    for (const theirs of [drag('w-1', 0, -1), drag('w-2', 2, 0)]) {
      const p = await ProjectShell.open(room());
      await p.dispatch({ type: 'SET_LEVEL', levelId: 'lv-1' }, drag('w-1', 0, -1));
      await others(p, 'lv-1', [theirs], true);
      for (const step of [UNDO, REDO, UNDO]) {
        await p.dispatch(step);
        const [a, b, d] = ['w-1', 'w-2', 'w-4'].map(id => at(p, id)!);
        expect([a!.start, a!.end, kept(p)]).toEqual([d!.end, b!.start, 1]);
        await saved(p);
      }
    }
  });

  it('the opposite wall moved by them: mine goes back, the floor that fits neither is named', async () => {
    const p = await ProjectShell.open(room());
    await p.dispatch({ type: 'SET_LEVEL', levelId: 'lv-1' }, drag('w-1', 0, -1));
    await others(p, 'lv-1', [drag('w-3', 0, 2)], true);
    await p.dispatch(UNDO);
    expect([at(p, 'w-1')!.start.y, at(p, 'w-3')!.start.y, at(p, 'w-4')!.end.y, kept(p)]).toEqual([0, 8, 0, 1]);
    await saved(p);
  });

  const several = (dx: number, dy: number, ...ids: string[]): EditorAction => ({ type: 'MOVE_ELEMENTS', ids, dx, dy });
  it.each<[string, EditorAction, EditorAction]>([
    ['two opposite walls moved, they move one of them on', several(0, -1, 'w-1', 'w-3'), drag('w-1', 0, -1)],
    ['two opposite walls moved, they move one of them back a little', several(0, -1, 'w-1', 'w-3'), drag('w-1', 0, 0.4)],
    ['two opposite walls moved inwards, they move the other', several(0, 1, 'w-1', 'w-3'), drag('w-3', 0, 1)],
    ['two opposite walls moved, they move the one between', several(0, -1, 'w-1', 'w-3'), drag('w-2', 2, 0)],
    ['the whole room moved, they move one wall', several(3, 3, 'w-1', 'w-2', 'w-3', 'w-4'), drag('w-2', 2, 0)],
  ])('%s: the four corners stay closed, with their floor', async (_, mine, theirs) => {
    const p = await ProjectShell.open(room());
    await p.dispatch({ type: 'SET_LEVEL', levelId: 'lv-1' }, mine);
    await others(p, 'lv-1', [theirs], true);
    for (const step of [UNDO, REDO, UNDO]) {
      await p.dispatch(step);
      const w = ['w-1', 'w-2', 'w-3', 'w-4'].map(id => at(p, id)!);
      for (let i = 0; i < 4; i++) for (const k of ['x', 'y'] as const) expect(w[i]!.end[k]).toBeCloseTo(w[(i + 1) % 4]!.start[k], 6);
      const floor = levelElements(p.state, 'lv-1').get('sl-1') as unknown as { vertices: { x: number; y: number }[] };
      for (const { start } of w) expect(floor.vertices.some(v => Math.hypot(v.x - start.x, v.y - start.y) < 1e-6)).toBe(true);
      expect(kept(p)).toBeGreaterThan(0);
      await saved(p);
    }
  });

  it('a partition they slid along does not hold back the wall it ends on', async () => {
    const f = room();
    f['lv-1/wall.csv'] += 'w-5,5,,0.1,brick\n';
    f['lv-1/wall.geojson'] = fc([...JSON.parse(f['lv-1/wall.geojson']!).features, feature('w-5', 'LineString', [[4, 0], [4, 6]])]);
    const p = await ProjectShell.open(f);
    await p.dispatch({ type: 'SET_LEVEL', levelId: 'lv-1' }, drag('w-1', 0, -1));
    await others(p, 'lv-1', [drag('w-5', 1, 0)], true);
    await p.dispatch(UNDO);
    expect([at(p, 'w-1')!.start, at(p, 'w-5')!.start.x]).toEqual([{ x: 0, y: 0 }, 5]);
    await saved(p);
  });

  it('a type they changed too: the walls of it do not count', async () => {
    const p = await ProjectShell.open(room());
    await p.dispatch({ type: 'SET_LEVEL', levelId: 'lv-1' }, thicker(p, '0.4'));
    await others(p, 'lv-1', [thicker(p, '0.6')], true);
    await p.dispatch(UNDO);
    expect([p.state.project!.types!.types.find(t => t.id === 'wt-1')!.values.thickness, kept(p)]).toEqual(['0.6', 1]);
  });
});
