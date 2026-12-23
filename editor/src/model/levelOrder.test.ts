import { expect, it } from 'vitest';
import { topFirst } from './levelOrder.ts';

it('lists the highest level first and leaves what it was given as it was', () => {
  const levels = [{ id: 'a', elevation: 0 }, { id: 'c', elevation: 6 }, { id: 'b', elevation: 3 }, { id: 'z', elevation: -3 }];
  expect(topFirst(levels).map(l => l.id)).toEqual(['c', 'b', 'a', 'z']);
  expect(levels[0].id).toBe('a');
});
