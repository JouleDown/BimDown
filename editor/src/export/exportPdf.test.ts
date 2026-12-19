import { describe, it, expect, vi } from 'vitest';
import '../elements/registerAll.ts';
import { loadProject, loadGrids } from '../utils/loader.ts';
import { memoryDataSource, fc } from '../test/memoryDataSource.ts';
import { buildPlanPdf } from './exportPdf.ts';
import { itemsBounds } from './drawing/plan.ts';
import { LAYERS } from './drawing/layers.ts';
import type { PlanAnnotator } from './drawing/annotations.ts';
import type { DrawItem } from './drawing/types.ts';

const line = (id: string, a: number[], b: number[]) =>
  ({ type: 'Feature', properties: { id }, geometry: { type: 'LineString', coordinates: [a, b] } });

/** A wall with two typed windows, as project db4xvqbz saved them: one width "NaN". */
const files = {
  'project_metadata.json': JSON.stringify({ format_version: '3.0', units: 'm', spatial_z: 'absolute', project_name: 'NaN' }),
  'global/level.csv': 'id,number,name,elevation\nlv-1,1,L1,0\n',
  'global/window_type.csv': 'id,name,width,height\nwnt-fixed-1980,Fixed 1.98,1.98,1.2\n',
  'lv-1/wall.csv': 'id,number,thickness\nw-5,,0.15\n',
  'lv-1/wall.geojson': fc([line('w-5', [0, 0], [10, 0])]),
  'lv-1/window.csv': 'id,number,host_id,position,base_offset,type_id,width\nwn-113,,w-5,3,1.1,wnt-fixed-1980,\nwn-114,,w-5,7,1.1,wnt-fixed-1980,NaN\n',
};

async function open() {
  const ds = memoryDataSource(files);
  return { project: await loadProject(ds), grids: await loadGrids(ds) };
}

describe('PDF plan export with broken numbers', () => {
  it('a window saved with width "NaN" exports at its type width (was "Invalid argument passed to jsPDF.scale")', async () => {
    const { project, grids } = await open();
    const rows = project.floors.get('lv-1')!.layers.find(l => l.tableName === 'window')!.csvRows;
    expect(rows.get('wn-114')!.width).toBe('1.98');
    const pdf = await buildPlanPdf(project, 'nan', { scope: 'all', grids, date: new Date(2026, 11, 18) });
    expect(pdf?.pages).toBe(1);
  });

  it('drawing items with non-finite geometry are left out of the sheet and its extent', async () => {
    const { project, grids } = await open();
    const nan: PlanAnnotator = ctx => ctx.add({ kind: 'path', layer: ctx.layer(LAYERS.grid), pts: [{ x: NaN, y: 0 }, { x: 1, y: 1 }], closed: false });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const pdf = await buildPlanPdf(project, 'nan', { scope: 'all', grids, annotators: [nan] });
    expect(pdf?.pages).toBe(1);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('non-finite'));
    warn.mockRestore();
    const items: DrawItem[] = [
      { kind: 'path', layer: 'x', pts: [{ x: 0, y: 0 }, { x: 2, y: 1 }], closed: false },
      { kind: 'circle', layer: 'x', center: { x: Infinity, y: 0 }, radius: 1 },
    ];
    expect(itemsBounds(items)).toEqual({ minX: 0, minY: 0, maxX: 2, maxY: 1 });
  });
});
