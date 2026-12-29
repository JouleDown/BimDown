// Scale and delete of an underlay are steps of the editor's undo history.
import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import '../elements/registerAll.ts';
import { load } from '../test/annotationFixture.ts';
import { rootReducer } from '../state/EditorContext.tsx';
import type { EditorAction } from '../state/editorTypes.ts';
import { createMemoryDataSource } from '../dataSources/memory.ts';
import { localToWorld } from './transform.ts';
import { UnderlayStore } from './store.ts';
import { clearNotice, currentNotice } from '../state/modifyUi.ts';
import { queuedDataSource } from '../utils/saveQueue.ts';

const tick = () => new Promise(r => setTimeout(r, 0));
/** A 1000-unit line and little else, in millimetres. */
const DXF = ['0', 'SECTION', '2', 'HEADER', '9', '$INSUNITS', '70', '4', '0', 'ENDSEC', '0', 'SECTION', '2', 'ENTITIES',
  '0', 'LINE', '8', '0', '10', '0', '20', '0', '11', '1000', '21', '0',
  '0', 'LINE', '8', '0', '10', '0', '20', '0', '11', '0', '21', '500', '0', 'ENDSEC', '0', 'EOF'].join('\n');

/** Store + reducer wired as UnderlayProvider does. */
async function setup() {
  const mem = createMemoryDataSource(new Map([['global/level.csv', 'id,number,name,elevation\nlv-1,1,L1,0\n']]));
  const store = new UnderlayStore(mem.dataSource);
  let fits = 0;
  store.setLevel('lv-1');
  store.setViewport(() => ({ minX: 0, minY: 0, maxX: 20, maxY: 20 }), () => { fits++; });
  let { state } = await load();
  let seen = 0;
  const dispatch = (action: EditorAction) => {
    state = rootReducer(state, action);
    for (const e of state.underlayReplay?.edits ?? []) if (e.seq > seen) { seen = e.seq; store.replay(e); }
  };
  store.setOnEdit((edit, mergeKey) => dispatch({ type: 'RECORD_UNDERLAY_EDIT', edit, mergeKey }));
  const u = (await store.importFile(new File([DXF], 'plan.dxf')))!;
  const row = () => store.getSnapshot().underlays[0];
  const scaleTo = (metres: number) => {
    store.startMode('calibrate', u.id);
    store.click(localToWorld(row(), { x: 0, y: 0 }));
    store.click(localToWorld(row(), { x: 1000, y: 0 }));
    store.applyCalibration(metres);
  };
  return { mem, store, dispatch, u, row, scaleTo, state: () => state, fits: () => fits };
}

