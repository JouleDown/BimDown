// @vitest-environment happy-dom
/**
 * One undo history for the whole project: steps on every level, sheets,
 * sections, systems, types and levels, taken back and done again in order.
 */
import { describe, expect, it, vi } from 'vitest';
import { fc } from '../test/memoryDataSource.ts';
import { modelOf, modelOnDisk, ProjectShell } from '../test/projectShell.ts';
import type { CanonicalElement, LineElement } from '../model/elements.ts';
import { globalLines, globalLinesOnLevel, withGlobalHosts } from '../model/globalHosts.ts';
import { generateId, toSelectionId } from '../model/ids.ts';
import { rootReducer } from './EditorContext.tsx';
import type { EditorAction, EditorState } from './editorTypes.ts';
import { loadGrids, loadLayer, loadProject } from '../utils/loader.ts';
import { takenIds } from '../model/takenIds.ts';
import { parseUnderlayCsv } from '../underlay/csv.ts';
import type { Underlay } from '../underlay/types.ts';
import { resolveHostedGeometry } from '../geometry/hosted.ts';
import { levelElements } from './levelEdits.ts';
import { stepNotice } from './stepNotice.ts';

vi.mock('../underlay/pdf.ts', () => {
  const sheet = { width: 1190.55, height: 841.89 };
  return {
    readPdfPages: async () => [1, 2, 3].map(page => ({ page, ...sheet, ratio: null })),
    renderPdfPage: async (_: ArrayBuffer, page: number) => ({ url: `page-${page}`, ...sheet, pageCount: 3 }),
  };
});

const feature = (id: string, type: string, coordinates: unknown) => ({ type: 'Feature', properties: { id }, geometry: { type, coordinates } });
const files = (): Record<string, string> => ({
  'project_metadata.json': JSON.stringify({ format_version: '3.0', units: 'm', spatial_z: 'absolute', project_name: 'P' }),
  'global/level.csv': 'id,number,name,elevation\nlv-1,1,Level 1,0\nlv-2,2,Level 2,3\nlv-3,3,Level 3,6\n',
  'global/grid.csv': 'id,number,start_x,start_y,end_x,end_y\ngr-1,1,0,-1,0,9\n',
  'global/wall_type.csv': 'id,name,description,material,thickness\nwt-1,Brick,,brick,0.2\n',
  ...Object.fromEntries(['lv-1', 'lv-2', 'lv-3'].flatMap(lv => [
    [`${lv}/wall.csv`, 'id,number,type_id,thickness\nw-1,1,wt-1,\nw-2,2,wt-1,\nw-3,3,,0.3\n'],
    [`${lv}/wall.geojson`, fc([feature('w-1', 'LineString', [[0, 0], [10, 0]]), feature('w-2', 'LineString', [[10, 0], [10, 5]]), feature('w-3', 'LineString', [[20, 0], [20, 5]])])],
    [`${lv}/door.csv`, 'id,number,host_id,position,width,height\nd-1,D1,w-1,3,0.9,2.1\n'],
    [`${lv}/slab.csv`, 'id,number,function,thickness,boundary_walls,boundary_face\nsl-1,S1,floor,0.2,w-1;w-2,centerline\n'],
    [`${lv}/slab.geojson`, fc([feature('sl-1', 'Polygon', [[[0, 0], [10, 0], [10, 5], [0, 5], [0, 0]]])])],
    [`${lv}/column.csv`, 'id,number,shape,size_x,size_y\nc-1,C1,rect,0.4,0.4\n'],
    [`${lv}/column.geojson`, fc([feature('c-1', 'Point', [30, 0])])],
    [`${lv}/beam.csv`, 'id,number,shape,size_x,size_y\nbm-1,B1,rect,0.3,0.5\n'],
    [`${lv}/beam.geojson`, fc([feature('bm-1', 'LineString', [[30, 0, 3], [36, 0, 3]])])],
  ])),
});

/** Underlays as they are, and as their file reads. */
const underlaysOf = (rows: readonly Underlay[]) => Object.fromEntries([...rows].sort((a, b) => (a.id < b.id ? -1 : 1)).map(u => [u.id, u]));
const DXF = ['0', 'SECTION', '2', 'ENTITIES', '0', 'LINE', '8', '0', '10', '0', '20', '0', '11', '10', '21', '5', '0', 'ENDSEC', '0', 'EOF'].join('\n');
const everything = (p: ProjectShell) => ({ ...modelOf(p.state), underlays: underlaysOf(p.underlays.getSnapshot().underlays) });
/** Something done to the underlays of the open level. */
function underlayEdit(p: ProjectShell, r: Rnd): (() => unknown) | null {
  const store = p.underlays, u = r.pick(store.getSnapshot().underlays.filter(x => x.levelId === p.state.currentLevel));
  // (a PDF puts some of its three pages on some levels, the same page on two at times)
  const choice = () => ({ ratio: 100, pages: Array.from({ length: r.int(3) + 1 }, () => ({ page: r.int(3) + 1, levelId: r.pick(p.state.project!.levels)!.id })) });
  const answered = async (asking: Promise<unknown>, pages: ReturnType<typeof choice>) => {
    while (!store.getSnapshot().pdf) await new Promise(done => setTimeout(done));
    store.choosePdf(pages);
    await asking;
  };
  if (!u || r.int(3) === 0) {
    const pages = r.int(2) === 0 ? choice() : null;
    return () => (pages ? answered(store.importFile(new File(['%PDF'], 'set.pdf')), pages) : store.importFile(new File([DXF], 'plan.dxf')));
  }
  if (u.file.endsWith('.pdf') && r.int(3) === 0) { const pages = choice(); return () => answered(store.addPages(u.id), pages); }
  switch (r.int(4)) {
    case 0: return () => store.remove(u.id);
    case 1: return () => store.change(u.id, { visible: !u.visible });
    case 2: return () => store.change(u.id, { opacity: (r.int(18) + 1) / 20 });
    default: return u.locked ? () => store.change(u.id, { locked: false }) : () => { store.startMode('move', u.id); store.click({ x: 0, y: 0 }); store.click({ x: r.int(5) + 1, y: 2 }); };
  }
}

