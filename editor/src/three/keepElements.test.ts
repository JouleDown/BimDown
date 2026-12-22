import { describe, expect, it } from 'vitest';
import type { CanonicalElement } from '../model/elements.ts';
import { keepElements } from './keepElements.ts';

const wall = (id: string, x: number) => ({
  id, tableName: 'wall', discipline: 'architecture', geometry: 'line',
  start: { x, y: 0 }, end: { x: x + 5, y: 0 }, strokeWidth: 0.2, attrs: { height: '3' },
}) as unknown as CanonicalElement;

describe('keepElements', () => {
  it('a level read again with the same content is the same list', () => {
    const a = [wall('w-1', 0), wall('w-2', 5)];
    expect(keepElements(a, structuredClone(a))).toBe(a);
  });
  it('only what changed is new, also when others were added or left', () => {
    const a = [wall('w-1', 0), wall('w-2', 5), wall('w-3', 10)];
    const b = [wall('w-9', 1), structuredClone(a[1]!), wall('w-3', 11)];
    const out = keepElements(a, b);
    expect(out[0]).toBe(b[0]);
    expect(out[1]).toBe(a[1]);
    expect(out[2]).toBe(b[2]);
  });
});
