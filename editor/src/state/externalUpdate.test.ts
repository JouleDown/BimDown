/**
 * Files changed by an AI run reach the open document, not only the project: a
 * document left as it was would be written back over them by its next save
 * (grids, deleted elements) or by the switch to 3D.
 */
import { describe, it, expect } from 'vitest';
import '../elements/registerAll.ts';
import { fc, memoryDataSource } from '../test/memoryDataSource.ts';
import { loadGrids, loadLayer, loadProject } from '../utils/loader.ts';
import { savesSettled, trackSaves } from '../utils/pendingSaves.ts';
import { parseLevelLayers } from '../model/globalHosts.ts';
import { createDocument } from '../model/document.ts';
import { gridsToElements } from '../utils/gridBridge.ts';
import type { LineElement } from '../model/elements.ts';
import type { EditorState } from './editorTypes.ts';
import { editorReducer, initialState } from './editorReducer.ts';

const wall = (y: number) => fc([{ type: 'Feature', properties: { id: 'w-1' }, geometry: { type: 'LineString', coordinates: [[0, y], [10, y]] } }]);
const files = () => ({
  'global/level.csv': 'id,number,name,elevation\nlv-1,1,L1,0\n',
  'global/grid.csv': 'id,number,start_x,start_y,end_x,end_y\ngr-1,1,0,0,0,9\n',
  'lv-1/wall.csv': 'id,number,thickness\nw-1,1,0.2\n',
  'lv-1/wall.geojson': wall(0),
  'lv-1/window.csv': 'id,number,host_id,position,width\nwin-1,1,w-1,5,2\n',
} as Record<string, string>);

async function opened(f: Record<string, string>): Promise<EditorState> {
  const ds = memoryDataSource(f);
  const [project, grids] = await Promise.all([loadProject(ds), loadGrids(ds)]);
  const s = editorReducer(initialState, { type: 'SET_PROJECT', model: 'm', project, grids });
  const layers = project.floors.get('lv-1')!.layers;
  return editorReducer(s, { type: 'INIT_DOCUMENT', document: createDocument('lv-1', [...parseLevelLayers(project, layers), ...gridsToElements(grids)]) });
}
const ids = (s: EditorState) => [...s.document!.elements.keys()].sort();

describe('external changes and the open document', () => {
  it('a reload replaces the document of the open level, without a mutation to save', async () => {
    const f = files();
    let s = await opened(f);
    f['global/grid.csv'] += 'gr-2,2,5,0,5,9\n';
    f['lv-1/wall.geojson'] = wall(3);
    f['lv-1/column.csv'] = 'id,number,size_x,size_y\nc-1,1,0.3,0.3\n';
    f['lv-1/column.geojson'] = fc([{ type: 'Feature', properties: { id: 'c-1' }, geometry: { type: 'Point', coordinates: [1, 1] } }]);
    const ds = memoryDataSource(f);
    s = editorReducer(s, { type: 'SET_PROJECT', model: 'm', project: await loadProject(ds), grids: await loadGrids(ds) });
    expect(ids(s)).toEqual(['c-1', 'gr-1', 'gr-2', 'w-1', 'win-1']);
    expect((s.document!.elements.get('win-1') as LineElement).start.y).toBe(3);
    expect(s.visibleLayers.has('architecture/column')).toBe(true);
    expect(s.lastMutation).toBeNull();
  });

  it('a reload without the open level drops its document', async () => {
    const f = files();
    let s = await opened(f);
    f['global/level.csv'] = 'id,number,name,elevation\nground,1,Ground,0\n';
    s = editorReducer(s, { type: 'SET_PROJECT', model: 'm', project: await loadProject(memoryDataSource(f)), grids: [] });
    expect(s.currentLevel).toBe('ground');
    expect(s.document).toBeNull();
  });

  it('grids read from disk replace the document\'s; the editor\'s own save does not', async () => {
    const s = await opened(files());
    const grids = [...s.grids, { id: 'gr-2', number: '2', x1: 5, y1: 0, x2: 5, y2: 9 }];
    expect(ids(editorReducer(s, { type: 'UPDATE_GRIDS', grids, external: true }))).toContain('gr-2');
    expect(editorReducer(s, { type: 'UPDATE_GRIDS', grids }).document).toBe(s.document);
  });

  it('a layer read again: moved wall takes its window along, emptied and deleted layers go', async () => {
    const f = files();
    const s = await opened(f);
    const update = async (st: EditorState, tableName: string) =>
      editorReducer(st, { type: 'EXTERNAL_LAYER_UPDATE', levelId: 'lv-1', tableName, layer: await loadLayer(memoryDataSource(f), 'lv-1', tableName) });
    f['lv-1/wall.geojson'] = wall(3);
    const moved = await update(s, 'wall');
    expect((moved.document!.elements.get('win-1') as LineElement).start.y).toBe(3);
    f['lv-1/window.csv'] = 'id,number,host_id,position,width\n';
    expect(ids(await update(moved, 'window'))).toEqual(['gr-1', 'w-1']);
    delete f['lv-1/window.csv'];
    const gone = await update(moved, 'window');
    expect(ids(gone)).toEqual(['gr-1', 'w-1']);
    expect(gone.project!.floors.get('lv-1')!.layers.map(l => l.tableName)).toEqual(['wall']);
  });
});

describe('savesSettled', () => {
  it('waits for the writes in flight, failed ones included', async () => {
    let finish: (ok: boolean) => void = () => {};
    const ds = trackSaves({ ...memoryDataSource({}), saveFile: () => new Promise((res, rej) => { finish = ok => (ok ? res() : rej(new Error('offline'))); }) });
    for (const ok of [true, false]) {
      const save = ds.saveFile('a.csv', '').catch(() => {});
      let settled = false;
      const all = savesSettled(ds).then(() => { settled = true; });
      await Promise.resolve();
      expect(settled).toBe(false);
      finish(ok);
      await Promise.all([save, all]);
      expect(settled).toBe(true);
    }
  });
});