const wall = (s: EditorState, x: number): LineElement => ({
  id: generateId('wall', takenIds(s, s.document!.levelId)), tableName: 'wall', discipline: 'architecture', geometry: 'line',
  start: { x, y: 0 }, end: { x, y: 4 }, strokeWidth: 0.2, attrs: { thickness: '0.2', number: '' },
});
const has = (s: EditorState, level: string, id: string) => id in (modelOf(s).elements as Record<string, object>)[level]!;
const UNDO: EditorAction = { type: 'UNDO' }, REDO: EditorAction = { type: 'REDO' };
const level2 = { id: 'lv-9', number: '9', name: 'New', elevation: 9 };
const say = (s: EditorState) => {
  const n = stepNotice((k, v) => (v?.what ? `${k}(${v.what})` : k), s);
  return n && `${n.key}: ${n.values.what}${n.values.level ? ` @ ${n.values.level}` : ''}`;
};

describe('a handle pressed and let go', () => {
  it('leaves no step: the next undo takes back the move before it', async () => {
    const p = await ProjectShell.open(files());
    await p.dispatch({ type: 'MOVE_ELEMENTS', ids: ['lv-1:c-1'], dx: 1, dy: 0 });
    const c = p.state.document!.elements.get('c-1')!;
    await p.dispatch({ type: 'COMMIT_PREVIEW', description: 'Resize element', before: new Map([['c-1', c]]), after: new Map([['c-1', c]]) });
    await p.dispatch({ type: 'UNDO' });
    expect(p.state.document!.elements.get('c-1')).toMatchObject({ position: { x: 30, y: 0 } });
  });
});

