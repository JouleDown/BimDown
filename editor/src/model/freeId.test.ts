import { afterEach, expect, it } from 'vitest';
import { freeId, setOthersWriting } from './freeId.ts';

afterEach(() => setOthersWriting(false));

it('while an AI run writes, new ids get a letter: neither side takes the other\'s', () => {
  const used = new Set(['w-1', 'w-2']);
  expect(freeId('w', used)).toBe('w-3');
  setOthersWriting(true);
  expect(freeId('w', used)).toBe('w-3a');
  expect(freeId('w', new Set([...used, 'w-3a']))).toBe('w-4a');
  setOthersWriting(false);
  expect(freeId('w', new Set([...used, 'w-3a']))).toBe('w-3');
});