describe('underlay undo', () => {
  it('undoes and redoes a wrong scale, bringing the drawing into view each time', async () => {
    const s = await setup();
    s.scaleTo(12000);
    expect(s.row().scale).toBeCloseTo(12);
    expect(s.fits()).toBe(1);
    const b = s.store.visibleBounds()!;
    expect(b.maxX - b.minX).toBeCloseTo(12000);

    s.dispatch({ type: 'UNDO' });
    expect(s.row()).toEqual(s.u);
    expect(s.fits()).toBe(2);
    s.dispatch({ type: 'REDO' });
    expect(s.row().scale).toBeCloseTo(12);
  });

  it('what undo found gone, redo does not bring back', async () => {
    const s = await setup();
    s.store.setOnEdit(null);
    s.store.remove(s.u.id); // (someone else)
    s.dispatch({ type: 'UNDO' });
    for (let i = 0; i < 2; i++) { s.dispatch({ type: 'REDO' }); expect(s.row()).toBeUndefined(); s.dispatch({ type: 'UNDO' }); }
  });

  it('dragged by hand: the whole of it, or a corner about the one opposite, each one step', async () => {
    const s = await setup();
    const at = (x: number, y: number) => localToWorld(s.row(), { x, y });
    // (just imported: it can be dragged)
    const from = at(500, 250), grab = s.store.grabAt(from, 0.01)!;
    s.store.dragTo(grab, { x: from.x + 2, y: from.y + 1 });
    expect(s.row()).toEqual(s.u); // only shown there
    expect(s.store.displayed(s.row()).x).toBeCloseTo(s.u.x + 2);
    s.store.dragEnd(false);
    expect(s.store.displayed(s.row())).toEqual(s.u);
    s.store.dragTo(grab, { x: from.x + 2, y: from.y + 1 });
    s.store.dragEnd(true);
    expect([s.row().x, s.row().y]).toEqual([s.u.x + 2, s.u.y + 1].map(v => expect.closeTo(v)));

    const far = at(0, 0), corner = at(1000, 500);
    s.store.dragTo(s.store.grabAt(corner, 0.01)!, { x: far.x + (corner.x - far.x) * 3, y: far.y + (corner.y - far.y) * 3 });
    s.store.dragEnd(true);
    expect(s.row().scale).toBeCloseTo(s.u.scale * 3);
    expect(at(0, 0).x).toBeCloseTo(far.x);
    s.dispatch({ type: 'UNDO' });
    s.dispatch({ type: 'UNDO' });
    expect(s.row()).toEqual(s.u);
  });

  it('is not dragged outside its outline, locked, or once something else is worked on', async () => {
    const s = await setup();
    const p = localToWorld(s.row(), { x: 500, y: 250 });
    expect(s.store.grabAt(localToWorld(s.row(), { x: 500, y: 700 }), 0.01)).toBeNull();
    s.store.letGo();
    expect(s.store.grabAt(p, 0.01)).toBeNull();
    s.store.select(s.u.id);
    expect(s.store.grabAt(p, 0.01)).not.toBeNull();
    s.store.change(s.u.id, { locked: true });
    expect(s.store.grabAt(p, 0.01)).toBeNull();
  });

  it('of its opacity leaves the place someone else has given it', async () => {
    const s = await setup();
    s.store.change(s.u.id, { opacity: 0.3 });
    const path = 'global/underlay.csv';
    s.store.flush();
    await tick();
    const [head, row] = (await s.mem.dataSource.fetchText(path))!.trimEnd().split('\n'), cells = row!.split(',');
    cells[head!.split(',').indexOf('x')] = '25';
    await s.mem.dataSource.saveFile(path, `${head}\n${cells.join(',')}\n`);
    await s.store.load();
    expect([s.row().x, s.row().opacity]).toEqual([25, 0.3]);
    s.dispatch({ type: 'UNDO' });
    expect([s.row().x, s.row().opacity]).toEqual([25, s.u.opacity]);
  });

  it('of an import they moved says each time that it stays', async () => {
    const s = await setup();
    s.store.update(s.u.id, { x: s.u.x + 5 }); // (someone else)
    for (let i = 0; i < 3; i++) {
      clearNotice();
      s.dispatch({ type: 'UNDO' });
      expect([s.row().x, currentNotice()]).toEqual([s.u.x + 5, 'notice.othersKept']);
      clearNotice();
      s.dispatch({ type: 'REDO' });
      expect(currentNotice()).toBeNull();
    }
  });

  it('of an import leaves the drawing of someone else that took its id', async () => {
    const s = await setup();
    s.store.change(s.u.id, { opacity: 0.3 });
    s.store.flush();
    await tick();
    const path = 'global/underlay.csv', csv = (await s.mem.dataSource.fetchText(path))!;
    await s.mem.dataSource.saveFile(path, csv.replaceAll('plan', 'theirs'));
    await s.store.load();
    const theirs = s.row();
    expect(theirs.file).toMatch(/theirs/);
    s.dispatch({ type: 'UNDO' });
    s.dispatch({ type: 'UNDO' });
    expect(s.store.getSnapshot().underlays).toEqual([theirs]);
    expect(currentNotice()).toBe('notice.othersKept');
  });

  it('says so when a deleted one cannot come back', async () => {
    const s = await setup();
    s.store.flush();
    await tick();
    const path = 'global/underlay.csv', csv = (await s.mem.dataSource.fetchText(path))!;
    s.store.remove(s.u.id);
    await tick();
    await s.mem.dataSource.saveFile(path, csv.replaceAll('plan', 'theirs'));
    await s.store.load();
    s.dispatch({ type: 'UNDO' });
    expect([s.store.getSnapshot().underlays.map(u => u.name), currentNotice()]).toEqual([['theirs'], 'notice.underlayNotBack']);
  });

  it('an import is the step before what is done to it while it is still being written', async () => {
    const mem = createMemoryDataSource(new Map([['global/level.csv', 'id,number,name,elevation\nlv-1,1,L1,0\n']]));
    const steps: string[] = [];
    const store = new UnderlayStore({ ...mem.dataSource, saveFile: async (p, c) => { await new Promise(r => setTimeout(r, 100)); return mem.dataSource.saveFile(p, c); } });
    store.setLevel('lv-1');
    store.setOnEdit(e => steps.push(e.before ? 'change' : 'import'));
    const done = store.importFile(new File([DXF], 'plan.dxf'));
    while (store.getSnapshot().underlays.length === 0) await tick();
    await tick();
    store.change(store.getSnapshot().underlays[0]!.id, { opacity: 0.2 });
    await done;
    expect(steps).toEqual(['import', 'change']);
  });

  it('keeps one order with model edits', async () => {
    const s = await setup();
    s.scaleTo(2);
    s.dispatch({ type: 'UPDATE_ATTRS', id: 'lv-1:w-1', attrs: { material: 'brick' } });
    s.dispatch({ type: 'UNDO' });
    expect(s.row().scale).toBeCloseTo(0.002);
    expect(s.state().document!.elements.get('w-1')!.attrs.material).not.toBe('brick');
    s.dispatch({ type: 'UNDO' });
    expect(s.row().scale).toBeCloseTo(0.001);
  });

  it('undo of a delete restores the row, its scale and the file', async () => {
    const s = await setup();
    s.scaleTo(2);
    const scaled = s.row();
    s.store.remove(s.u.id);
    await tick();
    expect(s.mem.getFiles().has(s.u.file)).toBe(false);

    s.dispatch({ type: 'UNDO' });
    s.store.flush();
    await tick();
    expect(s.row()).toEqual(scaled);
    expect(new TextDecoder().decode(s.mem.getFiles().get(s.u.file) as ArrayBuffer)).toBe(DXF);
    expect(s.mem.getFiles().get('global/underlay.csv')).toContain(s.u.file);

    s.dispatch({ type: 'REDO' });
    await tick();
    expect(s.store.getSnapshot().underlays).toEqual([]);
    expect(s.mem.getFiles().has(s.u.file)).toBe(false);
  });

  it('undo right after the delete, before the file is gone, keeps the file', async () => {
    const s = await setup();
    s.store.remove(s.u.id);
    s.dispatch({ type: 'UNDO' });
    await tick();
    expect(s.mem.getFiles().has(s.u.file)).toBe(true);
  });

  it('a new import never takes the id or file of a deleted underlay', async () => {
    const s = await setup();
    s.store.remove(s.u.id);
    await tick();
    const next = (await s.store.importFile(new File([DXF], 'plan.dxf')))!;
    expect(next.id).not.toBe(s.u.id);
    expect(next.file).not.toBe(s.u.file);
  });
});

