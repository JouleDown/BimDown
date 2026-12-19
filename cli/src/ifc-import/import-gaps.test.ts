import { describe, it, expect, beforeAll } from 'vitest';
import * as W from 'web-ifc';
import { importIfc } from './index.js';
import { fixtureIfc } from './fixture.test-util.js';

let api: W.IfcAPI;
beforeAll(async () => {
  api = new W.IfcAPI();
  await api.Init();
  api.SetLogLevel(W.LogLevel.LOG_LEVEL_OFF);
});

const enc = (s: string) => new TextEncoder().encode(s);
const csvRows = (text: string | undefined) => {
  if (!text) return [];
  const [head, ...body] = text.trim().split('\n');
  const h = head.split(',');
  return body.map(l => Object.fromEntries(l.split(',').map((v, i) => [h[i], v])));
};

describe('IFC import gaps', () => {
  it('keeps openings stacked one above the other on a tall wall, drops a repeated one', () => {
    const ifc = fixtureIfc({
      walls: [{ from: [0, 0], to: [10000, 0], thickness: 300, height: 7000 }],
      extra: ({ add, guid, box, placeAt, shape, storey, walls }) => {
        const wall = walls[0];
        const op = (key: string, z: number) => {
          const o = add(`IFCOPENINGELEMENT(${guid(key)},$,'Opening',$,$,${placeAt(0, 0, 1, 0, storey, z)},${shape([box(5000, 0, 2000, 400, 1500)])},$)`);
          add(`IFCRELVOIDSELEMENT(${guid('v' + key)},$,$,$,${wall},${o})`);
          return o;
        };
        op('low', 800); op('high', 4700); op('lowAgain', 800);
        return [];
      },
    });
    const { files, report } = importIfc(api, enc(ifc));
    const ops = csvRows(files['lv-1/opening.csv']);
    expect(ops.map(o => o.base_offset).sort()).toEqual(['0.8', '4.7']);
    const cls = report.classes.find(c => c.ifcClass === 'IfcOpeningElement')!;
    expect(cls.skipped).toEqual([{ reason: 'same cut as another door / window / opening on the wall', count: 1 }]);
  });

  it('shows a glazed roof (plates and members) with its IFC bodies in 3D', () => {
    const ifc = fixtureIfc({
      walls: [{ from: [0, 0], to: [10000, 0], thickness: 200 }],
      upperStorey: 3000,
      extra: ({ add, guid, box, placeAt, shape, storey }) => {
        const roof = add(`IFCROOF(${guid('glazing')},$,'Dachverglasung:Dachverglasung:1',$,$,${placeAt(0, 0, 1, 0, storey, 3000)},$,$,.FLAT_ROOF.)`);
        const plate = add(`IFCPLATE(${guid('pane')},$,'Glas',$,$,${placeAt(0, 0, 1, 0, storey, 3000)},${shape([box(2000, 2000, 2000, 2000, 20)])},$)`);
        const member = add(`IFCMEMBER(${guid('mull')},$,'Pfosten',$,$,${placeAt(0, 0, 1, 0, storey, 3000)},${shape([box(2000, 1000, 2000, 60, 120)])},$)`);
        add(`IFCRELAGGREGATES(${guid('agg')},$,$,$,${roof},(${plate},${member}))`);
        return [roof];
      },
    });
    const { files, assets } = importIfc(api, enc(ifc));
    const [roof] = csvRows(files['lv-1/roof.csv']);
    expect(roof.mesh_file).toBe(`mesh/${roof.id}.glb`);
    expect(assets[roof.mesh_file].length).toBeGreaterThan(100);
    // Off: the flat roof polygon only
    const off = importIfc(api, enc(ifc), { meshes: false });
    expect(csvRows(off.files['lv-1/roof.csv'])[0].mesh_file ?? '').toBe('');
  });

  it('meets a wall run interrupted by a two-leaf wall halfway, without the pieces overlapping', () => {
    const ifc = fixtureIfc({
      walls: [
        { from: [0, 0], to: [4000, 0], thickness: 100 },
        { from: [9000, 0], to: [4600, 0], thickness: 100 },
        { from: [4150, -2000], to: [4150, 2000], thickness: 300 },
        { from: [4450, -2000], to: [4450, 2000], thickness: 300 },
      ],
    });
    const { files } = importIfc(api, enc(ifc));
    const lines = (JSON.parse(files['lv-1/wall.geojson']!).features as { geometry: { coordinates: number[][] } }[])
      .map(f => f.geometry.coordinates).filter(c => c.every(p => Math.abs(p[1]) < 0.01));
    const spans = lines.map(c => [Math.min(c[0][0], c[1][0]), Math.max(c[0][0], c[1][0])]).sort((a, b) => a[0] - b[0]);
    expect(spans).toHaveLength(2);
    expect(spans[0][1]).toBeLessThanOrEqual(spans[1][0] + 1e-6);
    expect(spans[0][1]).toBeCloseTo(4.15);
    expect(spans[1][0]).toBeCloseTo(4.45);
  });
});
