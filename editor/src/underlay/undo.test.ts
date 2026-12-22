// Scale and delete of an underlay are steps of the editor's undo history.
import { describe, it, expect } from 'vitest';
import '../elements/registerAll.ts';
import { load } from '../test/annotationFixture.ts';
import { rootReducer } from '../state/EditorContext.tsx';
import type { EditorAction } from '../state/editorTypes.ts';
import { createMemoryDataSource } from '../dataSources/memory.ts';
import { localToWorld } from './transform.ts';
import { UnderlayStore } from './store.ts';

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
  const u = await store.importFile(new File([DXF], 'plan.dxf'));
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
    const next = await s.store.importFile(new File([DXF], 'plan.dxf'));
    expect(next.id).not.toBe(s.u.id);
    expect(next.file).not.toBe(s.u.file);
  });
});