describe('every change of an underlay is a step', () => {
  it('an import: undo takes the underlay away with its file, not the last wall; redo brings both back', async () => {
    const s = await setup();
    const walls = s.state().document!.elements.size;
    expect(s.state().history.undoStack).toHaveLength(1);
    s.dispatch({ type: 'UNDO' });
    await tick();
    expect([s.store.getSnapshot().underlays, s.state().document!.elements.size, s.mem.getFiles().has(s.u.file), s.mem.getFiles().has('global/underlay.csv')]).toEqual([[], walls, false, false]);
    s.dispatch({ type: 'REDO' });
    s.store.flush();
    await tick();
    expect([s.row(), s.mem.getFiles().has(s.u.file)]).toEqual([s.u, true]);
  });

  it('what the panel sets: one step each, one for a whole drag of the slider, none for no change', async () => {
    const s = await setup();
    s.store.change(s.u.id, { locked: true });
    s.store.change(s.u.id, { visible: false });
    for (const opacity of [0.5, 0.4, 0.3]) s.store.change(s.u.id, { opacity }, 'opacity:1');
    s.store.change(s.u.id, { opacity: 0.2 }, 'opacity:2');
    s.store.change(s.u.id, { opacity: 0.2 });
    expect(s.state().history.undoStack).toHaveLength(5);
    const seen = [];
    for (let i = 0; i < 4; i++) { s.dispatch({ type: 'UNDO' }); const { locked, visible, opacity } = s.row(); seen.push([locked, visible, opacity]); }
    expect(seen).toEqual([[true, false, 0.3], [true, false, 0.8], [true, true, 0.8], [false, true, 0.8]]);
    for (let i = 0; i < 4; i++) s.dispatch({ type: 'REDO' });
    expect(s.row()).toEqual({ ...s.u, locked: true, visible: false, opacity: 0.2 });
  });
});

