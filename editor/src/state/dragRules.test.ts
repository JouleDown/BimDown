/** What a drag may not do: leave an empty step, last after Esc, or pull a wall off a pinned one. */
import { describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../test/authorHarness.ts';
import { findWallJoins, snapshotReshape } from '../geometry/wallJoins.ts';
import type { CanonicalElement, LineElement } from '../model/elements.ts';
import { selectTool } from '../tools/selectTool.ts';

/** A room of four walls, 8 x 6, with a door in the bottom one; one step to redo. */
const room = (...pinned: string[]): Harness => {
  const h = createHarness();
  h.pick('wall'); for (const [x, y] of [[0, 0], [8, 0], [8, 6], [0, 6], [0, 0]]) h.click(x!, y!); h.done();
  h.pick('door'); h.click(2, 0); h.done();
  for (const id of pinned) h.dispatch({ type: 'UPDATE_ATTRS', id, attrs: { pinned: 'true' } });
  h.pick('column'); h.click(3, 3); h.done();
  h.dispatch({ type: 'UNDO' });
  return h;
};
const els = (h: Harness) => h.state.document!.elements;
const lines = (h: Harness) => Object.fromEntries([...els(h).values()].filter(e => e.geometry === 'line').map(e => [e.id, [(e as LineElement).start, (e as LineElement).end].flatMap(p => [p.x, p.y].map(v => +v.toFixed(6) + 0))]));
const steps = (h: Harness) => [h.state.history.undoStack.length, h.state.history.redoStack.length];
/** Drag elements as the select tool does; `up: false` keeps the pointer down. */
function drag(h: Harness, ids: string[], moves: [number, number][], up = true) {
  const wallJoins = findWallJoins(els(h), ids), before = new Map<string, CanonicalElement | null>(els(h));
  const move = (dx: number, dy: number) => h.dispatch({ type: 'MOVE_ELEMENTS', ids, dx, dy, preview: true, wallJoins });
  const release = () => h.dispatch({ type: 'COMMIT_PREVIEW', description: 'Move elements', before, after: new Map([...before.keys()].map(id => [id, els(h).get(id) ?? null])) });
  for (const [dx, dy] of moves) move(dx, dy);
  if (up) release();
  return { move, release };
}
function dragEnd(h: Harness, id: string, end: { x: number; y: number }) {
  const { joins, before } = snapshotReshape(els(h), id), was = els(h).get(id)!;
  h.dispatch({ type: 'RESIZE_ELEMENT', id, preview: true, changes: { end }, wallJoins: joins, hostedBefore: before });
  const all = new Map<string, CanonicalElement | null>([[id, was], ...before]);
  h.dispatch({ type: 'COMMIT_PREVIEW', description: 'Resize element', before: all, after: new Map([...all.keys()].map(i => [i, els(h).get(i) ?? null])) });
}

describe('a drag that changes nothing', () => {
  it.each<[string, string[], string[], [number, number][]]>([
    ['back where it began', [], ['w-1'], [[0.1, 0.1], [0.2, 0.2], [-0.3, -0.3]]],
    ['a pinned wall', ['w-1'], ['w-1'], [[1, 1]]],
    ['not moved at all', [], ['w-1'], [[0, 0]]],
  ])('%s: no step, and redo stays', (_, pinned, ids, moves) => {
    const h = room(...pinned), was = lines(h), before = steps(h), mutation = h.state.lastMutation;
    drag(h, ids, moves);
    expect([lines(h), steps(h), h.state.preview ?? null, h.state.lastMutation]).toEqual([was, before, null, mutation]);
  });

  it('a real one is a step', () => {
    const h = room();
    const [undo] = steps(h);
    drag(h, ['w-1'], [[0, -1]]);
    expect([lines(h)['w-1'], steps(h)]).toEqual([[0, -1, 8, -1], [undo! + 1, 0]]);
  });
});

it.each([['Escape', false], ['z', true]])('%s (Ctrl: %s) in the middle of a drag takes it back, and only it', (key, ctrl) => {
  const h = room(), was = lines(h), before = steps(h);
  h.dispatch({ type: 'SET_TOOL', tool: 'select' });
  h.use({ ...selectTool, onKeyDown: (c, e) => selectTool.onKeyDown!(c, { ...e, ctrlKey: ctrl } as KeyboardEvent) }, 'lv-1:w-1');
  h.drag([[4, 0], [4, -1], [4, -2]], {}, true);
  expect(lines(h)).not.toEqual(was);
  expect(h.key(key)).toBe(true);
  expect([lines(h), steps(h), [...h.state.selectedIds]]).toEqual([was, before, ['lv-1:w-1']]);
});

it('a drag with the select tool that comes back is no step', () => {
  const h = room(), was = lines(h), before = steps(h);
  h.dispatch({ type: 'SET_TOOL', tool: 'select' });
  h.use(selectTool, 'lv-1:w-1');
  h.drag([[4.1, 0], [4.23, -1.37], [4.57, -0.71], [4.1, 0]]);
  expect([lines(h), steps(h)]).toEqual([was, before]);
});

it('a commit without lists takes everything the previews changed', () => {
  const h = room(), was = lines(h);
  const wallJoins = findWallJoins(els(h), ['w-1']);
  h.dispatch({ type: 'MOVE_ELEMENTS', ids: ['w-1'], dx: 0, dy: -1, preview: true, wallJoins });
  h.dispatch({ type: 'COMMIT_PREVIEW', description: 'Move elements' });
  expect(lines(h)['w-1']).toEqual([0, -1, 8, -1]);
  h.dispatch({ type: 'UNDO' });
  expect(lines(h)).toEqual(was);
});

it('what an undo takes away is no longer selected', () => {
  const h = createHarness();
  h.pick('column'); h.click(3, 3); h.done();
  const id = [...els(h).keys()][0]!;
  h.dispatch({ type: 'SELECT', ids: [`lv-1:${id}`] });
  h.dispatch({ type: 'UNDO' });
  expect([...h.state.selectedIds]).toEqual([]);
});

describe('beside a pinned wall', () => {
  const said = (h: Harness) => [h.state.refusal?.key, h.state.refusal?.values?.wall];

  it('dragging, nudging or moving the neighbour is held back, with the reason', () => {
    const h = room('w-2'), was = lines(h), before = steps(h);
    drag(h, ['w-1'], [[0, -1], [1, -1]]);
    expect([lines(h), steps(h), said(h)]).toEqual([was, before, ['notice.heldByPinned', 'w-2']]);
    const seq = h.state.refusal!.seq;
    h.dispatch({ type: 'MOVE_ELEMENTS', ids: ['lv-1:w-1'], dx: 0, dy: -1 });
    expect([lines(h), steps(h), h.state.refusal!.seq]).toEqual([was, before, seq + 1]);
    // The one across the room is not joined to it
    const far = room('w-2');
    drag(far, ['w-4'], [[-1, 0]]);
    expect([lines(far)['w-4'], said(far)]).toEqual([[-1, 6, -1, 0], [undefined, undefined]]);
  });

  it('the end at the corner stays, the other end can be dragged', () => {
    const h = room('w-2'), was = lines(h), before = steps(h);
    dragEnd(h, 'w-1', { x: 9, y: 0 });
    expect([lines(h), steps(h), said(h)]).toEqual([was, before, ['notice.heldByPinned', 'w-2']]);
    dragEnd(h, 'w-4', { x: -1, y: 0 });
    expect([lines(h)['w-4'], lines(h)['w-1'], lines(h)['w-2']]).toEqual([[0, 6, -1, 0], [-1, 0, 8, 0], was['w-2']]);
  });

  it('a wall that a pinned one runs into: held where the tee would open', () => {
    const h = createHarness();
    h.pick('wall'); h.click(0, 0); h.click(8, 0); h.done();
    h.pick('wall'); h.click(4, 0); h.click(4, 5); h.done();
    h.dispatch({ type: 'UPDATE_ATTRS', id: 'w-2', attrs: { pinned: 'true' } });
    const was = lines(h);
    drag(h, ['w-1'], [[0, -1]]);
    dragEnd(h, 'w-1', { x: 8, y: 2 });
    dragEnd(h, 'w-1', { x: 3, y: 0 });
    expect([lines(h), h.state.refusal?.seq]).toEqual([was, 3]);
    dragEnd(h, 'w-1', { x: 10, y: 0 });
    expect(lines(h)['w-1']).toEqual([0, 0, 10, 0]);
  });
});
