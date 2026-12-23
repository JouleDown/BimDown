import { describe, it, expect } from 'vitest';
import { createHarness, type Harness } from '../test/authorHarness.ts';
import type { LineElement } from '../model/elements.ts';
import { selectTool } from './selectTool.ts';
import { keepDirection } from './keepDirection.ts';
import { createNudge } from './nudge.ts';
import { rankPicks } from './pickPriority.ts';

const line = (h: Harness, id: string) => h.state.document!.elements.get(id) as LineElement;
const count = (h: Harness, table: string) => [...h.state.document!.elements.values()].filter(e => e.tableName === table).length;
const steps = (h: Harness) => h.state.history.undoStack.length;

/** Two parallel walls; the select tool over `under`. */
function plan(under: string) {
  const h = createHarness();
  for (const y of [0, 40]) { h.pick('wall'); h.click(0, y); h.click(10, y); h.done(); }
  h.dispatch({ type: 'SET_TOOL', tool: 'select' });
  h.dispatch({ type: 'CLEAR_SELECTION' });
  h.use(selectTool, `lv-1:${under}`);
  return h;
}

describe('dragging with the select tool', () => {
  it('moves an element that was not selected, from anywhere on it, in one undo step', () => {
    const h = plan('w-1'), n = steps(h);
    h.drag([[5, 0], [5.1, 1], [5.2, 3], [5.3, 7.3]]);
    expect([...h.state.selectedIds]).toEqual(['lv-1:w-1']);
    expect(line(h, 'w-1').arc).toBeUndefined();
    expect(line(h, 'w-1').start.y).toBeCloseTo(line(h, 'w-1').end.y, 9);
    expect(line(h, 'w-1').start.y).toBeGreaterThan(7);
    expect(steps(h)).toBe(n + 1);
    h.dispatch({ type: 'UNDO' });
    expect(line(h, 'w-1').start).toEqual({ x: 0, y: 0 });
  });

  it('a press that shakes a pixel or two is a click', () => {
    const h = plan('w-1'), n = steps(h);
    h.drag([[5, 0], [5.01, 0.01], [5.02, 0]]);
    expect([...h.state.selectedIds]).toEqual(['lv-1:w-1']);
    expect(steps(h)).toBe(n);
    expect(line(h, 'w-1').start).toEqual({ x: 0, y: 0 });
  });

  it('Alt leaves the original and drags a copy, in one undo step', () => {
    const h = plan('w-1'), n = steps(h);
    h.drag([[5, 0], [5, 2], [5, 7.3]], { altKey: true });
    expect(count(h, 'wall')).toBe(3);
    expect(line(h, 'w-1').start).toEqual({ x: 0, y: 0 });
    expect([...h.state.selectedIds]).not.toContain('lv-1:w-1');
    expect(steps(h)).toBe(n + 1);
    h.dispatch({ type: 'UNDO' });
    expect(count(h, 'wall')).toBe(2);
    // The copy is gone, and so is its selection
    expect(h.state.selectedIds.size).toBe(0);
  });

  it('Shift keeps to one axis', () => {
    const h = plan('w-1');
    h.drag([[5, 0], [5.5, 2], [6, 7.3]], { shiftKey: true });
    expect(line(h, 'w-1').start.x).toBe(0);
  });

  it('an undo in the middle of a drag takes the drag back, not the step before', () => {
    const h = plan('w-1'), n = steps(h);
    h.drag([[5, 0], [5, 2], [5, 7.3]], {}, true);
    expect(line(h, 'w-1').start.y).toBeGreaterThan(7);
    h.dispatch({ type: 'CANCEL_PREVIEW' });
    expect(line(h, 'w-1').start).toEqual({ x: 0, y: 0 });
    expect(steps(h)).toBe(n);
  });

  it('a grid line moves only once it is selected', () => {
    const h = plan('w-1');
    h.dispatch({ type: 'CREATE_ELEMENT', element: { ...line(h, 'w-1'), id: 'gr-1', tableName: 'grid', discipline: 'reference', start: { x: 0, y: 20 }, end: { x: 10, y: 20 }, attrs: { id: 'gr-1', number: 'A' } } });
    h.dispatch({ type: 'CLEAR_SELECTION' });
    h.use(selectTool, 'lv-1:gr-1');
    h.drag([[5, 20], [5, 22], [5, 26]], {}, true);
    expect(h.state.marquee).toMatchObject({ x1: 500, y1: 2000, x2: 500, y2: 2600 });
    expect(line(h, 'gr-1').start.y).toBe(20);
    h.dispatch({ type: 'SET_MARQUEE', marquee: null });
    h.dispatch({ type: 'SELECT', ids: ['lv-1:gr-1'] });
    h.drag([[5, 20], [5, 22], [5, 26]]);
    expect(line(h, 'gr-1').start.y).toBeGreaterThan(25);
  });

  it('a door dragged onto another ends beside it', () => {
    const h = createHarness();
    h.pick('wall'); h.click(0, 0); h.click(10, 0); h.done();
    h.pick('door', { width: '0.9' }); h.click(2, 0); h.click(6, 0); h.done();
    h.dispatch({ type: 'SET_TOOL', tool: 'select' });
    h.use(selectTool, 'lv-1:d-1');
    h.drag([[2, 0], [4, 0], [6, 0]]);
    expect(Math.abs(Number(line(h, 'd-1').attrs.position) - Number(line(h, 'd-2').attrs.position))).toBeGreaterThanOrEqual(0.9 - 0.006);
  });
});

