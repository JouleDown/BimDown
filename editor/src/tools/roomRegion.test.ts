import { describe, expect, it } from 'vitest';
import '../elements/registerAll.ts';
import type { CanonicalElement, LineElement } from '../model/elements.ts';
import { roomPointAt, roomRegionAt } from './roomRegion.ts';

const wall = (id: string, a: number[], b: number[]) => ({ geometry: 'line', id, tableName: 'wall', discipline: 'architecture', strokeWidth: 0.2,
  start: { x: a[0], y: a[1] }, end: { x: b[0], y: b[1] }, attrs: { thickness: '0.2' } }) as unknown as LineElement;
const state = (els: CanonicalElement[]) => ({ project: null, currentLevel: null, document: { levelId: 'lv-1', elements: new Map(els.map(e => [e.id, e])) } }) as unknown as Parameters<typeof roomRegionAt>[0];
const box = [wall('w-1', [0, 0], [6, 0]), wall('w-2', [6, 0], [6, 4]), wall('w-3', [6, 4], [0, 4])];
const closed = state([...box, wall('w-4', [0, 4], [0, 0])]);
const at = (s: typeof closed, x: number, y: number) => roomRegionAt(s, { x, y }, { x, y });

describe('the room tool shows what it takes', () => {
  it('inside: the region at the wall faces and its area', () => {
    const r = at(closed, 3, 2);
    expect(r.region!.gaps).toEqual([]);
    expect(Math.max(...r.region!.polygon.map(p => p.x))).toBeCloseTo(5.9, 6);
    expect(r.note).toEqual({ key: 'room.area', values: { area: '22.04 m²' } });
  });

  it('a wall that stops short: the gap, and nothing to place', () => {
    const s = state([...box, wall('w-4', [0, 4], [0, 0.4])]);
    expect(at(s, 3, 2)).toMatchObject({ region: { gaps: [[{ x: 0, y: 0 }, { x: 0, y: expect.closeTo(0.4, 6) }]] }, note: { key: 'room.open', warn: true } });
    expect(roomPointAt(s, { x: 3, y: 2 }, { x: 3, y: 2 })).toBeNull();
  });

  it('outside the walls: no region', () => {
    expect(at(closed, 9, 2)).toEqual({ note: { key: 'notice.roomNoWalls', warn: true } });
    expect(roomPointAt(closed, { x: 9, y: 2 }, { x: 9, y: 2 })).toBeNull();
  });

  it('a snap onto a wall still takes the room under the pointer', () => {
    expect(roomPointAt(closed, { x: 0, y: 5 }, { x: 0.3, y: 3 })).toEqual({ x: 0.3, y: 3 });
  });
});
