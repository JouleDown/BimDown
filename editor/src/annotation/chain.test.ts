import { describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../test/authorHarness.ts';
import type { CanonicalElement, LineElement, Point } from '../model/elements.ts';
import { dimensionElements, chainRows, type PickedRef } from './pick.ts';
import { resolveDimension } from './geometry.ts';
import { takenIds } from '../model/takenIds.ts';

const els = (h: Harness) => h.state.document!.elements;
const look = (h: Harness) => (id: string) => els(h).get(id);
const at = (h: Harness, id: string) => { const g = resolveDimension(els(h).get(id)!, look(h))!; return [g.d1, g.d2].map(p => [p.x, p.y].map(v => +v.toFixed(4))); };
const selected = (h: Harness) => [...h.state.selectedIds].map(id => id.replace('lv-1:', '')).sort();
const grid = (id: string, x: number) => ({ geometry: 'line', id, tableName: 'grid', discipline: 'reference', start: { x, y: 0 }, end: { x, y: 9 }, strokeWidth: 0.06, attrs: { number: id } }) as LineElement;

/** Grids at 0, 4 and 9 dimensioned in one go at y = 5, and the same three again at y = 7. */
function plan(refs = (i: number) => `gr-${i + 1}`) {
  const h = createHarness();
  h.dispatch({ type: 'CREATE_ELEMENTS', elements: [0, 4, 9].map((x, i) => grid(`gr-${i + 1}`, x)), description: 'x', selectPrimary: false } as never);
  for (const y of [5, 7]) {
    const picks: PickedRef[] = [0, 4, 9].map((x, i) => ({ ref: refs(i), point: { x, y: 2 } as Point, dir: { x: 0, y: 1 }, elementId: '' }));
    h.dispatch({ type: 'CREATE_ELEMENTS', elements: dimensionElements(chainRows(picks, { x: 0, y }, 0), takenIds(h.state)) as CanonicalElement[], description: 'x', selectPrimary: false });
  }
  return h;
}

describe('a chain of dimensions', () => {
  it('is picked whole by any of its parts, without the one beside it', () => {
    const h = plan();
    h.dispatch({ type: 'SELECT', ids: ['lv-1:dm-2'] });
    expect(selected(h)).toEqual(['dm-1', 'dm-2']);
    h.dispatch({ type: 'SELECT', ids: ['lv-1:dm-3'] });
    expect(selected(h)).toEqual(['dm-3', 'dm-4']);
    h.dispatch({ type: 'SELECT', ids: ['lv-1:dm-3'], exact: true });
    expect(selected(h)).toEqual(['dm-3']);
  });

  it.each([['on grids', undefined], ['with free points beside the grids', (i: number) => (i === 0 ? 'gr-1' : '')]])('%s: moves in one line, measuring the same, in one step', (_, refs) => {
    const h = plan(refs), n = h.state.history.undoStack.length, was = at(h, 'dm-2');
    h.dispatch({ type: 'SELECT', ids: ['lv-1:dm-1'] });
    // The preview already is what comes out
    h.dispatch({ type: 'MOVE_ELEMENTS', ids: [...h.state.selectedIds], dx: 0.7, dy: -1.5, preview: 'total' });
    expect([at(h, 'dm-1'), at(h, 'dm-2')]).toEqual([[[0, 3.5], [4, 3.5]], [[4, 3.5], [9, 3.5]]]);
    h.dispatch({ type: 'COMMIT_PREVIEW', description: 'Move elements' });
    expect([at(h, 'dm-1'), at(h, 'dm-2')]).toEqual([[[0, 3.5], [4, 3.5]], [[4, 3.5], [9, 3.5]]]);
    expect(h.state.history.undoStack.length).toBe(n + 1);
    h.dispatch({ type: 'UNDO' });
    expect(at(h, 'dm-2')).toEqual(was);
  });

  it('one pulled out of the line stands alone', () => {
    const h = plan();
    h.dispatch({ type: 'MOVE_ELEMENTS', ids: ['lv-1:dm-1'], dx: 0, dy: -1 });
    h.dispatch({ type: 'SELECT', ids: ['lv-1:dm-2'] });
    expect(selected(h)).toEqual(['dm-2']);
  });

  it('a dimension that moves together with what it measures goes along whole', () => {
    const h = plan();
    h.dispatch({ type: 'MOVE_ELEMENTS', ids: ['gr-1', 'gr-2', 'dm-1'].map(i => `lv-1:${i}`), dx: 1, dy: 0 });
    expect([at(h, 'dm-1'), at(h, 'dm-2')]).toEqual([[[1, 5], [5, 5]], [[5, 5], [9, 5]]]);
  });
});
