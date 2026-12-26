import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { cleanRing, deckRiseUnused, roofInputFor, roofSolidTriangles, signedArea, solveRoof, verticalThickness, type P2, type RoofAttrs } from './roof-solver.js';
import { readCsv } from '../utils/csv.js';
import { parseGeoJsonFile } from '../utils/geojson.js';

const RECT: P2[] = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 6 }, { x: 0, y: 6 }];
const L: P2[] = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 4 }, { x: 4, y: 4 }, { x: 4, y: 10 }, { x: 0, y: 10 }];
const mansard = (attrs: RoofAttrs, ring = RECT) => solveRoof(roofInputFor(ring, { roof_type: 'mansard', ...attrs }));
type Sol = ReturnType<typeof solveRoof>;
/** Plan area of the flat top. */
const deckArea = (s: Sol) => s.pieces.filter(p => s.planeEdge[p.plane] < 0).reduce((a, p) => a + Math.abs(signedArea(p.poly)), 0);

describe('deck_rise: the height of a mansard deck above the eaves', () => {
  it('45° on every edge, deck at 1: it starts 1 in from each side (8 × 4)', () => {
    const s = mansard({ edge_slopes: '45;45;45;45', deck_rise: '1' });
    expect(s.maxRise).toBeCloseTo(1, 9);
    expect(deckArea(s)).toBeCloseTo(32, 6);
    expect(s.rise({ x: 5, y: 0.5 })).toBeCloseTo(0.5, 9);
    expect(s.rise({ x: 5, y: 3 })).toBeCloseTo(1, 9);
  });

  it('is vertical and from underside to underside, whatever the thickness', () => {
    const s = mansard({ edge_slopes: '60;60;60;60', deck_rise: '1.5' });
    const v = verticalThickness(0.2, s.maxSlopeDeg); // 0.2 / cos 60° = 0.4
    expect(v).toBeCloseTo(0.4, 9);
    const zs = roofSolidTriangles(s, RECT, 3, v).flat().map(p => p[2]);
    // Eaves underside 3, deck underside 4.5, deck top 4.9
    expect([...new Set(zs.map(z => z.toFixed(4)))].sort()).toEqual(['3.0000', '3.4000', '4.5000', '4.9000']);
  });

  it('with `slope` alone the edges are 20° steeper: 40 → 60°, the deck starts 1/tan 60° in', () => {
    const s = mansard({ slope: '40', deck_rise: '1' }), d = 1 / Math.tan(Math.PI / 3);
    expect(s.maxSlopeDeg).toBeCloseTo(60, 6);
    expect(deckArea(s)).toBeCloseTo((10 - 2 * d) * (6 - 2 * d), 6);
  });

  it('at or above the height where the slopes meet (3 here) the roof is the hip, without a deck', () => {
    const hip = solveRoof(roofInputFor(RECT, { roof_type: 'hip', slope: '45' }));
    for (const deck_rise of ['3', '4', '100']) {
      const s = mansard({ edge_slopes: '45;45;45;45', deck_rise });
      expect(s.maxRise).toBeCloseTo(3, 9);
      expect(deckArea(s)).toBeCloseTo(0, 6);
      expect(s.lines.map(l => l.kind).sort()).toEqual(hip.lines.map(l => l.kind).sort());
    }
    expect(deckArea(mansard({ edge_slopes: '45;45;45;45', deck_rise: '2.9' }))).toBeCloseTo(4.2 * 0.2, 6);
  });

  it('gabled edges are cut upright up to the deck; an L keeps its valley', () => {
    expect(deckArea(mansard({ edge_slopes: '45;0;45;0', deck_rise: '1' }))).toBeCloseTo(10 * 4, 6);
    // L of two 4 wide wings, 1 in from every side: 8 × 8 less 6 × 6
    const l = mansard({ edge_slopes: '45;45;45;45;45;45', deck_rise: '1' }, L);
    expect(deckArea(l)).toBeCloseTo(28, 6);
    expect(l.lines.filter(x => x.kind === 'valley')).toHaveLength(1);
  });

  it('a hole in the deck takes its area out of the body', () => {
    const s = mansard({ edge_slopes: '45;45;45;45', deck_rise: '1' });
    const vol = (holes: P2[][]) => roofSolidTriangles(s, RECT, 0, 0.3, holes).reduce((v, [a, b, c]) => v
      + (a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6, 0);
    expect(vol([])).toBeCloseTo(60 * 0.3, 6);
    expect(vol([[{ x: 4, y: 2 }, { x: 6, y: 2 }, { x: 6, y: 4 }, { x: 4, y: 4 }]])).toBeCloseTo(56 * 0.3, 6);
  });

  it('scales with the project unit', () => {
    const mm = mansard({ edge_slopes: '45;45;45;45', deck_rise: '1000' }, RECT.map(p => ({ x: p.x * 1000, y: p.y * 1000 })));
    expect(deckArea(mm)).toBeCloseTo(32e6, 0);
  });

  it('tells when it changes nothing', () => {
    const all = '45;45;45;45';
    expect(deckRiseUnused(RECT, { roof_type: 'mansard', edge_slopes: all, deck_rise: '1' })).toBeNull();
    expect(deckRiseUnused(RECT, { roof_type: 'mansard', edge_slopes: all })).toBeNull();
    expect(deckRiseUnused(RECT, { roof_type: 'hip', edge_slopes: all, deck_rise: '1' })).toBe('not_mansard');
    expect(deckRiseUnused(RECT, { roof_type: 'mansard', deck_rise: '1' })).toBe('no_slope');
    expect(deckRiseUnused(RECT, { roof_type: 'mansard', edge_slopes: all, deck_rise: '3' })).toEqual({ apex: expect.closeTo(3, 9) });
  });
});

/** The deck height before there was a deck_rise. */
function oldCap(ring: P2[], steep: number): number {
  const xs = ring.map(p => p.x), ys = ring.map(p => p.y);
  const halfSpan = Math.min(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)) / 2;
  return halfSpan * 0.3 * Math.tan((steep * Math.PI) / 180);
}

