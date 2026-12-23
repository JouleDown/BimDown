import { describe, expect, it } from 'vitest';
import { createHarness } from '../test/authorHarness.ts';
import type { LineElement } from './elements.ts';
import { movingEnd, wallLengthEdit } from './wallLength.ts';

const draw = (...pts: [number, number][]) => {
  const h = createHarness();
  h.pick('wall'); for (const [x, y] of pts) h.click(x, y); h.done();
  return h;
};
const walls = (h: ReturnType<typeof draw>) => [...h.state.document!.elements.values()].filter((e): e is LineElement => e.tableName === 'wall')
  .map(w => [w.start.x, w.start.y, w.end.x, w.end.y].map(v => +v.toFixed(4)));
const setLength = (h: ReturnType<typeof draw>, id: string, L: number) => h.dispatch(wallLengthEdit(h.state.document!.elements, id, L)!);

describe('typing a wall length', () => {
  it('moves the neighbour along: the room stays a rectangle, one undo step', () => {
    const h = draw([0, 0], [8, 0], [8, 6], [0, 6], [0, 0]);
    h.pick('window'); h.click(8, 3); h.done();
    setLength(h, 'w-1', 9);
    expect(walls(h)).toEqual([[0, 0, 9, 0], [9, 0, 9, 6], [9, 6, 0, 6], [0, 6, 0, 0]]);
    const win = [...h.state.document!.elements.values()].find(e => e.tableName === 'window') as LineElement;
    expect(win.start.x).toBeCloseTo(9);
    h.dispatch({ type: 'UNDO' });
    expect(walls(h)[1]).toEqual([8, 0, 8, 6]);
  });

  it('grows to the right and up whichever way the wall was drawn', () => {
    const h = draw([0, 0], [8, 0], [8, 6], [0, 6], [0, 0]);
    setLength(h, 'w-3', 9); // drawn right to left: its start moves
    setLength(h, 'w-4', 7); // drawn downwards
    expect(walls(h)).toEqual([[0, 0, 9, 0], [9, 0, 9, 7], [9, 7, 0, 7], [0, 7, 0, 0]]);
  });

  it('moves the free end when there is one, and leaves a pinned neighbour where it is', () => {
    const h = draw([0, 0], [4, 0], [4, 3]);
    const els = () => h.state.document!.elements;
    expect(movingEnd(els(), els().get('w-1') as LineElement)).toMatchObject({ end: 'start', movers: [] });
    setLength(h, 'w-1', 6);
    expect(walls(h)).toEqual([[-2, 0, 4, 0], [4, 0, 4, 3]]);
    const r = draw([0, 0], [8, 0], [8, 6], [0, 6], [0, 0]);
    r.dispatch({ type: 'UPDATE_ATTRS', id: 'lv-1:w-2', attrs: { pinned: 'true' } });
    setLength(r, 'w-1', 9);
    expect(walls(r)).toEqual([[-1, 0, 8, 0], [8, 0, 8, 6], [8, 6, -1, 6], [-1, 6, -1, 0]]);
  });

  it('between two pinned walls it stays, and says why', () => {
    const h = draw([0, 0], [8, 0], [8, 6], [0, 6], [0, 0]);
    for (const id of ['w-2', 'w-4']) h.dispatch({ type: 'UPDATE_ATTRS', id: `lv-1:${id}`, attrs: { pinned: 'true' } });
    const before = walls(h), steps = h.state.history.undoStack.length;
    setLength(h, 'w-1', 9);
    expect([walls(h), h.state.history.undoStack.length, h.state.refusal?.key]).toEqual([before, steps, 'notice.heldByPinned']);
    // The far wall pinned: neither side wall can go along
    const r = draw([0, 0], [8, 0], [8, 6], [0, 6], [0, 0]);
    r.dispatch({ type: 'UPDATE_ATTRS', id: 'lv-1:w-3', attrs: { pinned: 'true', number: 'N3' } });
    setLength(r, 'w-1', 9);
    expect([walls(r), r.state.refusal?.values]).toEqual([before, { wall: 'N3' }]);
  });

  it('a wall that goes straight on gives way', () => {
    const h = draw([0, 0], [4, 0]);
    h.pick('wall'); h.click(4, 0); h.click(9, 0); h.done();
    h.pick('wall'); h.click(0, 0); h.click(0, 3); h.done();
    setLength(h, 'w-1', 5);
    expect(walls(h)).toEqual([[0, 0, 5, 0], [5, 0, 9, 0], [0, 0, 0, 3]]);
  });
});