describe('one history for the whole project', () => {
  it('switching level drops no step: an undo opens the level of the step and takes only that back', async () => {
    const p = await ProjectShell.open(files());
    await p.dispatch({ type: 'ADD_LEVEL', level: level2 });
    expect(p.state.currentLevel).toBe('lv-9');
    for (const x of [1, 2]) await p.dispatch({ type: 'CREATE_ELEMENT', element: wall(p.state, x) });
    await p.dispatch({ type: 'SET_LEVEL', levelId: 'lv-1' });
    let s = await p.dispatch(UNDO);
    expect([s.currentLevel, has(s, 'lv-9', 'w-1'), has(s, 'lv-9', 'w-2')]).toEqual(['lv-9', true, false]);
    expect(say(s)).toBe('undo.undoneOn: undo.add(layer.wall) @ New');
    s = await p.dispatch(UNDO);
    expect([s.project!.levels.length, has(s, 'lv-9', 'w-1'), say(s)]).toEqual([4, false, null]);
    s = await p.dispatch(UNDO);
    expect([s.project!.levels.length, say(s)]).toEqual([3, 'undo.undone: undo.add(undo.level)']);
    s = await p.dispatch(REDO, REDO, REDO);
    expect([s.currentLevel, has(s, 'lv-9', 'w-1'), has(s, 'lv-9', 'w-2')]).toEqual(['lv-9', true, true]);
    expect(p.ds.files['lv-9/wall.csv']).toContain('w-2');
  });

  it.each<[string, (s: EditorState) => EditorAction, string]>([
    ['a section', () => ({ type: 'UPDATE_SECTIONS', persist: true, sections: [{ id: 'vw-1', name: 'A', start: { x: 0, y: 0 }, end: { x: 5, y: 0 } }] }), 'undo.undone: undo.add(undo.section A)'],
    ['a sheet', () => ({ type: 'UPDATE_SHEETS', persist: true, sheets: { sheets: [{ id: 'sh-1', number: 'A-101', name: '', paper: 'A1', revision: '', revisionDate: '', revisionNote: '', issueDate: '', drawnBy: '', checkedBy: '' }], viewports: [] } }), 'undo.undone: undo.add(undo.sheet A-101)'],
    ['a system', () => ({ type: 'UPDATE_MEP_SYSTEMS', mepSystems: [{ id: 'sys-1', system_type: 'SA', name: 'Supply', color: '', discipline: 'hvac' }] }), 'undo.undone: undo.add(undo.system Supply)'],
    ['the project name', () => ({ type: 'UPDATE_METADATA', persist: true, fields: { project_name: 'Q' } }), 'undo.undone: undo.change(undo.projectInfo)'],
    ['a note on a section', () => ({ type: 'UPDATE_VIEW_ANNOTATIONS', persist: true, layers: [{ tableName: 'text_note', discipline: 'annotation', geojsonContent: '', csvRows: new Map([['tx-1', { id: 'tx-1', text: 'a' }]]) }] }), 'undo.undone: undo.change(undo.viewAnnotation)'],
  ])('%s is a step of its own: undo never reaches past it to the wall before', async (_, action, notice) => {
    const p = await ProjectShell.open(files());
    await p.dispatch({ type: 'CREATE_ELEMENT', element: wall(p.state, 1) });
    const before = modelOf(p.state);
    await p.dispatch(action(p.state));
    const after = modelOf(p.state);
    expect(modelOf(await p.dispatch(UNDO))).toEqual(before);
    expect(say(p.state)).toBe(notice);
    expect(p.state.views).not.toEqual(expect.objectContaining({ sectionsSaveSeq: 1 }));
    expect(modelOf(await p.dispatch(REDO))).toEqual(after);
    expect(has(await p.dispatch(UNDO, UNDO), 'lv-1', 'w-4')).toBe(false);
  });

  it('an emptied annotation table is kept to be written, and a file read again is no step', async () => {
    const p = await ProjectShell.open(files());
    const layer = { tableName: 'text_note', discipline: 'annotation', geojsonContent: '', csvRows: new Map([['tx-1', { id: 'tx-1', text: 'a' }]]) };
    await p.dispatch({ type: 'UPDATE_VIEW_ANNOTATIONS', persist: true, layers: [layer] }, UNDO);
    expect(p.state.project!.viewAnnotations!.map(l => [l.tableName, l.csvRows.size])).toEqual([['text_note', 0]]);
    const steps = p.state.history, views = p.state.views;
    await p.dispatch({ type: 'UPDATE_SECTIONS', sections: [] });
    expect([p.state.history.undoStack.length, p.state.views.sectionsSaveSeq]).toEqual([steps.undoStack.length, views.sectionsSaveSeq]);
  });

  it('grids and types belong to every level: undone where you are', async () => {
    const p = await ProjectShell.open(files());
    await p.dispatch({ type: 'MOVE_ELEMENTS', ids: ['gr-1'], dx: 2, dy: 0 }, { type: 'SET_LEVEL', levelId: 'lv-2' });
    expect((p.state.document!.elements.get('gr-1') as LineElement).start.x).toBe(2);
    let s = await p.dispatch(UNDO);
    expect([s.currentLevel, (s.document!.elements.get('gr-1') as LineElement).start.x]).toEqual(['lv-2', 0]);
    expect(p.ds.files['global/grid.csv']).toContain('gr-1,1,0,-1,0,9');
    const types = s.project!.types!;
    await p.dispatch({ type: 'UPDATE_TYPES', types: { ...types, saved: true, types: types.types.map(t => (t.id === 'wt-1' ? { ...t, values: { ...t.values, thickness: '0.5' } } : t)) } });
    await p.dispatch({ type: 'SET_LEVEL', levelId: 'lv-1' });
    expect(s.document!.elements.get('w-1')!.attrs.thickness).toBe('0.2');
    s = await p.dispatch(UNDO);
    expect([s.currentLevel, s.document!.elements.get('w-1')!.attrs.thickness]).toEqual(['lv-1', '0.2']);
    expect(modelOf(s).elements).toEqual(modelOf((await ProjectShell.open(files())).state).elements);
  });

  it('each number set is one step, also for the same wall id after a level switch', async () => {
    const p = await ProjectShell.open(files());
    const set = (thickness: string): EditorAction => ({ type: 'UPDATE_ATTRS_MANY', ids: ['w-3'], attrs: { thickness } });
    const thickness = () => p.state.document!.elements.get('w-3')!.attrs.thickness;
    const old = thickness();
    await p.dispatch(set('0.4'), set('0.45'), { type: 'SET_LEVEL', levelId: 'lv-2' });
    const old2 = thickness();
    await p.dispatch(set('0.5'));
    expect(p.state.history.undoStack).toHaveLength(3);
    const seen: unknown[] = [];
    for (let i = 0; i < 3; i++) { await p.dispatch({ type: 'UNDO' }); seen.push([p.state.currentLevel, thickness()]); }
    expect(seen).toEqual([['lv-2', old2], ['lv-1', '0.4'], ['lv-1', old]]);
  });
});