describe('without a (usable) deck_rise nothing changes, to the last bit', () => {
  it('a mansard keeps its implied deck; 0, negative and non-numbers count as empty', () => {
    for (const ring of [RECT, L]) for (const deck_rise of [undefined, '', ' ', '0', '-1', 'abc']) {
      const n = ring.length;
      expect(roofInputFor(ring, { roof_type: 'mansard', slope: '35', deck_rise })).toEqual({ outline: ring, edgeSlopes: new Array(n).fill(55), cap: oldCap(ring, 55) });
      const edge_slopes = ring.map((_, i) => (i === 1 ? 0 : 50)).join(';');
      expect(roofInputFor(ring, { roof_type: 'mansard', edge_slopes, deck_rise }).cap).toBe(oldCap(ring, 50));
    }
  });

  it('other roof types ignore it', () => {
    for (const roof_type of ['flat', 'gable', 'hip', 'shed', 'extrusion']) {
      const attrs = { roof_type, slope: '35', profile: '0,0;3,1;6,0' };
      expect(roofInputFor(RECT, { ...attrs, deck_rise: '0.4' })).toEqual(roofInputFor(RECT, attrs));
    }
  });

  it('the roofs of the sample models: no deck, or the old one', () => {
    const root = join(__dirname, '../../../sample_data');
    let n = 0;
    const walk = (dir: string): void => {
      for (const f of readdirSync(dir)) {
        const p = join(dir, f);
        if (statSync(p).isDirectory()) { walk(p); continue; }
        if (f !== 'roof.csv') continue;
        const rings = new Map(parseGeoJsonFile(join(dir, 'roof.geojson')).features.map(x => [String(x.properties?.id), (x.geometry as { coordinates: number[][][] }).coordinates[0]]));
        for (const row of readCsv(p).rows) {
          const ring = rings.get(row.id)?.map(([x, y]) => ({ x, y }));
          if (!ring) continue;
          n++;
          expect(row.deck_rise).toBeUndefined();
          const input = roofInputFor(ring, row);
          expect(input.cap).toBe(row.roof_type === 'mansard' ? oldCap(cleanRing(ring), Math.max(...input.edgeSlopes)) : undefined);
        }
      }
    };
    walk(root);
    expect(n).toBeGreaterThan(0);
  });
});
