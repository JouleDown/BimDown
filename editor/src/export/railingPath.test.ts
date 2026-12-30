/** A railing along several corners is drawn and built along all of it. */
import { expect, it, vi } from 'vitest';
import '../elements/registerAll.ts';
import { memoryDataSource } from '../test/memoryDataSource.ts';
import { loadProject } from '../utils/loader.ts';
import { buildPlanDxfFiles } from './exportDxf.ts';
import { buildIfc } from './exportIfc.ts';

vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} });

const U = [[0, 0, 0], [0, 4, 0], [3, 4, 0], [3, 0, 0]], RING = [[10, 0, 0], [14, 0, 0], [14, 4, 0], [10, 0, 0]];
const project = () => loadProject(memoryDataSource({
  'project_metadata.json': JSON.stringify({ format_version: '3.0', units: 'm', spatial_z: 'absolute' }),
  'global/level.csv': 'id,number,name,elevation\nlv-1,1,L1,0\nlv-2,2,L2,3\n',
  'lv-1/railing.csv': 'id,number,height\nr-1,1,1.1\nr-2,2,1.1\n',
  'lv-1/railing.geojson': JSON.stringify({ type: 'FeatureCollection', features: [U, RING].map((coordinates, i) => ({ type: 'Feature', properties: { id: `r-${i + 1}` }, geometry: { type: 'LineString', coordinates } })) }),
}));

it('in the plan', async () => {
  const dxf = buildPlanDxfFiles(await project(), 'm').map(([, text]) => text).join('');
  const points = [...dxf.matchAll(/\n *10\n([-\d.]+)\n *20\n([-\d.]+)/g)].map(m => [Number(m[1]), Number(m[2])].map(v => Math.round(v * 10) / 10).join());
  for (const at of ['0,4', '3,4', '14,4', '14,0']) expect(points).toContain(at);
});

it('in IFC, also one that ends where it starts', async () => {
  const ifc = new TextDecoder().decode(await buildIfc(await project()));
  expect(ifc.match(/=IFCRAILING\(/g)).toHaveLength(2);
  const y = [...ifc.matchAll(/IFCCARTESIANPOINT\(\(([^)]*)\)\)/g)].map(m => m[1]!.split(',').map(Number));
  expect(Math.max(...y.map(c => c[1] ?? 0))).toBeGreaterThan(3.9);
});
