import { beforeEach, describe, expect, it } from 'vitest';
import { createHarness } from '../test/authorHarness.ts';
import { STARTER_KEY_ATTR } from '../elements/equipment.tsx';
import type { EditorState } from '../state/editorTypes.ts';
import type { PointElement, SpatialLineElement } from '../model/elements.ts';
import { checkDocument } from './mepModel.ts';

type H = ReturnType<typeof createHarness>;
const els = (s: EditorState, table: string) => [...s.document!.elements.values()].filter(e => e.tableName === table);
const ducts = (s: EditorState) => els(s, 'duct') as SpatialLineElement[];
const broken = (s: EditorState) => checkDocument(s.document!.elements).filter(p => ['port_far', 'node_far', 'dangling_ref', 'dangling_port', 'orphan_fitting', 'duplicate_segment'].includes(p.code) || p.code === 'open_end').map(p => p.message);
/** Along one axis in plan, level or upright. */
const square = (d: SpatialLineElement) => [d.start.x - d.end.x, d.start.y - d.end.y, d.startZ - d.endZ].filter(v => Math.abs(v) > 1e-6).length <= 1;
const move = (h: H, id: string, dx: number, dy: number, preview?: 'total') => h.dispatch({ type: 'MOVE_ELEMENTS', ids: [id], dx, dy, ...(preview ? { preview } : {}) });

const SIZE = { system_type: 'SA', size_x: '0.4', size_y: '0.25', shape: 'rect' };

let h: H;
beforeEach(() => { h = createHarness(); });

/** An FCU at the origin, its supply (at -0.5, 0) to the left and then up into a trunk along y = 6. */
function branch() {
  h.pick('duct', { ...SIZE, start_z: '2.95' });
  h.click(-10, 6); h.click(4, 6); h.done();
  h.pick('equipment', { [STARTER_KEY_ATTR]: 'fcu_chw_2pipe' });
  h.click(0, 0); h.done();
  h.pick('duct', { ...SIZE, start_z: '2.95' });
  h.click(-0.5, 0); h.click(-4, 0); h.click(-4, 6); h.done();
  return els(h.state, 'equipment')[0] as PointElement;
}

