import { describe, it, expect } from 'vitest';
import '../../elements/registerAll.ts';
import { loadProject, loadGrids } from '../../utils/loader.ts';
import { memoryDataSource, fc } from '../../test/memoryDataSource.ts';
import { buildPlanDrawing } from './plan.ts';
import type { Box, DrawItem } from './types.ts';

const line = (id: string, a: number[], b: number[]) =>
  ({ type: 'Feature', properties: { id }, geometry: { type: 'LineString', coordinates: [a, b] } });

/** Two 2 m wide rooms side by side, a 1.2 m wide stair room and grids 1 / 2 / A / B. */
const files = {
  'project_metadata.json': JSON.stringify({ format_version: '3.0', units: 'm', spatial_z: 'absolute' }),
  'global/level.csv': 'id,number,name,elevation\nlv-1,1,L1,0\nlv-2,2,L2,3\n',
  'global/grid.csv': 'id,number,start_x,start_y,end_x,end_y\ngr-1,1,0,-1,0,7\ngr-2,2,4,-1,4,7\ngr-3,A,-1,0,6,0\ngr-4,B,-1,6,6,6\n',
  'lv-1/wall.csv': `id,number,thickness\n${['w-1', 'w-2', 'w-3', 'w-4', 'w-5', 'w-6'].map(id => `${id},,0.2`).join('\n')}\n`,
  'lv-1/wall.geojson': fc([
    line('w-1', [0, 0], [5.4, 0]), line('w-2', [5.4, 0], [5.4, 6]), line('w-3', [5.4, 6], [0, 6]), line('w-4', [0, 6], [0, 0]),
    line('w-5', [2, 0], [2, 6]), line('w-6', [4, 0], [4, 6]),
  ]),
  'lv-1/space.csv': 'id,number,name,x,y\nsp-1,109,WC Women,1,3\nsp-2,110,WC Men,3,3\nsp-3,108,Stair,4.7,3\nsp-4,111,Twice,1,1\n',
  'lv-1/stair.csv': 'id,number,width,step_count\nst-1,,1.2,20\n',
  'lv-1/stair.geojson': fc([line('st-1', [4.7, 0.1, 0], [4.7, 5.9, 3])]),
};

type Text = Extract<DrawItem, { kind: 'text' }>;
const boxOf = (t: Text): Box => {
  const w = t.text.length * 0.72 * t.height;
  return { minX: t.at.x - w / 2, maxX: t.at.x + w / 2, minY: t.at.y - t.height / 2, maxY: t.at.y + t.height / 2 };
};
const hit = (a: Box, b: Box) => a.minX < b.maxX && b.minX < a.maxX && a.minY < b.maxY && b.minY < a.maxY;

async function plan(dimensions: boolean, scale = 100) {
  const ds = memoryDataSource(files);
  const project = await loadProject(ds);
  return buildPlanDrawing({ project, levelId: 'lv-1', grids: await loadGrids(ds), discipline: 'architecture', dimensions }, scale)!;
}

describe('room labels on a printed plan', () => {
  it('stay off the walls and off each other', async () => {
    const d = await plan(true);
    const labels = d.items.filter((i): i is Text => i.kind === 'text' && i.layer === 'A-AREA-IDEN' && !['UP', 'DN'].includes(i.text));
    expect(labels.map(l => l.text).join(' ')).toContain('Women');
    const walls = d.items.filter(i => i.kind === 'path' && i.layer === 'A-WALL-PATT').map(i => {
      const pts = (i as Extract<DrawItem, { kind: 'path' }>).pts;
      return { minX: Math.min(...pts.map(p => p.x)), maxX: Math.max(...pts.map(p => p.x)), minY: Math.min(...pts.map(p => p.y)), maxY: Math.max(...pts.map(p => p.y)) };
    });
    for (const l of labels) {
      for (const w of walls) expect(hit(boxOf(l), w), `${l.text} on a wall`).toBe(false);
      for (const o of labels) if (o !== l) expect(hit(boxOf(l), boxOf(o)), `${l.text} on ${o.text}`).toBe(false);
    }
  });

  it('a room filled by its stair is labelled beside the building, with a leader', async () => {
    const d = await plan(true);
    const stair = d.items.find((i): i is Text => i.kind === 'text' && i.text === 'Stair')!;
    expect(stair.at.x).toBeGreaterThan(5.5);
    expect(d.items.some(i => i.kind === 'path' && i.layer === 'A-AREA-IDEN' && i.pts.length === 2)).toBe(true);
  });

  it('a second room in the same area keeps its label without i18next ("text is not iterable")', async () => {
    const texts = (await plan(false)).items.flatMap(i => (i.kind === 'text' ? [i.text] : []));
    expect(texts).toEqual(expect.arrayContaining(['Twice', 'Redundant room']));
  });
});

describe('dimensions around a printed plan', () => {
  it('chains the grids and measures the walls face to face, only when asked', async () => {
    const dims = (d: { items: DrawItem[] }) => d.items.flatMap(i => (i.kind === 'text' && i.layer === 'G-ANNO-DIMS' ? [i.text] : []));
    expect(dims(await plan(true)).sort()).toEqual(['4000', '5600', '6000', '6200']);
    expect(dims(await plan(false))).toEqual([]);
  });

  it('leave the extent of a view on a sheet alone', async () => {
    // A placed view is centred on its extent: labels must not move it
    const b = (await plan(false)).bounds!;
    expect(b.minX + b.maxX).toBeCloseTo(5, 3);
  });
});
