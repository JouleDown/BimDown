/**
 * Files changed by an AI run reach the open document, not only the project: a
 * document left as it was would be written back over them by its next save
 * (grids, deleted elements) or by the switch to 3D.
 */
import { describe, it, expect } from 'vitest';
import '../elements/registerAll.ts';
import { fc, memoryDataSource } from '../test/memoryDataSource.ts';
import { loadGrids, loadLayer, loadProject } from '../utils/loader.ts';
import { parseLevelLayers } from '../model/globalHosts.ts';
import { createDocument } from '../model/document.ts';
import { gridsToElements } from '../utils/gridBridge.ts';
import type { LineElement } from '../model/elements.ts';
import type { EditorAction, EditorState } from './editorTypes.ts';
import { editorReducer, initialState, settledDocument } from './editorReducer.ts';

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

  /** The wall layer as it is in `f` now, read again. */
  const readWalls = async (s: EditorState, f: Record<string, string>) =>
    editorReducer(s, { type: 'EXTERNAL_LAYER_UPDATE', levelId: 'lv-1', tableName: 'wall', layer: await loadLayer(memoryDataSource(f), 'lv-1', 'wall') });
  const at = (s: EditorState, id = 'w-1') => (s.document!.elements.get(id) as LineElement).start;

  it('a change goes under a drag in progress: kept, saved without it, committed on top, undone to it', async () => {
    const f = files();
    let s = await opened(f);
    const before = new Map([...s.document!.elements].filter(([id]) => id === 'w-1' || id === 'win-1'));
    const drag: EditorAction = { type: 'MOVE_ELEMENTS', ids: ['w-1'], dx: 0, dy: 2, preview: true };
    s = editorReducer(s, drag);
    f['lv-1/wall.csv'] = 'id,number,thickness\nw-1,AI,0.2\nw-2,2,0.2\n';
    f['lv-1/wall.geojson'] = fc(['w-1', 'w-2'].map((id, i) => ({ type: 'Feature', properties: { id }, geometry: { type: 'LineString', coordinates: [[0, i * 9], [10, i * 9]] } })));
    s = await readWalls(s, f);
    expect([at(s).y, s.document!.elements.get('w-1')!.attrs.number]).toEqual([2, 'AI']);
    expect((settledDocument(s)!.elements.get('w-1') as LineElement).start.y).toBe(0);
    s = editorReducer(s, drag);
    const cancelled = editorReducer(s, { type: 'CANCEL_PREVIEW' });
    expect([at(cancelled).y, at(cancelled, 'win-1').y, cancelled.document!.elements.has('w-2'), cancelled.lastMutation]).toEqual([0, 0, true, null]);
    const after = new Map([...before.keys()].map(id => [id, s.document!.elements.get(id)!]));
    s = editorReducer(s, { type: 'COMMIT_PREVIEW', description: 'Move', before, after });
    expect([at(s).y, at(s, 'win-1').y, s.preview]).toEqual([4, 4, null]);
    s = editorReducer(s, { type: 'UNDO' });
    expect([at(s).y, s.document!.elements.get('w-1')!.attrs.number, s.document!.elements.has('w-2')]).toEqual([0, 'AI', true]);
  });

  it('a layer that is not the dragged one leaves the drag as cancellable as before', async () => {
    const f = files();
    let s = editorReducer(await opened(f), { type: 'MOVE_ELEMENTS', ids: ['w-1'], dx: 0, dy: 2, preview: true });
    s = editorReducer(s, { type: 'EXTERNAL_LAYER_UPDATE', levelId: 'lv-1', tableName: 'window', layer: await loadLayer(memoryDataSource(f), 'lv-1', 'window') });
    s = editorReducer(s, { type: 'UPDATE_GRIDS', grids: s.grids, external: true });
    expect(at(s).y).toBe(2);
    s = editorReducer(s, { type: 'CANCEL_PREVIEW' });
    expect([at(s).y, at(s, 'win-1').y]).toEqual([0, 0]);
  });

  it('a wall deleted outside while it is dragged stays deleted', async () => {
    const f = files();
    let s = await opened(f);
    const before = new Map([['w-1', s.document!.elements.get('w-1')!]]);
    s = editorReducer(s, { type: 'MOVE_ELEMENTS', ids: ['w-1'], dx: 0, dy: 2, preview: true });
    delete f['lv-1/wall.csv']; delete f['lv-1/wall.geojson'];
    s = editorReducer(s, { type: 'EXTERNAL_LAYER_UPDATE', levelId: 'lv-1', tableName: 'wall', layer: null });
    s = editorReducer(s, { type: 'COMMIT_PREVIEW', description: 'Move', before, after: new Map([['w-1', null]]) });
    expect([s.document!.elements.has('w-1'), s.history.undoStack.length]).toEqual([false, 0]);
  });

  it('another tool or level ends the drag', async () => {
    const s = editorReducer(await opened(files()), { type: 'MOVE_ELEMENTS', ids: ['w-1'], dx: 0, dy: 2, preview: true });
    const t = editorReducer(s, { type: 'SET_TOOL', tool: 'pan' });
    expect([at(t).y, t.preview]).toEqual([0, null]);
  });

  it('undo of Add Level keeps a level that got content outside, and removes an empty one', async () => {
    const f = files();
    let s = await opened(f);
    s = editorReducer(s, { type: 'ADD_LEVEL', level: { id: 'lv-2', number: '2', name: 'L2', elevation: 3 } });
    f['global/level.csv'] += 'lv-2,2,L2,3\n';
    const reload = async () => { const ds = memoryDataSource(f); return editorReducer(s, { type: 'SET_PROJECT', model: 'm', project: await loadProject(ds), grids: await loadGrids(ds) }); };
    expect(editorReducer(await reload(), { type: 'UNDO' }).project!.levels.map(l => l.id)).toEqual(['lv-1']);
    f['lv-2/wall.csv'] = 'id,number,thickness\nw-9,9,0.2\n';
    f['lv-2/wall.geojson'] = wall(0).replace('w-1', 'w-9');
    expect(editorReducer(await reload(), { type: 'UNDO' }).project!.levels.map(l => l.id)).toEqual(['lv-1', 'lv-2']);
  });
});