describe('runs of a moved device', () => {
  it('across the run its bend slides; along it the run gets longer', () => {
    const fcu = branch(), n = ducts(h.state).length, before = broken(h.state);
    expect(ducts(h.state).every(square)).toBe(true);
    move(h, fcu.id, 1, -1.5);
    expect(ducts(h.state)).toHaveLength(n);
    expect(ducts(h.state).every(square)).toBe(true);
    expect(broken(h.state)).toEqual(before);
    const own = ducts(h.state).find(d => d.attrs.from?.startsWith(`${fcu.id}:`))!;
    expect(own.start.x).toBeCloseTo(0.5, 6);
    expect(own.start.y).toBeCloseTo(-1.5, 6);
    expect(own.end.x).toBeCloseTo(-4, 6);
  });

  it('an imported run that names its two ends the wrong way round moves as any other', () => {
    const fcu = branch(), long = ducts(h.state).find(d => Math.abs(d.start.x + 4) < 1e-6 && Math.abs(d.end.x + 4) < 1e-6)!;
    h.dispatch({ type: 'UPDATE_ATTRS', id: long.id, attrs: { from: long.attrs.to, to: long.attrs.from } });
    const n = ducts(h.state).length;
    move(h, fcu.id, 0.5, -1.5);
    expect(ducts(h.state)).toHaveLength(n);
    expect(ducts(h.state).every(square)).toBe(true);
    const now = ducts(h.state).find(d => d.id === long.id)!;
    expect([now.start.y, now.end.y].sort((a, b) => a - b)).toEqual([-1.5, 6]);
    expect(broken(h.state).filter(m => m.includes(long.id))).toEqual([]);
  });

  it('a drag shows what letting go leaves, and one undo takes it back', () => {
    const fcu = branch(), was = h.state.document!.elements;
    move(h, fcu.id, 0, -1, 'total');
    move(h, fcu.id, 0.5, -2, 'total');
    const shown = ducts(h.state).map(d => [d.id, d.start, d.end]);
    h.dispatch({ type: 'COMMIT_PREVIEW', description: 'Move elements' });
    expect(ducts(h.state).map(d => [d.id, d.start, d.end])).toEqual(shown);
    h.dispatch({ type: 'UNDO' });
    expect([...h.state.document!.elements.keys()].sort()).toEqual([...was.keys()].sort());
    for (const d of ducts(h.state)) expect(d).toEqual(was.get(d.id));
  });

  it('a drag right over the place where a jog closes, and on, loses nothing', () => {
    for (const end of ['on', 'back', 'cancelled']) {
      h = createHarness();
      const fcu = between();
      move(h, fcu.id, 0, 2);
      const was = h.state.document!.elements, steps = h.state.history.undoStack.length;
      move(h, fcu.id, 0, -1, 'total');
      move(h, fcu.id, 0, -2, 'total');
      expect(h.state.document!.elements.size).toBeLessThan(was.size);
      if (end !== 'cancelled') move(h, fcu.id, 0, end === 'on' ? -3 : 1, 'total');
      h.dispatch(end === 'cancelled' ? { type: 'CANCEL_PREVIEW' } : { type: 'COMMIT_PREVIEW', description: 'Move elements' });
      expect([...h.state.document!.elements.keys()].sort()).toEqual([...was.keys()].sort());
      expect(broken(h.state)).toEqual([]);
      if (end === 'cancelled') { expect(h.state.history.undoStack.length).toBe(steps); continue; }
      h.dispatch({ type: 'UNDO' });
      for (const [id, el] of was) expect(h.state.document!.elements.get(id)).toEqual(el);
    }
  });

  it('let go where a jog closes: one step, and undo brings its pieces back', () => {
    const fcu = between();
    move(h, fcu.id, 0, 2);
    const was = h.state.document!.elements;
    move(h, fcu.id, 0, -2, 'total');
    h.dispatch({ type: 'COMMIT_PREVIEW', description: 'Move elements' });
    expect(ducts(h.state).filter(d => d.attrs.system_type === 'SA')).toHaveLength(1);
    const gone = [...was.keys()].filter(id => !h.state.document!.elements.has(id));
    expect(gone).toHaveLength(4);
    for (const id of gone) expect(h.state.lastMutation!.keys.some(k => k.startsWith(was.get(id)!.tableName) || k.includes(was.get(id)!.tableName))).toBe(true);
    h.dispatch({ type: 'UNDO' });
    for (const [id, el] of was) expect(h.state.document!.elements.get(id)).toEqual(el);
  });

  /** Two FCUs facing each other, one duct between them. */
  function between(gap = 6) {
    h.pick('equipment', { [STARTER_KEY_ATTR]: 'fcu_chw_2pipe' });
    h.click(0, 0); h.click(-gap - 1, 0); h.done();
    h.pick('duct', { ...SIZE, start_z: '2.95' });
    h.click(-0.5, 0); h.click(-gap - 0.5, 0); h.done();
    return els(h.state, 'equipment')[0] as PointElement;
  }
  const middle = () => ducts(h.state).filter(d => !d.attrs.from?.includes(':') && !d.attrs.to?.includes(':'));

  it('between two devices the run gets an offset', () => {
    const fcu = between(), before = broken(h.state), n = ducts(h.state).length;
    move(h, fcu.id, 0, 2);
    expect(ducts(h.state)).toHaveLength(n + 2);
    expect(ducts(h.state).every(square)).toBe(true);
    expect(broken(h.state)).toEqual(before);
    h.dispatch({ type: 'UNDO' });
    expect(ducts(h.state)).toHaveLength(n);
  });

  it('a small offset is no notch: the run is stretched to the device', () => {
    const fcu = between(), n = ducts(h.state).length, before = broken(h.state);
    move(h, fcu.id, 0, 0.2);
    expect(ducts(h.state)).toHaveLength(n);
    expect(broken(h.state)).toEqual(before);
  });

  it('a jog closes when the device is in line again, but only runs with the same data become one', () => {
    for (const data of [{}, { number: 'D-7' }, { insulation_thickness: '0.05' }, { material: 'copper' }] as Record<string, string>[]) {
      h = createHarness();
      const fcu = between();
      move(h, fcu.id, 0, 2);
      const far = ducts(h.state).find(d => [d.start.x, d.end.x].some(x => x < -6))!;
      h.dispatch({ type: 'UPDATE_ATTRS', id: far.id, attrs: data });
      move(h, fcu.id, 0, -2);
      const own = ducts(h.state).filter(d => d.attrs.system_type === 'SA'), same = Object.keys(data).length === 0;
      expect(own).toHaveLength(same ? 1 : 2);
      expect(own.every(square)).toBe(true);
      if (!same) expect(own.find(d => d.id === far.id)!.attrs).toMatchObject(data);
      expect(broken(h.state)).toEqual([]);
    }
  });

  it('a device past the other one and back has its run back, on the same ports', () => {
    const fcu = between(), was = ducts(h.state);
    for (const x of [-9, 9]) { move(h, fcu.id, x, 0); expect(broken(h.state)).toEqual([]); }
    expect(ducts(h.state).map(d => [d.id, d.attrs.from, d.attrs.to])).toEqual(was.map(d => [d.id, d.attrs.from, d.attrs.to]));
    ducts(h.state).forEach((d, i) => { expect(d.start.x).toBeCloseTo(was[i].start.x, 6); expect(d.end.x).toBeCloseTo(was[i].end.x, 6); });
  });

  it('with no room for an offset it is pulled, and nothing comes loose', () => {
    const fcu = between(0.5), n = ducts(h.state).length, before = broken(h.state);
    move(h, fcu.id, 0, 2);
    expect(ducts(h.state)).toHaveLength(n);
    expect(broken(h.state)).toEqual(before);
  });

  it('a diffuser under a branch takes the branch along its trunk', () => {
    h.pick('duct', { ...SIZE, start_z: '3.2' });
    h.click(-10, 6); h.click(8, 6); h.done();
    h.pick('terminal', { [STARTER_KEY_ATTR]: 'diffuser_supply' });
    h.click(0, 0); h.done();
    h.pick('duct', { ...SIZE, size_x: '0.2', size_y: '0.2', start_z: '3.2' });
    h.click(0, 0); h.click(0, 6); h.done();
    const n = ducts(h.state).length, before = broken(h.state);
    expect(ducts(h.state).every(square)).toBe(true);
    move(h, els(h.state, 'terminal')[0].id, 1.5, -1);
    expect(ducts(h.state)).toHaveLength(n);
    expect(ducts(h.state).every(square)).toBe(true);
    expect(broken(h.state)).toEqual(before);
  });

  it('a grille right under a trunk gets a branch when it leaves it', () => {
    h.pick('duct', { ...SIZE, system_type: 'RA', start_z: '3.2' });
    h.click(-6, 0); h.click(6, 0); h.done();
    h.pick('terminal', { [STARTER_KEY_ATTR]: 'grille_return' });
    h.click(0, 0); h.done();
    h.pick('duct', { ...SIZE, system_type: 'RA', start_z: '3.2' });
    h.click(0, 0); h.click(0, 0); h.done();
    const n = ducts(h.state).length, before = broken(h.state);
    move(h, els(h.state, 'terminal')[0].id, 1, 2);
    expect(ducts(h.state)).toHaveLength(n + 1);
    expect(ducts(h.state).every(square)).toBe(true);
    expect(broken(h.state)).toEqual(before);
  });

  /** A diffuser at the origin whose drop meets a short stub (to y = 2) into a bend of the main. */
  function stub() {
    h.pick('terminal', { [STARTER_KEY_ATTR]: 'diffuser_supply' });
    h.click(0, 0); h.done();
    h.pick('duct', { ...SIZE, start_z: '3.2' });
    h.click(0, 0); h.click(0, 2); h.click(8, 2); h.done();
    return els(h.state, 'terminal')[0].id;
  }
  it('past its bend a run comes to it from the other side', () => {
    const id = stub(), n = ducts(h.state).length, before = broken(h.state);
    move(h, id, 1, 4);
    expect(ducts(h.state)).toHaveLength(n);
    expect(ducts(h.state).every(square)).toBe(true);
    expect(broken(h.state)).toEqual(before);
  });

  it('right by its bend it never loops back beside the run', () => {
    const id = stub(), n = ducts(h.state).length, before = broken(h.state);
    move(h, id, 1, 2.1);
    expect(ducts(h.state)).toHaveLength(n);
    expect(broken(h.state)).toEqual(before);
  });

  it('two devices on one main go along together, up as well as down', () => {
    for (const dy of [2.5, -2.5]) {
      h = createHarness();
      h.pick('duct', { ...SIZE, start_z: '2.95' });
      h.click(0, 12); h.click(0, -4); h.done();
      h.pick('equipment', { [STARTER_KEY_ATTR]: 'fcu_chw_2pipe' });
      h.click(5, 3); h.click(5, 5); h.done();
      for (const y of [3, 5]) { h.pick('duct', { ...SIZE, start_z: '2.95' }); h.click(4.5, y); h.click(0, y); h.done(); }
      const n = ducts(h.state).length;
      h.dispatch({ type: 'MOVE_ELEMENTS', ids: els(h.state, 'equipment').map(e => e.id), dx: 0, dy });
      expect(ducts(h.state)).toHaveLength(n);
      expect(ducts(h.state).every(square)).toBe(true);
    }
  });

  it('a tag on a piece of a jog keeps that piece', () => {
    const fcu = between();
    move(h, fcu.id, 0, 2);
    const mid = middle().find(d => Math.abs(d.start.x - d.end.x) < 1e-6)!;
    const tag = { id: 'tg-1', tableName: 'tag', discipline: 'reference', geometry: 'point', position: { x: 0, y: 0 }, width: 0, height: 0, attrs: { id: 'tg-1', host_id: mid.id } };
    h.dispatch({ type: 'CREATE_ELEMENT', element: tag as never });
    move(h, fcu.id, 0, -2);
    expect(ducts(h.state).some(d => d.id === mid.id)).toBe(true);
    expect(broken(h.state)).toEqual([]);
  });

  it('its port right on the run beyond its bend: nothing comes loose, and back it is as it was', () => {
    const fcu = branch(), was = ducts(h.state).map(d => [d.id, d.start, d.end]);
    move(h, fcu.id, -3.5, 2);
    move(h, fcu.id, 3.5, -2);
    expect(ducts(h.state).map(d => [d.id, d.start, d.end])).toEqual(was);
  });

  it('a run with a reducer near the device slides as one', () => {
    h.pick('duct', { ...SIZE, start_z: '2.95' });
    h.click(-10, 6); h.click(4, 6); h.done();
    h.pick('equipment', { [STARTER_KEY_ATTR]: 'fcu_chw_2pipe' });
    h.click(0, 0); h.done();
    h.pick('duct', { ...SIZE, start_z: '2.95' });
    h.click(-0.5, 0); h.click(-1.3, 0); h.click(-4, 0); h.click(-4, 6); h.done();
    h.dispatch({ type: 'UPDATE_ATTRS', id: ducts(h.state).find(d => d.attrs.from?.includes(':'))!.id, attrs: { size_x: '0.8' } });
    const fcu = els(h.state, 'equipment')[0] as PointElement, n = ducts(h.state).length, before = broken(h.state);
    for (const [dx, dy] of [[0, -1.5], [-0.5, 0], [0.7, 2]]) {
      move(h, fcu.id, dx, dy);
      expect(ducts(h.state)).toHaveLength(n);
      expect(ducts(h.state).every(square)).toBe(true);
      expect(broken(h.state)).toEqual(before);
    }
  });
});