describe('steps on another level and the files', () => {
  const reads = (p: ProjectShell, path: string) => p.ds.files[path] ?? '';
  const GRID: EditorAction = { type: 'MOVE_ELEMENTS', ids: ['w-3', 'gr-1'], dx: 1, dy: 0 };
  const GLOBAL: EditorAction = { type: 'UPDATE_ATTRS', id: 'w-2', attrs: { top_level_id: 'lv-3' } };
  it.each<[string, EditorAction, number]>([['a wall and a grid line moved together', GRID, 3], ['a wall that had gone to global/', GLOBAL, 3], ['the same with nothing else undone', GLOBAL, 0]])(
    'what is edited after an undo opened another level is saved: %s', async (_, step, edits) => {
      const p = await ProjectShell.open(files());
      await p.dispatch({ type: 'SET_LEVEL', levelId: 'lv-1' }, step, { type: 'SET_LEVEL', levelId: 'lv-2' });
      for (let i = 0; i < edits; i++) await p.dispatch({ type: 'UPDATE_ATTRS', id: 'c-1', attrs: { size_x: `0.${5 + i}` } });
      for (let i = 0; i <= edits; i++) await p.dispatch(UNDO);
      expect(p.state.currentLevel).toBe('lv-1');
      await p.dispatch({ type: 'DELETE_ELEMENTS', ids: ['sl-1'] });
      expect(reads(p, 'lv-1/slab.csv')).not.toContain('sl-1');
      await p.dispatch({ type: 'UPDATE_ATTRS', id: 'c-1', attrs: { size_x: '0.95' } });
      expect(reads(p, 'lv-1/column.csv')).toContain('0.95');
    });

  it('steps on a level someone else deleted leave the history', async () => {
    const p = await ProjectShell.open(files());
    const paint = (material: string): EditorAction => ({ type: 'UPDATE_ATTRS', id: 'w-1', attrs: { material } });
    await p.dispatch({ type: 'SET_LEVEL', levelId: 'lv-3' }, paint('a'), { type: 'SET_LEVEL', levelId: 'lv-1' }, paint('b'));
    for (const f of Object.keys(p.ds.files)) if (f.startsWith('lv-3/')) delete p.ds.files[f];
    p.ds.files['global/level.csv'] = p.ds.files['global/level.csv']!.replace(/lv-3.*/, '');
    await p.dispatch({ type: 'SET_PROJECT', model: 'm', project: await loadProject(p.ds), grids: await loadGrids(p.ds) });
    expect(p.state.history.undoStack).toHaveLength(1);
    await p.dispatch(UNDO);
    expect([p.state.history.undoStack.length, p.state.document!.elements.get('w-1')!.attrs.material ?? '']).toEqual([0, 'brick']);
  });
});

// ─── Against a reference: the whole model after each step ────────────────────

