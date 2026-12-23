// A PDF is imported once: its scale read or asked, its pages put on levels, and they stay together.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import '../elements/registerAll.ts';
import { load } from '../test/annotationFixture.ts';
import { rootReducer } from '../state/EditorContext.tsx';
import type { EditorAction } from '../state/editorTypes.ts';
import { createMemoryDataSource } from '../dataSources/memory.ts';
import { parseUnderlayCsv } from './csv.ts';
import { ratioOfScale } from './pdfScale.ts';
import { UnderlayStore } from './store.ts';

const A3 = { width: 1190.55, height: 841.89 };
const doc = vi.hoisted(() => ({ ratios: [] as (number | null)[] }));
vi.mock('./pdf.ts', () => ({
  readPdfPages: async () => doc.ratios.map((ratio, i) => ({ page: i + 1, ...A3, ratio })),
  renderPdfPage: async (_: ArrayBuffer, page: number) => ({ url: `page-${page}`, ...A3, pageCount: doc.ratios.length }),
}));

async function setup() {
  const mem = createMemoryDataSource(new Map([['global/level.csv', 'id,number,name,elevation\nlv-1,1,L1,0\nlv-2,2,L2,3\n']]));
  const store = new UnderlayStore(mem.dataSource);
  store.setLevel('lv-1');
  let { state } = await load();
  let seen = 0;
  const dispatch = (action: EditorAction) => {
    state = rootReducer(state, action);
    for (const e of state.underlayReplay?.edits ?? []) if (e.seq > seen) { seen = e.seq; store.replay(e); }
  };
  store.setOnEdit((edit, mergeKey) => dispatch({ type: 'RECORD_UNDERLAY_EDIT', edit, mergeKey }));
  const start = async () => {
    const done = store.importFile(new File(['%PDF'], 'Set A.pdf'));
    for (let i = 0; i < 20 && !store.getSnapshot().pdf; i++) await new Promise(r => setTimeout(r, 0));
    return { done, asked: store.getSnapshot().pdf };
  };
  const rows = () => store.getSnapshot().underlays;
  return { mem, store, dispatch, start, rows };
}

const placeOf = ({ x, y, rotation, scale }: { x: number; y: number; rotation: number; scale: number }) => ({ x, y, rotation, scale });
beforeEach(() => { doc.ratios = [null]; });

