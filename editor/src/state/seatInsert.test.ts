import { afterEach, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../test/authorHarness.ts';
import type { LineElement } from '../model/elements.ts';
import { clipboardFromSelection, pasteAligned, pasteAtCursor } from './clipboardCommands.ts';
import { levelElements } from './levelEdits.ts';
import { enterModifyToolFor, mirrorTool, pasteTool } from '../tools/modifyTools.ts';
import { relocateHostedTool, startRelocate } from '../tools/relocateHostedTool.ts';
import { relocateTool } from '../tools/relocateTool.ts';
import { linearArrayTransforms, arrayPatch } from '../model/modifyOps.ts';
import { setModifyOptions } from '../tools/modifyOptions.ts';
import { levelWarnings } from '../warnings/modelWarnings.ts';
import { taken } from '../test/taken.ts';

const LEVELS = [
  { id: 'lv-1', number: '1', name: 'Level 1', elevation: 0 },
  { id: 'lv-2', number: '2', name: 'Level 2', elevation: 3 },
];

/** 10 × 6 room, a cross wall w-5 at x = 5, door d-1 at x = 2 and window wn-1 at x = 3.5 on the south wall. */
function room(): Harness {
  const h = createHarness(LEVELS);
  h.pick('wall');
  for (const [x, y] of [[0, 0], [10, 0], [10, 6], [0, 6], [0, 0]]) h.click(x, y);
  h.done();
  h.pick('wall'); h.click(5, 0); h.click(5, 6); h.done();
  h.pick('door', { hinge_position: 'start', swing_side: 'left' }); h.click(2, 0); h.done();
  h.pick('window'); h.click(3.5, 0); h.done();
  return h;
}
const of = (h: Harness, table: string) => [...h.state.document!.elements.values()].filter(e => e.tableName === table) as LineElement[];
const mid = (e: LineElement) => [+((e.start.x + e.end.x) / 2).toFixed(3), +((e.start.y + e.end.y) / 2).toFixed(3)];
const select = (h: Harness, ...ids: string[]) => h.dispatch({ type: 'SELECT', ids: ids.map(i => `lv-1:${i}`) });
const windowId = (h: Harness) => of(h, 'window')[0].id;
const selected = (h: Harness) => h.state.document!.elements.get([...h.state.selectedIds][0].split(':')[1]) as LineElement;

afterEach(() => setModifyOptions({ mirrorMode: 'pick', mirrorCopy: true }));

describe('paste a window without its wall', () => {
  it('seats it on the wall under the cursor; off the walls nothing is placed and the copy stays on the cursor', () => {
    const h = room();
    select(h, windowId(h));
    pasteAtCursor(h.state, h.dispatch, clipboardFromSelection(h.state)!);
    h.use(pasteTool);
    h.click(2.5, 3);
    expect(of(h, 'window')).toHaveLength(1);
    expect(h.state.activeTool).toBe('paste');
    h.click(10.05, 3);
    expect(of(h, 'window')).toHaveLength(2);
    expect(selected(h).hostId).toBe('w-2');
    expect(selected(h).attrs).toMatchObject({ host_id: 'w-2', position: '3.000' });
    expect(mid(selected(h))).toEqual([10, 3]);
  });

  it('is refused where a door already is', () => {
    const h = room();
    select(h, windowId(h));
    pasteAtCursor(h.state, h.dispatch, clipboardFromSelection(h.state)!);
    h.use(pasteTool);
    h.click(2, 0);
    expect(of(h, 'window')).toHaveLength(1);
  });

  it('Paste Aligned and Copy to levels find the wall of the other level, or leave it out', () => {
    const h = room();
    select(h, 'd-1');
    const p = clipboardFromSelection(h.state)!;
    expect(pasteAligned(h.state, h.dispatch, p, { levels: ['lv-2'] })).toBe('notice.insertNoWall');
    expect(levelElements(h.state, 'lv-2').size).toBe(0);
    h.dispatch({ type: 'COPY_TO_LEVELS', ids: ['lv-1:d-1'], levelIds: ['lv-2'] });
    expect(levelElements(h.state, 'lv-2').size).toBe(0);
    h.dispatch({ type: 'COPY_TO_LEVELS', ids: ['lv-1:w-1'], levelIds: ['lv-2'] });
    const w = [...levelElements(h.state, 'lv-2').values()].find(e => e.tableName === 'wall')!;
    // w-1 brought its own door: the same place is taken
    expect(pasteAligned(h.state, h.dispatch, p, { levels: ['lv-2'] })).toBe('notice.alreadyThere');
    for (const e of levelElements(h.state, 'lv-2').values()) if (e.hostId) expect(e.hostId).toBe(w.id);
  });
});

describe('copy and move', () => {
  it('Copy of a window takes one click on a wall and keeps the original and the sill', () => {
    const h = room();
    h.dispatch({ type: 'UPDATE_ATTRS', id: windowId(h), attrs: { base_offset: '1.1' } });
    select(h, windowId(h));
    startRelocate(h.state, h.dispatch, 'copy');
    expect(h.state.activeTool).toBe('relocate_hosted');
    h.use(relocateHostedTool);
    h.click(7, 3); // out in the room
    expect(of(h, 'window')).toHaveLength(1);
    h.click(7, 6);
    expect(of(h, 'window')).toHaveLength(2);
    expect(selected(h).attrs).toMatchObject({ host_id: 'w-3', base_offset: '1.1' });
    expect(h.state.activeTool).toBe('select');
  });

  it('Move of a window in plan keeps its sill height', () => {
    const h = room();
    h.dispatch({ type: 'UPDATE_ATTRS', id: windowId(h), attrs: { base_offset: '1.1' } });
    select(h, windowId(h));
    startRelocate(h.state, h.dispatch, 'move');
    h.use(relocateHostedTool);
    h.click(7, 6);
    expect(of(h, 'window')).toHaveLength(1);
    expect(of(h, 'window')[0].attrs).toMatchObject({ host_id: 'w-3', base_offset: '1.1' });
  });

  it('Copy of a column takes one click; a click on it first takes hold there', () => {
    const h = room();
    h.pick('column'); h.click(1, 2); h.done();
    select(h, 'c-1');
    startRelocate(h.state, h.dispatch, 'copy');
    h.use(relocateTool);
    h.click(3, 4);
    const cols = () => [...h.state.document!.elements.values()].filter(e => e.tableName === 'column').map(e => (e as unknown as { position: { x: number; y: number } }).position).map(p => [+p.x.toFixed(6), +p.y.toFixed(6)]);
    expect(cols()).toEqual([[1, 2], [3, 4]]);
    // Base point, then target, still works
    select(h, 'c-1');
    startRelocate(h.state, h.dispatch, 'move');
    h.click(1, 2);
    expect(cols()[0]).toEqual([1, 2]);
    h.click(1, 4);
    expect(cols()[0]).toEqual([1, 4]);
  });
});

describe('mirror and array of a door alone', () => {
  it('puts the mirror image on its wall: hinge on the other side, same swing', () => {
    const h = room();
    select(h, 'd-1');
    enterModifyToolFor(h.dispatch, h.state, 'mirror', { mirrorMode: 'pick' });
    h.use(mirrorTool, 'lv-1:w-5');
    h.click(5, 3);
    expect(of(h, 'door')).toHaveLength(2);
    expect(mid(selected(h))).toEqual([8, 0]);
    expect(selected(h).attrs).toMatchObject({ host_id: 'w-1', hinge_position: 'end', swing_side: 'left' });
    h.dispatch({ type: 'UNDO' });
    expect(of(h, 'door')).toHaveLength(1);
  });

  it('without Copy it moves; where there is no wall it stays and the tool waits for another axis', () => {
    const h = room();
    setModifyOptions({ mirrorCopy: false });
    select(h, 'd-1');
    enterModifyToolFor(h.dispatch, h.state, 'mirror', { mirrorMode: 'pick' });
    h.use(mirrorTool, 'lv-1:w-2');
    h.click(10, 3); // x = 18: no wall
    expect(mid(of(h, 'door')[0])).toEqual([2, 0]);
    expect(h.state.activeTool).toBe('mirror');
    h.use(mirrorTool, 'lv-1:w-5');
    h.click(5, 3);
    expect(of(h, 'door')).toHaveLength(1);
    expect(mid(of(h, 'door')[0])).toEqual([8, 0]);
  });

  it('an array of a window runs along its wall', () => {
    const h = room();
    const r = arrayPatch(h.state.document!.elements, [windowId(h)], linearArrayTransforms({ x: 2.5, y: 0 }, 4, false), taken(h.state.document!.elements));
    // the 4th (x = 11) is past the wall
    expect([...r.patch.values()].map(e => mid(e as LineElement)[0])).toEqual([6, 8.5]);
    expect(r.missed).toHaveLength(1);
  });
});

it('a door without a wall is a warning', () => {
  const h = room();
  const els = new Map(h.state.document!.elements);
  expect(levelWarnings(LEVELS[0], LEVELS, els, 1).filter(w => w.kind === 'no_host')).toEqual([]);
  const d = els.get('d-1') as LineElement;
  els.set('d-1', { ...d, hostId: undefined, attrs: { ...d.attrs, host_id: '' } });
  expect(levelWarnings(LEVELS[0], LEVELS, els, 1).filter(w => w.kind === 'no_host').map(w => w.ids)).toEqual([['d-1']]);
});