function random(seed: number) {
  let a = seed >>> 0;
  const next = () => { a = (a + 0x6d2b79f5) >>> 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const int = (n: number) => Math.floor(next() * n);
  return { int, pick: <T,>(list: readonly T[]): T | undefined => list[int(list.length)] };
}
type Rnd = ReturnType<typeof random>;

/** A random edit of the user, whatever the state allows. */
function randomEdit(s: EditorState, r: Rnd, n: number): EditorAction | null {
  const doc = s.document!, p = s.project!;
  const els = [...doc.elements.values()];
  const some = (table?: string) => r.pick(els.filter(e => !table || e.tableName === table));
  const d = () => (r.int(41) - 20) / 10;
  const el = some();
  const levels = p.levels;
  switch (r.int(31)) {
    case 0: case 1: return { type: 'CREATE_ELEMENT', element: wall(s, r.int(40)) };
    case 2: case 3: return el ? { type: 'MOVE_ELEMENTS', ids: [r.int(2) ? toSelectionId(doc.levelId, el.id) : el.id], dx: d(), dy: d() } : null;
    case 4: { const ids = els.filter(() => r.int(4) === 0).map(e => e.id); return ids.length ? { type: 'MOVE_ELEMENTS', ids, dx: d(), dy: d() } : null; }
    case 5: return el ? { type: 'DELETE_ELEMENTS', ids: [el.id] } : null;
    case 6: { const ids = els.filter(() => r.int(6) === 0).map(e => e.id); return ids.length ? { type: 'DELETE_ELEMENTS', ids } : null; }
    case 7: { const w = some('wall'); return w ? { type: 'UPDATE_ATTRS_MANY', ids: [w.id], attrs: { thickness: String((r.int(5) + 1) / 10) } } : null; }
    case 8: { const w = some('wall') as LineElement; return w ? { type: 'RESIZE_ELEMENT', id: w.id, changes: { end: { x: w.end.x + d(), y: w.end.y + d() } } } : null; }
    case 9: { const c = some('column') ?? some('wall'); return c ? { type: 'DUPLICATE_ELEMENTS', ids: [c.id], offset: { dx: 1.5, dy: 0.5 } } : null; }
    case 10: return levels.length < 6 ? { type: 'ADD_LEVEL', level: { id: `lv-${20 + n}`, number: '', name: `N${n}`, elevation: 20 + n } } : null;
    case 11: return levels.length > 2 ? { type: 'REMOVE_LEVEL', levelId: r.pick(levels)!.id } : null;
    case 12: { const l = r.pick(levels)!; return { type: 'RENAME_LEVEL', levelId: l.id, name: `R${n}`, elevation: l.elevation + (r.int(2) ? 0.5 : 0), moveAbove: r.int(2) === 0 }; }
    case 13: return levels.length < 6 ? { type: 'DUPLICATE_LEVEL', levelId: r.pick(levels)!.id, copies: [{ id: `lv-${20 + n}`, number: '', name: `D${n}`, elevation: 20 + n }] } : null;
    case 14: { const w = some('wall') ?? some('column'); return w ? { type: 'COPY_TO_LEVELS', ids: [w.id], levelIds: [r.pick(levels)!.id, r.pick(levels)!.id] } : null; }
    case 15: { const id = generateId('grid', takenIds(s)); return { type: 'CREATE_ELEMENT', element: { id, tableName: 'grid', discipline: 'reference', geometry: 'line', start: { x: n, y: 0 }, end: { x: n, y: 9 }, strokeWidth: 0.06, attrs: { number: String(n) } } as LineElement }; }
    // (never an override's thickness: a value equal to the type's follows it from then on)
    case 16: { const types = p.types!; return { type: 'UPDATE_TYPES', types: { types: types.types.map(t => (t.id === 'wt-1' ? { ...t, values: { ...t.values, thickness: String((201 + n) / 1000) } } : t)), saved: true } }; }
    case 17: { const w = some('wall'); return w ? { type: 'SET_ELEMENT_TYPE', ids: [w.id], typeId: w.attrs.type_id ? '' : 'wt-1' } : null; }
    case 18: case 19: {
      const sections = [...(p.sections ?? [])], i = r.int(sections.length + 1);
      if (i === sections.length) sections.push({ id: `vw-${n}`, name: `S${n}`, start: { x: 0, y: n }, end: { x: 9, y: n } });
      else if (r.int(2)) sections[i] = { ...sections[i]!, name: `T${n}` }; else return { type: 'REMOVE_SECTION', id: sections[i]!.id };
      return { type: 'UPDATE_SECTIONS', sections, persist: true };
    }
    case 20: case 21: {
      const set = p.sheets ?? { sheets: [], viewports: [] };
      const sheet = r.pick(set.sheets);
      if (!sheet || r.int(3) === 0) return { type: 'UPDATE_SHEETS', persist: true, sheets: { ...set, sheets: [...set.sheets, { id: `sh-${n}`, number: `A-${n}`, name: '', paper: 'A1', revision: '', revisionDate: '', revisionNote: '', issueDate: '', drawnBy: '', checkedBy: '' }] } };
      if (r.int(3) === 0) return { type: 'UPDATE_SHEETS', persist: true, sheets: { sheets: set.sheets.filter(x => x !== sheet), viewports: set.viewports.filter(v => v.sheetId !== sheet.id) } };
      const vp = r.pick(set.viewports);
      const viewports = vp && r.int(2) ? set.viewports.map(v => (v === vp ? { ...v, x: n, scale: 50 } : v))
        : [...set.viewports, { id: `vp-${n}`, sheetId: sheet.id, ...(p.sections?.length && r.int(2) ? { type: 'section' as const, levelId: '', viewId: r.pick(p.sections)!.id } : { type: 'plan' as const, levelId: r.pick(levels)!.id, viewId: '' }), schedule: '', discipline: 'architecture' as const, scale: 100, x: 10, y: n, title: '' }];
      return { type: 'UPDATE_SHEETS', persist: true, sheets: { ...set, viewports } };
    }
    case 22: {
      const s1 = r.pick(p.mepSystems);
      return { type: 'UPDATE_MEP_SYSTEMS', mepSystems: s1 && r.int(2) ? p.mepSystems.filter(x => x !== s1) : [...p.mepSystems, { id: `sys-${n}`, system_type: `T${n}`, name: `Y${n}`, color: '#112233', discipline: 'hvac' }] };
    }
    case 23: { // the wall goes to global/
      const w = some('wall'), i = levels.findIndex(l => l.id === doc.levelId);
      return w && levels[i + 2] ? { type: 'UPDATE_ATTRS', id: w.id, attrs: { top_level_id: levels[i + 2]!.id } } : null;
    }
    case 24: { const w = some('wall'), g = some('grid'); return w && g ? { type: 'MOVE_ELEMENTS', ids: [w.id, g.id], dx: d(), dy: d() } : null; }
    case 25: case 26: { // a door on a wall of the level
      const w = some('wall') as LineElement | undefined;
      return w ? { type: 'CREATE_ELEMENT', element: { ...w, ...resolveHostedGeometry(w, 1, 0.9), id: generateId('door', takenIds(s)), tableName: 'door', strokeWidth: 0.08, hostId: w.id, locationParam: 1, attrs: { host_id: w.id, position: '1', width: '0.9', height: '2.1', number: '' } } } : null;
    }
    case 28: case 29: { // a wall of global/ gets another base or top, and maybe one level
      const w = r.pick(globalLines(p)), to = r.pick(levels)!.id;
      const attrs = r.pick<Record<string, string>>([{ top_level_id: to }, { base_level_id: to }, { base_offset: String((r.int(4) + 1) / 2) }, { top_offset: String((r.int(3) + 1) / 4) }])!;
      return w ? { type: 'UPDATE_ATTRS', id: `global:${w.id}`, attrs } : null;
    }
    case 30: { // a door on one that stands here
      const w = r.pick(globalLinesOnLevel(p, doc.levelId));
      return w && !doc.elements.has(w.id) ? { type: 'CREATE_ELEMENT', element: { ...w, ...resolveHostedGeometry(w, 2, 0.9), id: generateId('door', takenIds(s)), tableName: 'door', strokeWidth: 0.08, hostId: w.id, locationParam: 2, attrs: { host_id: w.id, position: '2', width: '0.9', height: '2.1', number: '' } } as LineElement } : null;
    }
    default: return { type: 'UPDATE_METADATA', persist: true, fields: { project_name: `Name ${n}` } };
  }
}

/** The project as it reads from the files that were written. */
async function onDisk(p: ProjectShell): Promise<unknown> {
  const rows = parseUnderlayCsv(p.ds.files['global/underlay.csv'] ?? null);
  for (const u of rows) expect(Object.keys(p.ds.files)).toContain(u.file);
  return { ...await modelOnDisk(p.ds.files), underlays: underlaysOf(rows) };
}

/** Two models alike, up to the millimetre files keep. */
function expectSame(got: unknown, want: unknown, message = '') {
  const differs = (a: unknown, b: unknown, path: string): string | null => {
    const x = typeof a === 'string' && typeof b === 'string' ? Number(a) - Number(b) : typeof a === 'number' && typeof b === 'number' ? a - b : NaN;
    if (a === b || Math.abs(x) < 0.0025) return null;
    if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return `${path}: ${JSON.stringify(a)}, not ${JSON.stringify(b)}`;
    for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
      const d = differs((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k], `${path}.${k}`);
      if (d) return d;
    }
    return null;
  };
  expect(differs(got, want, ''), message).toBeNull();
}

