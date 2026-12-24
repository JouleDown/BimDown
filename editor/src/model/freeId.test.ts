import { afterEach, expect, it } from 'vitest';
import '../elements/registerAll.ts';
import { tableOfId } from './ids.ts';
import { freeId, reserveIds, setSharing, setWindowId } from './freeId.ts';

afterEach(() => { setSharing('ai', false); setSharing('windows', false); });

it('short ids for a window by itself; its own characters while an AI run or another window makes ids too', () => {
  setWindowId('k4');
  const used = new Set(['w-1', 'w-2']);
  expect(freeId('w', used)).toBe('w-3');
  setSharing('ai', true);
  setSharing('windows', true);
  expect(freeId('w', used)).toBe('w-3k4');
  expect(freeId('w', new Set([...used, 'w-3k4']))).toBe('w-4k4');
  setWindowId('b7');
  expect(freeId('w', used)).toBe('w-3b7');
  setSharing('ai', false);
  expect(freeId('w', used)).toBe('w-3b7');
  setSharing('windows', false);
  expect(freeId('w', new Set([...used, 'w-3k4']))).toBe('w-3');
});

it('an id an undo can bring back is not given out', () => {
  reserveIds(['c-3', 'c-5']);
  expect([freeId('c', new Set(['c-1', 'c-2'])), freeId('c', new Set(['c-1', 'c-2', 'c-4']))]).toEqual(['c-4', 'c-6']);
  reserveIds([]);
  expect(freeId('c', new Set(['c-1', 'c-2']))).toBe('c-3');
});

it('the table of an id, short or with the characters of a window', () => {
  expect(['w-12', 'w-12k4', 'c-3b1', 'nothing'].map(tableOfId)).toEqual(['wall', 'wall', 'column', undefined]);
});