describe('a copy of a door', () => {
  it('goes to free wall, and is refused where there is none', () => {
    const h = createHarness();
    h.pick('wall'); h.click(0, 0); h.click(3, 0); h.done();
    h.pick('door', { width: '0.9' }); h.click(0.6, 0); h.done();
    const copy = () => h.dispatch({ type: 'DUPLICATE_ELEMENTS', ids: ['lv-1:d-1'], offset: { dx: 0.5, dy: -0.5 } });
    const spots = () => [...h.state.document!.elements.values()].filter(e => e.tableName === 'door').map(e => Number(e.attrs.position)).sort((a, b) => a - b);
    copy(); copy(); copy(); copy();
    const s = spots();
    for (let i = 1; i < s.length; i++) expect(s[i] - s[i - 1]).toBeGreaterThanOrEqual(0.9 - 0.006);
    expect(h.state.refusal?.key).toBe('notice.wallFull');
  });
});

describe('dragging a wall end', () => {
  const free = (p: { x: number; y: number }) => ({ point: p, guides: [] }) as never;
  const fixed = { x: 0, y: 0 }, was = { x: 5, y: 0 }, px = 0.01;
  it('keeps the wall straight unless it is pulled clearly away', () => {
    expect(keepDirection(fixed, was, { x: 7, y: 0.12 }, free, px, false).point).toEqual({ x: 7, y: 0 });
    expect(keepDirection(fixed, was, { x: 7, y: 0.5 }, free, px, false).point).toEqual({ x: 7, y: 0.5 });
    expect(keepDirection(fixed, was, { x: 7, y: 0.5 }, free, px, true).point).toEqual({ x: 7, y: 0 });
  });
});

describe('arrow keys', () => {
  it('move the selection one step, ten with Shift; keys held down are one undo step', () => {
    const h = plan('w-1');
    h.dispatch({ type: 'SELECT', ids: ['lv-1:w-1'] });
    const n = steps(h), nudge = createNudge(() => h.state, h.dispatch);
    expect(nudge.press('ArrowUp', false, 0.01)).toBe(true);
    nudge.release('ArrowUp');
    expect(line(h, 'w-1').start.y).toBeCloseTo(0.1, 9);
    for (let i = 0; i < 5; i++) nudge.press('ArrowRight', true, 0.01);
    nudge.release('ArrowRight');
    expect(line(h, 'w-1').start.x).toBeCloseTo(5, 9);
    expect(steps(h)).toBe(n + 2);
    h.dispatch({ type: 'UNDO' }); h.dispatch({ type: 'UNDO' });
    expect(line(h, 'w-1').start).toEqual({ x: 0, y: 0 });
  });

  it('do nothing without a selection, or while a tool draws', () => {
    const h = plan('w-1'), nudge = createNudge(() => h.state, h.dispatch);
    expect(nudge.press('ArrowUp', false, 0.01)).toBe(false);
    h.dispatch({ type: 'SELECT', ids: ['lv-1:w-1'] });
    h.dispatch({ type: 'SET_TOOL', tool: 'relocate' });
    expect(nudge.press('ArrowUp', false, 0.01)).toBe(false);
  });
});

describe('picking', () => {
  it('a device wins over the joint in its middle', () => {
    const at = (id: string, tableName: string, size: number) => ({ sid: id, el: { id, tableName, discipline: 'mep', geometry: 'point' as const, position: { x: 0, y: 0 }, width: size, height: size, attrs: {} } });
    expect(rankPicks([at('mn-1', 'mep_node', 0.1), at('tm-1', 'terminal', 0.6)], { x: 0, y: 0 }, 0.05)[0].sid).toBe('tm-1');
  });
});