describe('underlay rows and files that could not be read or written', () => {
  beforeEach(() => { vi.spyOn(console, 'error').mockImplementation(() => {}); });
  afterEach(() => { vi.restoreAllMocks(); });
  const LEVELS = new Map([['global/level.csv', 'id,number,name,elevation\nlv-1,1,L1,0\n']]);

  it('a file that could not be put back after an undone delete is tried again', async () => {
    const mem = createMemoryDataSource(LEVELS);
    let offline = false;
    const store = new UnderlayStore({ ...mem.dataSource, saveBinary: async (p, d) => {
      if (offline) throw new Error('offline');
      return mem.dataSource.saveBinary!(p, d);
    } });
    store.setLevel('lv-1');
    const u = (await store.importFile(new File([DXF], 'plan.dxf')))!;
    store.remove(u.id);
    await tick();
    offline = true;
    store.replay({ before: null, after: u });
    await tick();
    expect(mem.getFiles().has(u.file)).toBe(false);
    offline = false;
    await vi.waitFor(() => expect(mem.getFiles().has(u.file)).toBe(true), 2000);
  });

  it('a reload keeps an edit not written yet, and what is shown when the file can\'t be read, and reads it again', async () => {
    const mem = createMemoryDataSource(LEVELS);
    let offline = false;
    const store = new UnderlayStore({ ...mem.dataSource, fetchText: async p => {
      if (offline) throw new Error('offline');
      return mem.dataSource.fetchText(p);
    } });
    store.setLevel('lv-1');
    const u = (await store.importFile(new File([DXF], 'plan.dxf')))!;
    store.update(u.id, { opacity: 0.3 });
    await store.load();
    expect(store.getSnapshot().underlays[0]!.opacity).toBe(0.3);
    await vi.waitFor(() => expect(mem.getFiles().get('global/underlay.csv')).toContain('0.3'), 2000);
    offline = true;
    await mem.dataSource.saveFile('global/underlay.csv', 'id,name,level_id,file,page,x,y,rotation,scale\n');
    await store.load();
    expect(store.getSnapshot().underlays).toHaveLength(1);
    offline = false;
    await vi.waitFor(() => expect(store.getSnapshot().underlays).toEqual([]), 2000);
  });

  it('an import undone at the same time as its level does not come back with the level', async () => {
    const store = new UnderlayStore(createMemoryDataSource(LEVELS).dataSource);
    store.setLevel('lv-1');
    const u = (await store.importFile(new File([DXF], 'plan.dxf')))!;
    const names = () => store.getSnapshot().underlays.map(x => x.name);
    store.pruneLevels(new Set(['lv-2']));
    store.replay({ before: u, after: { ...u, name: 'renamed' } });
    store.pruneLevels(new Set(['lv-1', 'lv-2']));
    expect(names()).toEqual(['renamed']);
    store.pruneLevels(new Set(['lv-2']));
    store.replay({ before: u, after: null });
    store.pruneLevels(new Set(['lv-1', 'lv-2']));
    expect(names()).toEqual([]);
  });

  it('a file delete that failed once is not repeated over the file undo put back', async () => {
    const mem = createMemoryDataSource(LEVELS);
    let fails = 1;
    const store = new UnderlayStore(queuedDataSource({ ...mem.dataSource, deleteFile: async p => {
      if (p.startsWith('underlays/') && fails-- > 0) throw new Error('offline');
      return mem.dataSource.deleteFile!(p);
    } }));
    store.setLevel('lv-1');
    const u = (await store.importFile(new File([DXF], 'plan.dxf')))!;
    store.remove(u.id);
    await new Promise(r => setTimeout(r, 50));
    store.replay({ before: null, after: u });
    await new Promise(r => setTimeout(r, 1500));
    expect(mem.getFiles().has(u.file)).toBe(true);
  });
});

describe('an underlay whose file is missing', () => {
  const CSV = 'id,name,level_id,file,page,x,y,rotation,scale\nul-1,plan,lv-1,underlays/plan.dxf,1,3,4,30,0.002\n';
  const open = async (ds = createMemoryDataSource(new Map([['global/underlay.csv', CSV]]))) => {
    const store = new UnderlayStore(ds.dataSource);
    store.setLevel('lv-1');
    await store.load();
    await tick();
    return { ds, store, asset: () => store.getSnapshot().assets.get('underlays/plan.dxf') };
  };

  it('says so, and takes the file again without moving the drawing', async () => {
    const { ds, store, asset } = await open();
    expect(asset()).toMatchObject({ status: 'error', missing: true });
    const row = store.getSnapshot().underlays[0];
    await store.replaceFile('ul-1', new File([DXF], 'Plan of mine.DXF'));
    expect(asset()).toMatchObject({ status: 'ready', kind: 'dxf' });
    expect(store.getSnapshot().underlays).toEqual([row]);
    expect(new TextDecoder().decode(ds.getFiles().get('underlays/plan.dxf') as ArrayBuffer)).toBe(DXF);
  });

  it('refuses another kind of file and one it cannot read, storing nothing', async () => {
    const { ds, store } = await open();
    await expect(store.replaceFile('ul-1', new File(['x'], 'plan.png'))).rejects.toMatchObject({ reason: 'other_kind' });
    await expect(store.replaceFile('ul-1', new File(['x'], 'plan.dxf'))).rejects.toMatchObject({ reason: 'damaged' });
    expect([...ds.getFiles().keys()]).toEqual(['global/underlay.csv']);
  });

  it('is not claimed when the file is there but the read failed', async () => {
    const ds = createMemoryDataSource(new Map([['global/underlay.csv', CSV], ['underlays/plan.dxf', DXF]]));
    ds.dataSource.fetchBinary = async () => null;
    expect((await open(ds)).asset()).toMatchObject({ status: 'error', missing: false });
  });
});
