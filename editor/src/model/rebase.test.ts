import { describe, expect, it } from 'vitest';
import { applyChange, rebaseList } from './rebase.ts';

describe('rebase', () => {
  it('sets only the fields the step changed', () => {
    const from = { id: 'w', start: { x: 0, y: 0 }, attrs: { height: '3', number: '1' } as Record<string, string> };
    const to = { id: 'w', start: { x: 0, y: 5 }, attrs: { height: '3', number: '1', fire: 'EI60' } as Record<string, string> };
    const now = { id: 'w', start: { x: 2, y: 5 }, attrs: { height: '4', number: '1', fire: 'EI60' } as Record<string, string> };
    expect(applyChange(now, to, from)).toEqual({ id: 'w', start: { x: 2, y: 0 }, attrs: { height: '4', number: '1' } });
  });

  it('rows: others\' stay, gone ones stay gone, kept ones are not removed', () => {
    const r = (id: string, n = '') => ({ id, n });
    // The step renamed a, added b and c; since then a row d came and b went
    const from = [r('a', 'new'), r('b'), r('c')], to = [r('a', 'old')];
    expect(rebaseList([r('a', 'new'), r('c'), r('d')], from, to)).toEqual([r('a', 'old'), r('d')]);
    expect(rebaseList([r('a', 'new'), r('c'), r('d')], from, to, id => id === 'c')).toEqual([r('a', 'old'), r('c'), r('d')]);
    // Undoing a change to a row deleted since does not bring it back
    expect(rebaseList([r('d')], [r('a', 'new')], [r('a', 'old')])).toEqual([r('d')]);
  });

  it('a row that comes back goes where it was', () => {
    const r = (id: string) => ({ id });
    const all = [r('a'), r('b'), r('c'), r('d')];
    expect(rebaseList([r('a'), r('c'), r('d')], [r('a'), r('c'), r('d')], all)).toEqual(all);
    expect(rebaseList([r('c')], [r('c')], all)).toEqual(all);
    expect(rebaseList([r('x'), r('a'), r('d'), r('y')], [r('a'), r('d')], all)).toEqual([r('x'), r('a'), r('b'), r('c'), r('d'), r('y')]);
  });
});