describe('PDF import (100, 101)', () => {
  it('one page with its scale on it comes in at that scale, without a question', async () => {
    doc.ratios = [100];
    const { start, rows } = await setup();
    const { done, asked } = await start();
    expect(asked).toBeFalsy();
    await done;
    expect(ratioOfScale(rows()[0].scale, 1)).toBeCloseTo(100, 9);
    expect(rows()[0].scale * A3.width).toBeCloseTo(42, 1); // A3 is 420 mm wide
  });

  it('asks when the page does not say, and cancelling leaves nothing behind', async () => {
    const { mem, store, start, rows } = await setup();
    const { done, asked } = await start();
    expect(asked?.pages).toHaveLength(1);
    store.choosePdf(null);
    expect(await done).toBeNull();
    expect(rows()).toEqual([]);
    expect([...mem.getFiles().keys()].some(f => f.startsWith('underlays/'))).toBe(false);
    expect(store.getSnapshot().importing).toBe(false);
  });

  it('measuring instead starts the two-point tool on the new underlay', async () => {
    const { store, start, rows } = await setup();
    const { done } = await start();
    store.choosePdf({ ratio: null, measure: true, pages: [{ page: 1, levelId: 'lv-1' }] });
    await done;
    expect(store.getSnapshot().mode).toMatchObject({ kind: 'calibrate', id: rows()[0].id });
  });

  const three = async () => {
    doc.ratios = [null, 100, 100];
    const s = await setup();
    const { done } = await s.start();
    s.store.choosePdf({ ratio: 100, pages: [{ page: 2, levelId: 'lv-1' }, { page: 3, levelId: 'lv-2' }] });
    await done;
    return s;
  };

  it('stores the file once, with a page on each level at the same place', async () => {
    const { mem, rows } = await three();
    expect(rows().map(u => [u.page, u.levelId, u.name])).toEqual([[2, 'lv-1', 'Set A p.2'], [3, 'lv-2', 'Set A p.3']]);
    expect(new Set(rows().map(u => u.file)).size).toBe(1);
    expect(placeOf(rows()[0])).toEqual(placeOf(rows()[1]));
    expect([...mem.getFiles().keys()].filter(f => f.startsWith('underlays/'))).toHaveLength(1);
    expect(parseUnderlayCsv(new TextDecoder().decode(await new Response(mem.getFiles().get('global/underlay.csv') as BodyInit).arrayBuffer()))).toHaveLength(2);
  });

  it('moving, turning or scaling one page takes the others along, as one undo step', async () => {
    const { store, dispatch, rows } = await three();
    const was = rows().map(placeOf);
    store.startMode('move', rows()[0].id);
    store.click({ x: 0, y: 0 }); store.click({ x: 3, y: 1 });
    expect(placeOf(rows()[1])).toEqual(placeOf(rows()[0]));
    expect(rows()[1].x).toBeCloseTo(was[1].x + 3, 9);
    store.setRatio(rows()[0].id, 50);
    expect(ratioOfScale(rows()[1].scale, 1)).toBeCloseTo(50, 9);
    dispatch({ type: 'UNDO' }); dispatch({ type: 'UNDO' });
    expect(rows().map(placeOf)).toEqual(was);
    dispatch({ type: 'REDO' });
    expect(rows()[1].x).toBeCloseTo(was[1].x + 3, 9);
  });

  it('one import is one step, whatever the number of pages and levels', async () => {
    const { mem, store, dispatch, rows } = await three();
    const was = rows();
    const files = () => [...mem.getFiles().keys()].filter(f => f.includes('underlay'));
    const settle = async () => { store.flush(); await new Promise(r => setTimeout(r, 5)); };
    for (let i = 0; i < 2; i++) {
      dispatch({ type: 'UNDO' }); await settle();
      expect([rows(), files()]).toEqual([[], []]);
      dispatch({ type: 'REDO' }); await settle();
      expect(new Set(rows())).toEqual(new Set(was));
      expect(files()).toHaveLength(2);
    }
  });

  it('pages added later are one step, and the first stays', async () => {
    const { mem, store, dispatch, rows } = await three();
    const was = rows();
    const added = store.addPages(was[0].id);
    await vi.waitFor(() => expect(store.getSnapshot().pdf?.of).toBeTruthy());
    store.choosePdf({ ratio: null, pages: [{ page: 1, levelId: 'lv-1' }, { page: 2, levelId: 'lv-2' }] });
    await added;
    const all = rows();
    expect(all).toHaveLength(4);
    dispatch({ type: 'UNDO' });
    await new Promise(r => setTimeout(r, 5));
    expect(rows()).toEqual(was);
    expect(mem.getFiles().has(was[0].file)).toBe(true);
    dispatch({ type: 'REDO' });
    expect(new Set(rows())).toEqual(new Set(all));
  });

  it('a locked page, or one moved on its own, stays', async () => {
    const { store, rows } = await three();
    const [a, b] = rows();
    store.setAlone(a.id, true);
    store.startMode('move', a.id);
    store.click({ x: 0, y: 0 }); store.click({ x: 3, y: 0 });
    expect(placeOf(rows()[1])).toEqual(placeOf(b));
    expect(store.pagesWith(a.id)).toEqual([]);
  });

  it('another page can be added later, at the place and scale of the first', async () => {
    const { store, start, rows } = await setup();
    doc.ratios = [100, 100];
    const { done } = await start();
    store.choosePdf({ ratio: 100, pages: [{ page: 1, levelId: 'lv-1' }] });
    await done;
    store.update(rows()[0].id, { x: 7, locked: true });
    const added = store.addPages(rows()[0].id);
    await vi.waitFor(() => expect(store.getSnapshot().pdf?.of).toBeTruthy());
    store.choosePdf({ ratio: null, pages: [{ page: 2, levelId: 'lv-2' }] });
    await added;
    expect(rows()[1]).toMatchObject({ page: 2, levelId: 'lv-2', x: 7, locked: false, name: 'Set A p.2' });
  });
});
