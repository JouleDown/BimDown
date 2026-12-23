import { describe, expect, it } from 'vitest';
import '../elements/registerAll.ts';
import type { CanonicalElement } from '../model/elements.ts';
import { elementQuantities } from './quantities.ts';

const roof = (attrs: Record<string, string>) => ({
  geometry: 'polygon', id: 'ro-1', tableName: 'roof', discipline: 'architecture',
  vertices: [{ x: 0, y: 0 }, { x: 12, y: 0 }, { x: 12, y: 8 }, { x: 0, y: 8 }], attrs: { thickness: '0.2', ...attrs },
}) as unknown as CanonicalElement;
const opening = { geometry: 'polygon', id: 'op-1', tableName: 'opening', discipline: 'architecture', hostId: 'ro-1',
  vertices: [{ x: 1, y: 1 }, { x: 2, y: 1 }, { x: 2, y: 2 }, { x: 1, y: 2 }], attrs: { host_id: 'ro-1' } } as unknown as CanonicalElement;
const level = { id: 'lv-1', number: '1', name: 'L1', elevation: 0 };
const of = (el: CanonicalElement, context: CanonicalElement[] = []) => elementQuantities(el, level, [level], [el, ...context], 1);

describe('a roof is measured in plan and along its slope', () => {
  it('30° gable: sloped area and volume are 1/cos 30° of the plan', () => {
    const q = of(roof({ roof_type: 'gable', slope: '30', edge_slopes: '30;0;30;0' }));
    const k = 1 / Math.cos(Math.PI / 6);
    expect([q.area, q.sloped_area, q.volume]).toEqual([expect.closeTo(96, 6), expect.closeTo(96 * k, 6), expect.closeTo(96 * k * 0.2, 6)]);
  });

  it('flat: one area; an opening is taken off both', () => {
    expect(of(roof({ roof_type: 'flat' }))).toMatchObject({ area: 96, volume: expect.closeTo(19.2, 6) });
    expect(of(roof({ roof_type: 'flat' })).sloped_area).toBeUndefined();
    const q = of(roof({ roof_type: 'gable', edge_slopes: '30;0;30;0' }), [opening]);
    expect([q.area, q.sloped_area]).toEqual([expect.closeTo(95, 6), expect.closeTo(95 / Math.cos(Math.PI / 6), 6)]);
  });
});
