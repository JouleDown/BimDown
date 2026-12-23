import { describe, expect, it } from 'vitest';
import '../elements/registerAll.ts';
import type { CanonicalElement } from '../model/elements.ts';
import { gridPlace, placeReader } from './elementPlace.ts';

const line = (id: string, a: number[], b: number[], tableName = 'wall') => ({ geometry: 'line', id, tableName, discipline: 'architecture', strokeWidth: 0.2,
  start: { x: a[0], y: a[1] }, end: { x: b[0], y: b[1] }, attrs: {} }) as unknown as CanonicalElement;
const point = (id: string, tableName: string, x: number, y: number, attrs = {}) => ({ geometry: 'point', id, tableName, discipline: 'architecture',
  position: { x, y }, width: 0.5, height: 0.5, attrs }) as unknown as CanonicalElement;
const els = [line('w-1', [0, 0], [6, 0]), line('w-2', [6, 0], [6, 4]), line('w-3', [6, 4], [0, 4]), line('w-4', [0, 4], [0, 0]), line('w-5', [3, 0], [3, 4]),
  point('sp-1', 'space', 1, 1, { name: 'Kitchen' }), point('sp-2', 'space', 5, 1, { name: 'Bath' }), point('fu-1', 'furniture', 5, 3), point('co-1', 'column', 20, 0.2)];
const grids = [{ id: 'g1', number: '1', x1: 0, y1: -5, x2: 0, y2: 5 }, { id: 'g2', number: '2', x1: 20, y1: -5, x2: 20, y2: 5 }, { id: 'gA', number: 'A', x1: -5, y1: 0, x2: 25, y2: 0 }];

describe('where an element stands', () => {
  it('its room, the rooms a wall divides, else the grid lines', () => {
    const read = placeReader(new Map(els.map(e => [e.id, e])), grids);
    const at = (id: string) => read(els.find(e => e.id === id)!);
    expect([at('fu-1'), at('w-5').split(' | ').sort(), at('co-1')]).toEqual(['Bath', ['Bath', 'Kitchen'], 'A / 2']);
    expect([gridPlace([{ x: 0, y: 0 }, { x: 20, y: 0 }], grids), gridPlace([{ x: 0, y: 0 }], [])]).toEqual(['A / 1-2', '']);
  });
});