/** Ids used both in global/ and on a level: a door there could mean either. */
const sharedIds = (s: EditorState) => {
  const global = new Set(s.project!.globalLayers.filter(l => l.tableName !== 'grid').flatMap(l => [...l.csvRows.keys()]));
  return s.project!.levels.flatMap(l => [...levelElements(s, l.id).keys()].filter(id => global.has(id)).map(id => `${l.id}/${id}`));
};

const RUNS = Number(process.env.UNDO_RUNS ?? 25);

describe('random edits, level switches, undo and redo', () => {
  it.each(Array.from({ length: RUNS }, (_, i) => i + 1))('run %i matches the model after every step', { timeout: 60_000 }, async seed => {
    const r = random(seed);
    const p = await ProjectShell.open(files());
    const models: unknown[] = [everything(p)];
    let at = 0;
    const log: string[] = [];
    for (let n = 1; n <= 70; n++) {
      // Now and then the next thing happens before the autosave has run
      const wait = r.int(3) > 0;
      const go = (a: EditorAction) => (wait ? p.dispatch(a) : p.send(a));
      const what = r.int(10);
      const other = r.pick(p.state.project!.levels)!.id;
      if (what < 2) { await go({ type: 'SET_LEVEL', levelId: other }); log.push(`level ${other}`); }
      else if (what < 4) {
        // (the next document opens after the event: a step that closes the open one is an event by itself)
        const twice = !wait && r.int(2) === 0 && !!rootReducer(p.state, UNDO).document;
        log.push(twice ? 'undo twice at once' : 'undo');
        if (twice) await p.send(UNDO, UNDO); else await go(UNDO);
        at = Math.max(0, at - (twice ? 2 : 1));
      }
      else if (what < 5) { log.push('redo'); await go(REDO); if (at < models.length - 1) at++; }
      else {
        const underlay = r.int(8) === 0 ? underlayEdit(p, r) : null;
        const action = underlay ? null : randomEdit(p.state, r, n);
        if (!action && !underlay) continue;
        const { undoStack } = p.state.history;
        if (underlay) await p.underlay(underlay); else await go(action!);
        log.push(underlay ? `underlay ${underlay}` : JSON.stringify(action, (k, v) => (k === 'types' ? '…' : v)).slice(0, 200));
        if (p.state.history.undoStack === undoStack) continue; // nothing to change
        models.length = ++at;
        models.push(everything(p));
        if (p.state.history.undoStack.length < undoStack.length + 1) { models.splice(at - 1, 1); at--; } // typed on
      }
      expectSame(everything(p), models[at], log.slice(-12).join('\n'));
      expect(sharedIds(p.state), log.slice(-12).join('\n')).toEqual([]);
      expect(p.state.history.undoStack.length, log.slice(-12).join('\n')).toBe(at);
      if (wait) expectSame(await onDisk(p), models[at], `on disk after\n${log.slice(-12).join('\n')}`);
    }
    while (at > 0) expectSame((await p.dispatch(UNDO), everything(p)), models[--at], `undo to ${at}: ${p.state.historyStep?.cmd.description} ${Object.keys(p.state.historyStep!.cmd)}`);
    while (at < models.length - 1) expectSame((await p.dispatch(REDO), everything(p)), models[++at], `redo to ${at}`);
    expectSame(await onDisk(p), models[at], 'on disk at the end');
  });
});

