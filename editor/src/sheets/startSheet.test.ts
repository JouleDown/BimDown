import { describe, it, expect } from 'vitest';
import '../elements/registerAll.ts';
import { loadProject } from '../utils/loader.ts';
import { memoryDataSource, fc } from '../test/memoryDataSource.ts';
import { composeSheet, SheetDrawings } from '../export/drawing/sheetCompose.ts';
import { sheetsToCsv } from './sheetsIO.ts';
import { startSheets, type ViewSpec } from './startSheet.ts';
import { cropped, dragCrop } from './cropDrag.ts';
import type { SheetSet } from './sheetTypes.ts';

const box = (w: number, h: number) => fc([[[0, 0], [w, 0]], [[w, 0], [w, h]], [[w, h], [0, h]], [[0, h], [0, 0]]].map((coordinates, i) =>
  ({ type: 'Feature', properties: { id: `w-${i + 1}` }, geometry: { type: 'LineString', coordinates } })));
async function setup(w: number, h: number, lang: 'en' | 'zh' = 'zh') {
  const csv = 'id,number,thickness\nw-1,,0.2\nw-2,,0.2\nw-3,,0.2\nw-4,,0.2\n';
  const project = await loadProject(memoryDataSource({
    'project_metadata.json': JSON.stringify({ format_version: '3.0', units: 'm' }),
    'global/level.csv': 'id,number,name,elevation\nlv-1,1,Level 1,0\nlv-2,2,Level 2,3\n',
    'lv-1/wall.csv': csv, 'lv-1/wall.geojson': box(w, h), 'lv-2/wall.csv': csv, 'lv-2/wall.geojson': box(w / 2, h),
  }));
  return new SheetDrawings({ project, grids: [], lang, date: new Date(2026, 11, 23) });
}
const plan = (levelId: string): ViewSpec => ({ type: 'plan', levelId, viewId: '', schedule: '', discipline: 'architecture' });
const none: SheetSet = { sheets: [], viewports: [] };

describe('a new sheet with a view on it', () => {
  it('takes the paper and scale the building fits, with nothing outside the frame', async () => {
    for (const [w, h, paper, scale] of [[10, 8, 'A3', 50], [25, 15, 'A3', 100], [38, 28, 'A2', 100], [60, 45, 'A1', 100], [90, 60, 'A1', 150], [150, 90, 'A0', 200]] as const) {
      const drawings = await setup(w, h);
      const { set, ids } = startSheets(none, [plan('lv-1')], drawings);
      expect([w, h, set.sheets[0].paper, set.viewports[0].scale]).toEqual([w, h, paper, scale]);
      const c = composeSheet(set.sheets[0], set, drawings);
      expect([ids, c.outside, c.clipped, c.name]).toEqual([['sh-1'], [], [], '1 层建筑平面图']);
    }
  });

  it('gives every level a sheet of one size and scale; numbers go on, people and date are carried over', async () => {
    const drawings = await setup(25, 15);
    const one = startSheets(none, [plan('lv-1')], drawings).set;
    one.sheets[0] = { ...one.sheets[0], drawnBy: 'GS', checkedBy: 'NW', issueDate: '2026-12-01', revision: 'B' };
    const { set } = startSheets(one, [plan('lv-1'), plan('lv-2')], drawings);
    expect(set.sheets.map(s => [s.number, s.paper, s.drawnBy, s.checkedBy, s.issueDate, s.revision])).toEqual([
      ['A-101', 'A3', 'GS', 'NW', '2026-12-01', 'B'], ['A-102', 'A3', 'GS', 'NW', '2026-12-01', ''], ['A-103', 'A3', 'GS', 'NW', '2026-12-01', '']]);
    expect(set.viewports.map(v => [v.id, v.sheetId, v.scale])).toEqual([['vp-1', 'sh-1', 100], ['vp-2', 'sh-2', 100], ['vp-3', 'sh-3', 100]]);
    // The name follows the views and is not written down
    expect(sheetsToCsv(set.sheets)).not.toContain('平面图');
  });

  it('keeps the paper of the set', async () => {
    const drawings = await setup(25, 15);
    const one = startSheets(none, [plan('lv-1')], drawings).set;
    one.sheets[0] = { ...one.sheets[0], paper: 'A2' };
    expect(startSheets(one, [plan('lv-2')], drawings).set.sheets[1].paper).toBe('A2');
  });
});

describe('cropping by dragging an edge', () => {
  const full = { minX: 0, minY: 0, maxX: 10, maxY: 8 }, t = { pm: 0.1, center: { x: 5, y: 4 }, at: { x: 200, y: 100 } };

  it('moves that edge only, inside the view, and never to nothing', () => {
    expect(dragCrop(full, full, 'e', { x: 6, y: 99 }, 0.1)).toEqual({ ...full, maxX: 6 });
    expect(dragCrop(full, full, 'nw', { x: 2, y: 5 }, 0.1)).toEqual({ ...full, minX: 2, maxY: 5 });
    expect(dragCrop({ ...full, maxX: 6 }, full, 'e', { x: 50, y: 0 }, 0.1)).toEqual(full);
    expect(dragCrop(full, full, 'e', { x: -5, y: 0 }, 0.1)).toEqual({ ...full, maxX: 1 });
  });

  it('leaves what is drawn where it is on the paper; back at the edges the crop is gone', () => {
    expect(cropped({ ...full, maxX: 6 }, full, t)).toEqual({ crop: { ...full, maxX: 6 }, x: 180, y: 100 });
    expect(cropped(full, full, { pm: 0.1, center: { x: 3, y: 4 }, at: { x: 180, y: 100 } })).toEqual({ crop: undefined, x: 200, y: 100 });
  });
});
