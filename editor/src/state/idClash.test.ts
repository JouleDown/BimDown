// @vitest-environment happy-dom
/** An id of global/ is never used on a level: whatever makes an element, moves it there, or brings it back. */
import { describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../test/authorHarness.ts';
import { fc } from '../test/memoryDataSource.ts';
import { ProjectShell } from '../test/projectShell.ts';
import type { CanonicalElement, LineElement } from '../model/elements.ts';
import { REF_ATTRS } from '../model/refs.ts';
import { takenIds } from '../model/takenIds.ts';
import { levelWarnings } from '../warnings/modelWarnings.ts';
import type { LayerData } from '../types.ts';
import { allElementModules } from '../elements/registry.ts';
import { loadGrids, loadLayer, loadProject } from '../utils/loader.ts';
import { clipboardFromSelection, pasteAligned } from './clipboardCommands.ts';
import type { EditorAction, EditorState } from './editorTypes.ts';
import { levelElements } from './levelEdits.ts';

const LEVELS = [0, 3, 6].map((elevation, i) => ({ id: `lv-${i + 1}`, number: String(i + 1), name: `L${i + 1}`, elevation }));

describe('new elements', () => {
  /** global/ holds number 1 and 2 of every kind. */
  const project = (): Harness => {
    const h = createHarness(LEVELS);
    const globalLayers = allElementModules().filter(m => m.table !== 'grid').map((m): LayerData => ({
      tableName: m.table, discipline: m.discipline, geojsonContent: '', csvRows: new Map([1, 2].map(n => [`${m.prefix}-${n}`, { id: `${m.prefix}-${n}` }])),
    }));
    h.dispatch({ type: 'UPDATE_METADATA', fields: {} });
    h.state.project!.globalLayers.push(...globalLayers);
    return h;
  };
  const clashes = (h: Harness) => LEVELS.flatMap(l => [...levelElements(h.state, l.id).keys()].filter(id => /-[12]$/.test(id)).map(id => `${l.id}/${id}`));

  it.each<[string, [number, number][]]>([
    ['wall', [[0, 0], [8, 0]]], ['curtain_wall', [[0, 0], [8, 0]]], ['structure_wall', [[0, 0], [8, 0]]], ['column', [[1, 1]]], ['structure_column', [[1, 1]]],
    ['beam', [[0, 0], [5, 0]]], ['brace', [[0, 0], [5, 0]]], ['equipment', [[3, 3]]], ['terminal', [[3, 3]]], ['furniture', [[3, 3]]],
    ['duct', [[0, 0], [5, 0], [5, 5]]], ['pipe', [[0, 0], [5, 0], [5, 5]]], ['conduit', [[0, 0], [5, 0]]], ['cable_tray', [[0, 0], [5, 0]]], ['stair', [[0, 0], [5, 0]]],
    ['slab', [[0, 0], [5, 0], [5, 5], [0, 5], [0, 0]]], ['roof', [[0, 0], [5, 0], [5, 5], [0, 5], [0, 0]]], ['ramp', [[0, 0], [5, 0]]], ['railing', [[0, 0], [5, 0]]],
  ])('%s: drawn, copied, and copied to a level', (table, clicks) => {
    const h = project();
    h.pick(table);
    for (const [x, y] of clicks) h.click(x, y);
    h.done();
    const drawn = [...h.state.document!.elements.values()].filter(e => e.tableName === table);
    expect(drawn).not.toEqual([]);
    expect(clashes(h)).toEqual([]);
    h.dispatch({ type: 'DUPLICATE_ELEMENTS', ids: drawn.map(e => e.id), offset: { dx: 20, dy: 0 } });
    h.dispatch({ type: 'COPY_TO_LEVELS', ids: drawn.map(e => e.id), levelIds: ['lv-2'] });
    expect(clashes(h)).toEqual([]);
  });

  it('doors, a group, a paste and a copied level', () => {
    const h = project();
    h.pick('wall'); h.click(0, 0); h.click(8, 0); h.done();
    h.pick('door'); h.click(2, 0); h.done();
    const [wall, door] = [...h.state.document!.elements.values()];
    expect([wall!.id, door!.id, door!.hostId]).toEqual(['w-3', 'd-3', 'w-3']);
    h.dispatch({ type: 'SELECT', ids: ['lv-1:w-3'] });
    pasteAligned(h.state, h.dispatch, clipboardFromSelection(h.state)!, { levels: ['lv-2'] });
    h.dispatch({ type: 'DUPLICATE_LEVEL', levelId: 'lv-1', copies: [{ id: 'lv-9', number: '9', name: 'L9', elevation: 9 }] });
    expect([...levelElements(h.state, 'lv-2').keys(), ...levelElements(h.state, 'lv-9').keys()].sort()).toEqual(['d-3', 'd-3', 'w-3', 'w-3']);
  });
});

const line = (id: string, a: number[], b: number[]) => ({ type: 'Feature', properties: { id }, geometry: { type: 'LineString', coordinates: [a, b] } });
const files = (): Record<string, string> => ({
  'project_metadata.json': JSON.stringify({ format_version: '3.0', units: 'm', spatial_z: 'absolute' }),
  'global/level.csv': 'id,number,name,elevation\nlv-1,1,L1,0\nlv-2,2,L2,3\nlv-3,3,L3,6\nlv-4,4,L4,9\n',
  ...Object.fromEntries(['lv-1', 'lv-2'].flatMap(lv => [
    [`${lv}/wall.csv`, 'id,number,thickness\nw-1,1,0.2\nw-2,2,0.2\n'],
    [`${lv}/wall.geojson`, fc([line('w-1', [0, 0], [10, 0]), line('w-2', [10, 0], [10, 5])])],
    [`${lv}/door.csv`, 'id,number,host_id,position,width,height\nd-1,D1,w-1,3,0.9,2.1\n'],
    [`${lv}/slab.csv`, 'id,number,function,thickness,boundary_walls,boundary_face\nsl-1,S1,floor,0.2,w-1;w-2,centerline\n'],
    [`${lv}/slab.geojson`, fc([{ type: 'Feature', properties: { id: 'sl-1' }, geometry: { type: 'Polygon', coordinates: [[[0, 0], [10, 0], [10, 5], [0, 5], [0, 0]]] } }])],
    [`${lv}/tag.csv`, 'id,host_id,x,y,content\ntg-1,w-1,5,1,number\n'],
    [`${lv}/dimension.csv`, 'id,start_x,start_y,end_x,end_y,start_ref,end_ref,direction,offset,text\ndm-1,0,0,10,0,w-1:start,w-2,0,1,\n'],
  ])),
});
const raise = (level: string, ids: string[]): EditorAction => ({ type: 'UPDATE_ATTRS_MANY', ids: ids.map(id => `${level}:${id}`), attrs: { top_level_id: 'lv-4' } });
const inGlobal = (s: EditorState) => s.project!.globalLayers.flatMap(l => [...l.csvRows.keys()]).filter(id => id.startsWith('w-')).sort();
const on = (s: EditorState, lv: string, table: string) => [...levelElements(s, lv).values()].filter(e => e.tableName === table);
/** Ids both in global/ and on a level. */
const shared = (s: EditorState) => s.project!.levels.flatMap(l => [...levelElements(s, l.id).keys()]).filter(id => inGlobal(s).includes(id));
/** What the elements of a level refer to, by element. */
const refs = (s: EditorState, lv: string) => Object.fromEntries([...levelElements(s, lv).values()]
  .map(e => [e.id, [...new Set([...REF_ATTRS.map(k => e.attrs[k]), e.hostId])].filter(Boolean).join(' ')] as const).filter(([, r]) => r));
const wall = (id: string, y = 20): LineElement => ({
  id, tableName: 'wall', discipline: 'architecture', geometry: 'line', start: { x: 0, y }, end: { x: 4, y }, strokeWidth: 0.2,
  attrs: { id, thickness: '0.2', number: '' },
});
const REFS = { 'd-1': 'w-1', 'sl-1': 'w-1;w-2', 'tg-1': 'w-1', 'dm-1': 'w-1:start w-2' };
const follow = (to: string) => Object.fromEntries(Object.entries(REFS).map(([k, v]) => [k, v.replace('w-1', to)]));

describe('an element that moves to global/', () => {
  it('gets an id no level uses, and its doors, tags, dimensions and floors follow, through undo, redo and a reload', async () => {
    const p = await ProjectShell.open(files());
    await p.dispatch({ type: 'SET_LEVEL', levelId: 'lv-1' });
    const at = on(p.state, 'lv-1', 'door')[0] as LineElement;
    await p.dispatch(raise('lv-1', ['w-1']));
    const check = (s: EditorState) => {
      expect([inGlobal(s), shared(s), refs(s, 'lv-1'), refs(s, 'lv-2')]).toEqual([['w-3'], [], follow('w-3'), REFS]);
      expect((on(s, 'lv-1', 'door')[0] as LineElement).start).toEqual(at.start);
    };
    check(p.state);
    expect([inGlobal(await p.dispatch({ type: 'UNDO' })), refs(p.state, 'lv-1')]).toEqual([[], REFS]);
    check(await p.dispatch({ type: 'REDO' }));
    // A new wall on any level leaves it alone
    for (const lv of ['lv-1', 'lv-2', 'lv-3']) expect(takenIds(p.state, lv).has('w-3')).toBe(true);
    check((await ProjectShell.open(p.ds.files)).state);
  });

  it('keeps its id when no other level uses it', async () => {
    const f = files();
    for (const k of Object.keys(f)) if (k.startsWith('lv-2/')) delete f[k];
    const p = await ProjectShell.open(f);
    await p.dispatch({ type: 'SET_LEVEL', levelId: 'lv-1' }, raise('lv-1', ['w-1']));
    expect([inGlobal(p.state), refs(p.state, 'lv-1')]).toEqual([['w-1'], REFS]);
  });

  it('from two levels in one step: two ids, each level\'s doors on their own wall', async () => {
    const f = files();
    f['global/level.csv'] = f['global/level.csv']!.replace('lv-4,4,L4,9', 'lv-4,4,L4,9\nlv-5,5,L5,12');
    const p = await ProjectShell.open(f);
    await p.dispatch({ type: 'SET_LEVEL', levelId: 'lv-1' }, { type: 'SET_VIEW_MODE', mode: '3d' });
    await p.dispatch({ type: 'UPDATE_ATTRS_MANY', ids: ['lv-1:w-1', 'lv-2:w-1'], attrs: { top_level_id: 'lv-5' } });
    const s = p.state, hosts = ['lv-1', 'lv-2'].map(lv => refs(s, lv)['d-1']!);
    expect([inGlobal(s), shared(s), [...hosts].sort()]).toEqual([['w-3', 'w-4'], [], ['w-3', 'w-4']]);
    expect(['lv-1', 'lv-2'].map((lv, i) => refs(s, lv)['sl-1'] === `${hosts[i]};w-2`)).toEqual([true, true]);
    await p.dispatch({ type: 'UNDO' });
    expect([inGlobal(p.state), refs(p.state, 'lv-1'), refs(p.state, 'lv-2')]).toEqual([[], REFS, REFS]);
  });
});

describe('undo after someone else took the id', () => {
  /** Someone else adds a wall `id` on lv-1 (or in global/). */
  async function outside(p: ProjectShell, id: string, where = 'lv-1') {
    const f = p.ds.files;
    const [csv, geo] = [f[`${where}/wall.csv`] ?? 'id,number,thickness\n', f[`${where}/wall.geojson`] ?? fc([])];
    f[`${where}/wall.csv`] = `${csv.trimEnd()}\n${id}${csv.split('\n')[0]!.split(',').slice(1).map(c => (c === 'thickness' ? ',0.5' : c === 'top_level_id' ? ',lv-4' : c === 'base_level_id' ? ',lv-1' : ',')).join('')}\n`;
    const parsed = JSON.parse(geo) as { features: unknown[] };
    f[`${where}/wall.geojson`] = fc([...parsed.features, line(id, [0, 40], [6, 40])]);
    if (where === 'global') await p.dispatch({ type: 'SET_PROJECT', model: 'm', project: await loadProject(p.ds), grids: await loadGrids(p.ds) });
    else await p.dispatch({ type: 'EXTERNAL_LAYER_UPDATE', levelId: where, tableName: 'wall', layer: await loadLayer(p.ds, where, 'wall', 0) });
  }
  const at = (s: EditorState, id: string) => (levelElements(s, 'lv-1').get(id) as LineElement | undefined)?.start.y;
  const door = (host: CanonicalElement, id: string): CanonicalElement => ({
    ...host, id, tableName: 'door', hostId: host.id, locationParam: 2, attrs: { id, host_id: host.id, position: '2', width: '0.9', height: '2.1' },
  } as CanonicalElement);

  it.each(['lv-1', 'global'])('a deleted wall comes back under a new id with its door; the one in %s stays, and older steps still find it', async where => {
    const p = await ProjectShell.open(files());
    await p.dispatch({ type: 'SET_LEVEL', levelId: 'lv-1' });
    const own = wall('w-3');
    await p.dispatch({ type: 'CREATE_ELEMENT', element: own }, { type: 'CREATE_ELEMENT', element: door(own, 'd-2') },
      { type: 'MOVE_ELEMENTS', ids: ['lv-1:w-3'], dx: 0, dy: 5 }, { type: 'DELETE_ELEMENTS', ids: ['lv-1:w-3'] });
    await outside(p, 'w-3', where);
    let s = await p.dispatch({ type: 'UNDO' });
    const theirs = where === 'global' ? undefined : 40;
    expect([at(s, 'w-3'), at(s, 'w-4'), refs(s, 'lv-1')['d-2']]).toEqual([theirs, 25, 'w-4']);
    s = await p.dispatch({ type: 'UNDO' });
    expect([at(s, 'w-3'), at(s, 'w-4')]).toEqual([theirs, 20]);
    s = await p.dispatch({ type: 'REDO' }, { type: 'REDO' });
    expect([at(s, 'w-3'), at(s, 'w-4'), refs(s, 'lv-1')['d-2']]).toEqual([theirs, undefined, undefined]);
    s = await p.dispatch({ type: 'UNDO' }, { type: 'UNDO' }, { type: 'UNDO' }, { type: 'UNDO' });
    expect([at(s, 'w-3'), at(s, 'w-4'), s.history.undoStack.length, inGlobal(s)]).toEqual([theirs, undefined, 0, where === 'global' ? ['w-3'] : []]);
    s = await p.dispatch({ type: 'REDO' }, { type: 'REDO' }, { type: 'REDO' });
    expect([at(s, 'w-3'), at(s, 'w-4'), refs(s, 'lv-1')['d-2']]).toEqual([theirs, 25, 'w-4']);
  });

  /** Someone else puts another wall in the place of `id`, or moves it, in the files. */
  async function replace(p: ProjectShell, id: string, y = 40, x = 0) {
    const f = p.ds.files, g = JSON.parse(f['lv-1/wall.geojson']!) as { features: { properties: { id: string } }[] };
    f['lv-1/wall.geojson'] = fc(g.features.map(w => (w.properties.id === id ? line(id, [x, y], [x + 7, y]) : w)));
    await p.dispatch({ type: 'EXTERNAL_LAYER_UPDATE', levelId: 'lv-1', tableName: 'wall', layer: await loadLayer(p.ds, 'lv-1', 'wall', 0) });
  }
  /** Someone else puts door d-7 on a wall. */
  async function theirDoor(p: ProjectShell, host_id: string, position: string) {
    const csv = p.ds.files['lv-1/door.csv']!.trimEnd(), row: Record<string, string> = { id: 'd-7', number: 'D7', host_id, position, width: '0.9', height: '2.1' };
    p.ds.files['lv-1/door.csv'] = `${csv}\n${csv.split('\n')[0]!.split(',').map(c => row[c] ?? '').join(',')}\n`;
    await p.dispatch({ type: 'EXTERNAL_LAYER_UPDATE', levelId: 'lv-1', tableName: 'door', layer: await loadLayer(p.ds, 'lv-1', 'door', 0) });
  }
  const said = (s: EditorState) => s.refusal?.key;

  it.each(['lv-1', 'lv-2'])('undoing your wall leaves the one that took its id (open: %s), and nothing is done again', async open => {
    const p = await ProjectShell.open(files());
    await p.dispatch({ type: 'SET_LEVEL', levelId: 'lv-1' }, { type: 'CREATE_ELEMENT', element: wall('w-3') }, { type: 'MOVE_ELEMENTS', ids: ['lv-1:w-3'], dx: 1, dy: 1 }, { type: 'SET_LEVEL', levelId: open });
    await replace(p, 'w-3');
    let s = await p.dispatch({ type: 'UNDO' });
    expect(at(s, 'w-3')).toBe(40);
    s = await p.dispatch({ type: 'UNDO' });
    expect([at(s, 'w-3'), said(s)]).toEqual([40, 'notice.othersKept']);
    expect(at((await ProjectShell.open({ ...p.ds.files })).state, 'w-3')).toBe(40);
    s = await p.dispatch({ type: 'REDO' }, { type: 'REDO' });
    expect([at(s, 'w-3'), at(s, 'w-4')]).toEqual([40, undefined]);
  });

  it('a deletion done again leaves the wall that took the id', async () => {
    const p = await ProjectShell.open(files());
    await p.dispatch({ type: 'SET_LEVEL', levelId: 'lv-1' }, { type: 'DELETE_ELEMENTS', ids: ['lv-1:w-2'] }, { type: 'UNDO' });
    await replace(p, 'w-2');
    const s = await p.dispatch({ type: 'REDO' });
    expect([at(s, 'w-2'), said(s)]).toEqual([40, 'notice.othersKept']);
  });

  it('your own wall goes when others only changed its data', async () => {
    const p = await ProjectShell.open(files());
    await p.dispatch({ type: 'SET_LEVEL', levelId: 'lv-1' }, { type: 'CREATE_ELEMENT', element: { ...wall('w-3'), start: { x: 1 / 3, y: 20 } } as LineElement });
    p.ds.files['lv-1/wall.csv'] = p.ds.files['lv-1/wall.csv']!.replace(/^w-1,1/m, 'w-1,77');
    await p.dispatch({ type: 'EXTERNAL_LAYER_UPDATE', levelId: 'lv-1', tableName: 'wall', layer: await loadLayer(p.ds, 'lv-1', 'wall', 0) });
    expect(at(await p.dispatch({ type: 'UNDO' }), 'w-3')).toBeUndefined();
  });

  it('a deleted door comes back on its wall, or on the one there now, never on another with that id', async () => {
    const back = async (change: (p: ProjectShell) => Promise<void>) => {
      const p = await ProjectShell.open(files());
      await p.dispatch({ type: 'SET_LEVEL', levelId: 'lv-1' }, { type: 'DELETE_ELEMENTS', ids: ['lv-1:d-1'] });
      await change(p);
      const s = await p.dispatch({ type: 'UNDO' }), d = levelElements(s, 'lv-1').get('d-1') as LineElement | undefined;
      const reload = levelElements((await ProjectShell.open({ ...p.ds.files })).state, 'lv-1').get('d-1') as LineElement | undefined;
      expect(reload?.start).toEqual(d?.start);
      return [d?.hostId, d && [d.start.x, d.start.y, d.end.x].map(v => Math.round(v * 100) / 100), said(s)];
    };
    const place = [2.55, 0, 3.45];
    expect(await back(p => outside(p, 'w-9'))).toEqual(['w-1', place, undefined]);
    // The wall begins elsewhere: the door is still where it was
    expect(await back(p => replace(p, 'w-1', 0, 1))).toEqual(['w-1', place, undefined]);
    expect(await back(async p => { await replace(p, 'w-2', 0, 1); await replace(p, 'w-1'); })).toEqual(['w-2', place, undefined]);
    expect(await back(p => replace(p, 'w-1'))).toEqual([undefined, undefined, 'notice.insertsLeftOut']);
  });

  it('your wall stays when someone else has put a door on it', async () => {
    const p = await ProjectShell.open(files());
    await p.dispatch({ type: 'SET_LEVEL', levelId: 'lv-1' }, { type: 'CREATE_ELEMENT', element: wall('w-3') });
    await theirDoor(p, 'w-3', '2');
    const s = await p.dispatch({ type: 'UNDO' });
    expect([at(s, 'w-3'), at(s, 'd-7'), said(s)]).toEqual([20, 20, 'notice.othersKept']);
  });

  it('a door someone else put on a wall goes with it to global/ and back', async () => {
    const p = await ProjectShell.open(files());
    await p.dispatch({ type: 'SET_LEVEL', levelId: 'lv-1' }, raise('lv-1', ['w-1']), { type: 'UNDO' });
    await theirDoor(p, 'w-1', '6');
    for (const [type, host] of [['REDO', 'w-3'], ['UNDO', 'w-1'], ['REDO', 'w-3']] as const) {
      expect(refs(await p.dispatch({ type }), 'lv-1')['d-7']).toBe(host);
      expect(refs((await ProjectShell.open({ ...p.ds.files })).state, 'lv-1')['d-7']).toBe(host);
    }
  });

  it('the same wall restored by someone else does not come twice', async () => {
    const p = await ProjectShell.open(files());
    await p.dispatch({ type: 'SET_LEVEL', levelId: 'lv-1' });
    const old = { ...p.ds.files };
    await p.dispatch({ type: 'DELETE_ELEMENTS', ids: ['lv-1:w-2'] });
    for (const t of ['csv', 'geojson']) p.ds.files[`lv-1/wall.${t}`] = old[`lv-1/wall.${t}`]!;
    await p.dispatch({ type: 'EXTERNAL_LAYER_UPDATE', levelId: 'lv-1', tableName: 'wall', layer: await loadLayer(p.ds, 'lv-1', 'wall', 0) });
    expect(on(await p.dispatch({ type: 'UNDO' }), 'lv-1', 'wall').map(e => e.id).sort()).toEqual(['w-1', 'w-2']);
  });

  it('a move to global/ done again takes another id there, with its doors', async () => {
    const p = await ProjectShell.open(files());
    await p.dispatch({ type: 'SET_LEVEL', levelId: 'lv-1' }, raise('lv-1', ['w-1']), { type: 'UNDO' });
    await outside(p, 'w-3', 'lv-2');
    const s = await p.dispatch({ type: 'REDO' });
    expect([inGlobal(s), shared(s), refs(s, 'lv-1')]).toEqual([['w-4'], [], follow('w-4')]);
    expect([inGlobal(await p.dispatch({ type: 'UNDO' })), refs(p.state, 'lv-1')]).toEqual([[], REFS]);
  });
});

describe('a project that already has such a clash', () => {
  it('is warned about when something refers to the id, and the level\'s own one is used', async () => {
    const f = files();
    f['global/wall.csv'] = 'id,number,thickness,base_level_id,top_level_id\nw-2,9,0.3,lv-1,lv-4\nw-1,9,0.3,lv-1,lv-4\n';
    f['global/wall.geojson'] = fc([line('w-2', [0, 50], [6, 50]), line('w-1', [0, 60], [6, 60])]);
    f['lv-1/slab.csv'] = f['lv-1/slab.csv']!.replace('w-1;w-2', '');
    f['lv-1/dimension.csv'] = f['lv-1/dimension.csv']!.replace('w-1:start,w-2', ',');
    const { state: s } = await ProjectShell.open(f);
    const w = levelWarnings(s.project!.levels[0]!, s.project!.levels, levelElements(s, 'lv-1'), 1, { project: s.project }).filter(x => x.kind === 'duplicate_id');
    expect(w.map(x => [x.text, x.ids.sort(), x.params])).toEqual([['warnings.idInGlobal', ['d-1', 'tg-1', 'w-1'], { id: 'w-1', level: 'L1', count: 2 }]]);
    expect((on(s, 'lv-1', 'door')[0] as LineElement).start.y).toBe(0);
  });
});

describe('sheets, sections and systems that others have changed', () => {
  const sheet = (id: string, number: string) => ({ id, number, name: '', paper: 'A1' as const, revision: '', revisionDate: '', revisionNote: '', issueDate: '', drawnBy: '', checkedBy: '' });
  const view = (id: string, sheetId: string, levelId = 'lv-1') => ({ id, sheetId, type: 'plan' as const, levelId, viewId: '', schedule: '', discipline: 'architecture' as const, scale: 100, x: 10, y: 10, title: '' });
  const section = (id: string, y: number, name = 'A') => ({ id, name, start: { x: 0, y }, end: { x: 5, y } });
  const system = (id: string, system_type: string) => ({ id, system_type, name: system_type, color: '', discipline: 'hvac' });
  /** Someone else's version of a part, read again; the reload of the project marks the steps. */
  const theirs = async (p: ProjectShell, action: EditorAction) => {
    await p.dispatch({ type: 'EXTERNAL_LAYER_UPDATE', levelId: 'lv-2', tableName: 'wall', layer: await loadLayer(p.ds, 'lv-2', 'wall', 3) }, action);
  };
  const said = (s: EditorState) => s.refusal?.key;

  it('undo leaves the section and the system that took the id, and one others have renamed', async () => {
    const p = await ProjectShell.open(files());
    await p.dispatch({ type: 'UPDATE_SECTIONS', persist: true, sections: [section('vw-1', 1)] }, { type: 'UPDATE_MEP_SYSTEMS', mepSystems: [system('sys-1', 'SA')] });
    await theirs(p, { type: 'UPDATE_SECTIONS', sections: [section('vw-1', 9)] });
    p.state.project!.mepSystems = [system('sys-1', 'RA')];
    let s = await p.dispatch({ type: 'UNDO' });
    expect([s.project!.mepSystems[0]?.system_type, said(s)]).toEqual(['RA', 'notice.othersKept']);
    s = await p.dispatch({ type: 'UNDO' });
    expect([s.project!.sections![0]?.start.y, said(s)]).toEqual([9, 'notice.othersKept']);

    const q = await ProjectShell.open(files());
    await q.dispatch({ type: 'UPDATE_SECTIONS', persist: true, sections: [section('vw-1', 1)] });
    await theirs(q, { type: 'UPDATE_SECTIONS', sections: [section('vw-1', 1, 'Hall')] });
    s = await q.dispatch({ type: 'UNDO' });
    expect([s.project!.sections![0]?.name, said(s)]).toEqual(['Hall', 'notice.othersKept']);
  });

  it('a sheet stays when it is another one now or holds someone else\'s view, and a view comes back only on its own sheet', async () => {
    const p = await ProjectShell.open(files());
    await p.dispatch({ type: 'UPDATE_SHEETS', persist: true, sheets: { sheets: [sheet('sh-1', 'A-1')], viewports: [] } });
    await theirs(p, { type: 'UPDATE_SHEETS', sheets: { sheets: [sheet('sh-1', 'A-1')], viewports: [view('vp-7', 'sh-1')] } });
    let s = await p.dispatch({ type: 'UNDO' });
    expect([s.project!.sheets!.sheets.length, s.project!.sheets!.viewports.length, said(s)]).toEqual([1, 1, 'notice.othersKept']);

    const q = await ProjectShell.open(files());
    await q.dispatch({ type: 'UPDATE_SHEETS', persist: true, sheets: { sheets: [sheet('sh-1', 'A-1')], viewports: [view('vp-1', 'sh-1')] } }, { type: 'UPDATE_SHEETS', persist: true, sheets: { sheets: [], viewports: [] } });
    await theirs(q, { type: 'UPDATE_SHEETS', sheets: { sheets: [sheet('sh-1', 'B-9')], viewports: [] } });
    s = await q.dispatch({ type: 'UNDO' });
    expect([s.project!.sheets!.sheets.map(x => x.number), s.project!.sheets!.viewports, said(s)]).toEqual([['B-9'], [], 'notice.othersKept']);
  });
});