describe('random edits with changes from outside between them', () => {
  /** Someone else writes a level's walls: theirs (w-90…) and the material of the user's. The file read again. */
  async function outside(p: ProjectShell, r: Rnd, theirs: Map<string, string>) {
    const levelId = r.pick(['lv-1', 'lv-2', 'lv-3'])!;
    const f = p.ds.files;
    if (!f[`${levelId}/wall.csv`] || !f[`${levelId}/wall.geojson`]) return;
    const shell = await ProjectShell.open({ ...f });
    await shell.dispatch({ type: 'SET_LEVEL', levelId });
    const id = `w-${90 + r.int(5)}`, material = `m${r.int(1000)}`;
    const el: LineElement = { ...wall(shell.state, 50 + r.int(20)), id, attrs: { thickness: '0.2', material } };
    await shell.dispatch({ type: 'APPLY_PATCH', description: 'x', patches: new Map([[id, el]]) });
    theirs.set(`${levelId}:${id}`, material);
    for (const t of ['csv', 'geojson']) f[`${levelId}/wall.${t}`] = shell.ds.files[`${levelId}/wall.${t}`]!;
    const { history, lastMutation, mutationLog, floorWrites, views } = p.state;
    if (r.int(3) === 0) {
      await p.dispatch({ type: 'SET_PROJECT', model: 'm', project: await loadProject(p.ds), grids: await loadGrids(p.ds) });
    } else {
      const level = p.state.project!.levels.find(l => l.id === levelId);
      await p.dispatch({ type: 'EXTERNAL_LAYER_UPDATE', levelId, tableName: 'wall', layer: await loadLayer(p.ds, levelId, 'wall', level?.elevation, p.state.project!.types) });
    }
    // Never a step and never a save
    expect(p.state.history.undoStack).toHaveLength(history.undoStack.length);
    expect([p.state.lastMutation, p.state.mutationLog, p.state.floorWrites, p.state.views]).toEqual([lastMutation, mutationLog, floorWrites, views]);
  }

  it.each(Array.from({ length: RUNS }, (_, i) => i + 1))('run %i: undoing everything leaves theirs, and takes back all of the user\'s', { timeout: 60_000 }, async seed => {
    const r = random(seed + 7000);
    const p = await ProjectShell.open(files());
    const start = modelOf(p.state);
    const theirs = new Map<string, string>();
    for (let n = 1; n <= 50; n++) {
      const what = r.int(12);
      if (what < 2) await p.dispatch({ type: 'SET_LEVEL', levelId: r.pick(p.state.project!.levels)!.id });
      else if (what < 4) await p.dispatch(UNDO);
      else if (what < 5) await p.dispatch(REDO);
      else if (what < 7) await outside(p, r, theirs);
      else {
        const underlay = r.int(8) === 0 ? underlayEdit(p, r) : null;
        if (underlay) { await p.underlay(underlay); continue; }
        const action = randomEdit(p.state, r, n);
        // (their walls are not the user's to edit here, nor are whole levels)
        if (!action || /LEVEL/.test(action.type) || JSON.stringify(action).match(/"(lv-\d+:)?w-9\d"/)) continue;
        await p.dispatch(action);
      }
    }
    expect(sharedIds(p.state)).toEqual([]);
    while (p.state.history.undoStack.length > 0) await p.dispatch(UNDO);
    const end = modelOf(p.state);
    const elements = end.elements as Record<string, Record<string, { attrs: Record<string, string> }>>;
    const left = new Map<string, string>();
    for (const [levelId, els] of Object.entries(elements)) {
      for (const id of Object.keys(els)) if (/^w-9\d$/.test(id)) { left.set(`${levelId}:${id}`, els[id]!.attrs.material!); delete els[id]; }
    }
    expect(left).toEqual(theirs);
    expectSame(end, start);
    expect(p.underlays.getSnapshot().underlays).toEqual([]);
    while (p.state.history.redoStack.length > 0) await p.dispatch(REDO);
    expectSame(await onDisk(p), everything(p), 'on disk');
  });
});

/** Someone else, on what the files hold: a door more or moved, a wall deleted, or another wall under its id. The files read again. */
async function rewrite(p: ProjectShell, r: Rnd): Promise<string> {
  const levelId = r.pick(p.state.project!.levels)!.id, f = p.ds.files;
  if (r.int(12) === 0 && p.state.project!.levels.length > 2) { // a whole level, as an AI does it: the files only
    for (const k of Object.keys(f)) if (k.startsWith(`${levelId}/`)) delete f[k];
    f['global/level.csv'] = f['global/level.csv']!.split('\n').filter(l => !l.startsWith(`${levelId},`)).join('\n');
    await p.dispatch({ type: 'SET_PROJECT', model: 'm', project: await loadProject(p.ds), grids: await loadGrids(p.ds) });
    return `others delete ${levelId}`;
  }
  const shell = await ProjectShell.open({ ...f });
  await shell.dispatch({ type: 'SET_LEVEL', levelId });
  const of = (table: string) => [...shell.state.document!.elements.values()].filter(e => e.tableName === table) as LineElement[];
  const what = r.int(6);
  // (5: a door on a wall over several storeys, on any level it stands on)
  const w = r.pick(what === 5 ? globalLinesOnLevel(shell.state.project, levelId).filter(g => !shell.state.document!.elements.has(g.id)) : of('wall')), d = r.pick(of('door'));
  const patches = new Map<string, CanonicalElement | null>();
  if (what % 5 === 0 && w) { const id = generateId('door', takenIds(shell.state)); patches.set(id, { ...w, ...resolveHostedGeometry(w, 1.5, 0.9), id, tableName: 'door', strokeWidth: 0.08, hostId: w.id, locationParam: 1.5, attrs: { host_id: w.id, position: '1.5', width: '0.9', height: '2.1' } }); }
  else if (what === 1 && d) patches.set(d.id, { ...d, locationParam: 2, attrs: { ...d.attrs, position: '2' } });
  else if (what === 2 && w) { patches.set(w.id, null); for (const x of of('door')) if (x.hostId === w.id) patches.set(x.id, null); }
  else if (what === 3 && w) { const y = 60 + r.int(9); patches.set(w.id, { ...w, start: { x: 0, y }, end: { x: 7, y } }); }
  else if (what === 4 && w) { const dy = r.int(9) / 4; patches.set(w.id, { ...w, start: { x: w.start.x, y: w.start.y + dy }, end: { x: w.end.x, y: w.end.y + dy } }); }
  if (patches.size === 0) return '';
  await shell.dispatch({ type: 'APPLY_PATCH', description: 'x', patches });
  const tables = r.int(2) ? ['door', 'wall'] : ['wall', 'door'];
  for (const t of tables) for (const e of ['csv', 'geojson']) {
    const path = `${levelId}/${t}.${e}`, now = shell.ds.files[path];
    if (now === undefined) delete f[path]; else f[path] = now;
  }
  if (r.int(3) === 0) await p.dispatch({ type: 'SET_PROJECT', model: 'm', project: await loadProject(p.ds), grids: await loadGrids(p.ds) });
  else for (const tableName of tables) {
    const level = p.state.project!.levels.find(l => l.id === levelId);
    await p.dispatch({ type: 'EXTERNAL_LAYER_UPDATE', levelId, tableName, layer: f[`${levelId}/${tableName}.csv`] === undefined ? null : await loadLayer(p.ds, levelId, tableName, level?.elevation, p.state.project!.types) });
  }
  return `others ${levelId} ${what} ${[...patches.keys()]}`;
}

