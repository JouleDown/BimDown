import { afterEach, expect, it } from 'vitest';
import type { ProjectData } from '../types.ts';
import { initialState } from './editorReducer.ts';
import { rootReducer } from './EditorContext.tsx';
import { currentView, viewReaders } from './keptView.ts';

const layer = (tableName: string, discipline: string) => ({ tableName, discipline, geojsonContent: '', csvRows: new Map([['x-1', { id: 'x-1' }]]) });
const project = {
  metadata: {}, globalLayers: [],
  levels: [{ id: 'lv-1', name: '1', elevation: 0 }, { id: 'lv-2', name: '2', elevation: 3 }],
  floors: new Map([['lv-1', { levelId: 'lv-1', levelName: '1', layers: [layer('wall', 'architecture'), layer('window', 'architecture')] }], ['lv-2', { levelId: 'lv-2', levelName: '2', layers: [layer('duct', 'mep')] }]]),
} as unknown as ProjectData;
const open = (state: object) => rootReducer({ ...initialState, ...state }, { type: 'SET_PROJECT', model: 'project', project, grids: [] });

afterEach(() => { viewReaders.shell = viewReaders.plan = viewReaders.camera = undefined; });

it('opens on the level, discipline and view it was left on elsewhere', () => {
  const s = open({ viewModePref: '2d', startAt: { level: 'lv-2', discipline: 'mep' } });
  expect([s.viewMode, s.currentLevel, s.activeDiscipline]).toEqual(['2d', 'lv-2', 'mep']);
});
it('a level that is not there leaves the usual start', () => {
  expect(open({ startAt: { level: 'gone', discipline: null } }).currentLevel).toBe(open({}).currentLevel);
});
it('hands over the view as data, without the name of the model', () => {
  expect(currentView()).toBeNull();
  viewReaders.shell = () => ({ mode: '3d', level: 'lv-1', discipline: null });
  viewReaders.camera = () => ({ model: 'draft', position: [1, 2, 3], target: [0, 0, 0] });
  expect(JSON.parse(JSON.stringify(currentView()))).toEqual({ mode: '3d', level: 'lv-1', discipline: null, camera: { position: [1, 2, 3], target: [0, 0, 0] } });
  viewReaders.shell = () => null; // nothing drawn
  expect(currentView()).toBeNull();
});
