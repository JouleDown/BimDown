import { describe, it, expect } from 'vitest';
import { createHarness } from '../test/authorHarness.ts';
import { dragReach } from './dragReach.ts';

describe('what a drag redraws', () => {
  const h = createHarness();
  for (const y of [0, 3, 20]) { h.pick('wall'); h.click(0, y); h.click(5, y); h.done(); }
  h.pick('column'); h.click(2, 24); h.done();
  const el = (id: string) => h.state.document!.elements.get(id)!;

  it('is the dragged elements and what is near where they were or are', () => {
    expect(dragReach(h.state)).toBeNull();
    h.dispatch({ type: 'MOVE_ELEMENTS', ids: ['w-1'], dx: 0, dy: 2.5, preview: 'total' });
    let reach = dragReach(h.state)!;
    expect(reach(el('w-1'))).toBe(true);
    expect(reach(el('w-2'))).toBe(true);
    expect(reach(el('w-3'))).toBe(false);
    expect(reach(el('c-1'))).toBe(false);
    h.dispatch({ type: 'MOVE_ELEMENTS', ids: ['w-1'], dx: 0, dy: 19.5, preview: 'total' });
    reach = dragReach(h.state)!;
    expect(reach(el('w-2'))).toBe(false);
    expect(reach(el('w-3'))).toBe(true);
    h.dispatch({ type: 'COMMIT_PREVIEW', description: 'Move' });
    expect(dragReach(h.state)).toBeNull();
  });
});