/** A wall over several storeys has lost the level it starts or ends at. */
const orphans = (s: EditorState) => globalLines(s.project).some(w => [w.attrs.base_level_id, w.attrs.top_level_id].some(id => id && !s.project!.levels.some(l => l.id === id)));

describe('random edits while others rewrite walls and doors', () => {
  it.each(Array.from({ length: RUNS }, (_, i) => i + 1))('run %i: what is shown is what a reload shows, and every door is on its wall', { timeout: 60_000 }, async seed => {
    const r = random(seed + 20000);
    const p = await ProjectShell.open(files());
    const log: string[] = [];
    for (let n = 1; n <= 50; n++) {
      const what = r.int(12);
      const step = what < 1 ? { type: 'SET_LEVEL', levelId: r.pick(p.state.project!.levels)!.id } as EditorAction : what < 4 ? UNDO : what < 5 ? REDO : what < 8 ? null : randomEdit(p.state, r, n);
      if (step) { await p.dispatch(step); log.push(JSON.stringify(step, (k, v) => (k === 'types' ? '…' : v)).slice(0, 260)); }
      else if (what < 8) log.push(await rewrite(p, r));
      else continue;
      const shown = everything(p), at = log.slice(-10).join('\n');
      expectSame(await onDisk(p), shown, at);
      // (others may delete the level a wall over several storeys starts or ends at)
      if (orphans(p.state)) continue;
      for (const l of p.state.project!.levels) {
        const there = levelElements(p.state, l.id), hosts = withGlobalHosts(p.state.project, l.id, there);
        for (const d of there.values()) if (d.tableName === 'door') expect(hosts.has(d.hostId ?? ''), `${l.id}/${d.id} on ${d.hostId}\n${at}`).toBe(true);
      }
    }
  });

  it.each(Array.from({ length: RUNS }, (_, i) => i + 1))('run %i: redo puts back what undo took away, and undo again takes away that', { timeout: 60_000 }, async seed => {
    const r = random(seed + 40000);
    const p = await ProjectShell.open(files());
    const log: string[] = [];
    for (let n = 1; n <= 40; n++) {
      if (r.int(4) === 0) log.push(await rewrite(p, r));
      else if (r.int(8) === 0) { const levelId = r.pick(p.state.project!.levels)!.id; await p.dispatch({ type: 'SET_LEVEL', levelId }); log.push(`level ${levelId}`); }
      // (a level that holds something is not deleted again once others have changed the model)
      else { const step = randomEdit(p.state, r, n); if (step && step.type !== 'REMOVE_LEVEL') { await p.dispatch(step); log.push(JSON.stringify(step, (k, v) => (k === 'types' ? '…' : v)).slice(0, 260)); } }
      if (r.int(5) > 0 || orphans(p.state)) continue;
      const { undoStack, redoStack } = p.state.history;
      if (redoStack.length > 0) await p.dispatch(...redoStack.map(() => REDO));
      const states = [everything(p)], label: string[] = [];
      for (let i = Math.min(r.int(4) + 1, undoStack.length); i > 0; i--) {
        const had = p.state.history.redoStack.length, { cmd } = (await p.dispatch(UNDO)).historyStep!;
        label.push(`${cmd.description} ${Object.keys(cmd)}`);
        // (nothing of it was there to be undone)
        if (p.state.history.redoStack.length === had) expectSame(everything(p), states.at(-1), `undo of nothing\n${label.at(-1)}\n${log.slice(-10).join('\n')}`);
        else states.push(everything(p));
      }
      const at = () => `${label.join('\n')}\n${log.slice(-10).join('\n')}`;
      for (let i = states.length - 2; i >= 0; i--) expectSame((await p.dispatch(REDO), everything(p)), states[i], `redo to ${i} of ${states.length - 1}\n${at()}`);
      for (let i = 1; i < states.length; i++) expectSame((await p.dispatch(UNDO), everything(p)), states[i], `undone again to ${i}\n${at()}`);
      expectSame(await onDisk(p), everything(p), at());
    }
  });
});
