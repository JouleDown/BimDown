/**
 * The rule: only the user's own edits have followers (floors on their walls,
 * beam systems, framing, dimensions, tags, hosted elements). A change from
 * outside is shown as it is and leaves nothing to save, whatever the user
 * edited last.
 */
import { describe, expect, it } from 'vitest';
import '../elements/registerAll.ts';
import { files as room } from '../test/annotationFixture.ts';
import { fc, memoryDataSource } from '../test/memoryDataSource.ts';
import { createDocument } from '../model/document.ts';
import { parseLevelLayers } from '../model/globalHosts.ts';
import type { CanonicalElement, LineElement, PolygonElement } from '../model/elements.ts';
import { gridsToElements } from '../utils/gridBridge.ts';
import { loadGrids, loadLayer, loadProject } from '../utils/loader.ts';
import { persistDocument, persistTypes } from '../utils/persist.ts';
import { rootReducer } from './EditorContext.tsx';
import { initialState } from './editorReducer.ts';
import type { EditorAction, EditorState } from './editorTypes.ts';

type Files = Record<string, string>;
const poly = (id: string, x0: number, y0: number, x1: number, y1: number) => ({
  type: 'Feature', properties: { id }, geometry: { type: 'Polygon', coordinates: [[[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]]] },
});
const line = (id: string, a: number[], b: number[]) => ({ type: 'Feature', properties: { id }, geometry: { type: 'LineString', coordinates: [a, b] } });
const point = (id: string, p: number[]) => ({ type: 'Feature', properties: { id }, geometry: { type: 'Point', coordinates: p } });
const WALLS = 'w-1;w-2;w-3;w-4';

/** The room with everything that follows something else. */
const model = (): Files => ({
  ...room(),
  'global/level.csv': 'id,number,name,elevation\nlv-1,1,L1,0\nlv-2,2,L2,3\n',
  'global/grid.csv': 'id,number,start_x,start_y,end_x,end_y\ngr-1,1,0,-1,0,6\n',
  'global/wall_type.csv': 'id,name,description,material,thickness\nwt-1,Brick,,brick,0.2\n',
  'global/beam_type.csv': 'id,name,description,shape,size_x,size_y,material\nbmt-1,B1,,rect,0.25,0.45,steel\n',
  'lv-1/wall.csv': room()['lv-1/wall.csv']!.replace('number,thickness', 'number,type_id,thickness').replace(/,,0\.2/g, ',,wt-1,'),
  'lv-1/slab.csv': `id,number,function,thickness,boundary_walls,boundary_face\nsl-1,S1,floor,0.2,${WALLS},centerline\n`,
  'lv-1/slab.geojson': fc([poly('sl-1', 0, 0, 10, 5)]),
  'lv-1/roof.csv': `id,number,roof_type,slope,thickness,boundary_walls,boundary_face,boundary_offset\nrf-1,R1,flat,0,0.2,${WALLS},centerline,0.5\n`,
  'lv-1/roof.geojson': fc([poly('rf-1', -0.5, -0.5, 10.5, 5.5)]),
  'lv-1/ceiling.csv': `id,number,boundary_walls,boundary_face\ncl-1,C1,${WALLS},centerline\n`,
  'lv-1/ceiling.geojson': fc([poly('cl-1', 0, 0, 10, 5)]),
  'lv-1/column.csv': 'id,number,shape,size_x,size_y\nc-1,C1,rect,0.4,0.4\n',
  'lv-1/column.geojson': fc([point('c-1', [20, 0])]),
  'lv-1/beam_system.csv': 'id,number,spacing,direction,type_id\nbs-1,BS1,2,90,bmt-1\n',
  'lv-1/beam_system.geojson': fc([poly('bs-1', 20, 10, 28, 16)]),
  'lv-1/beam.csv': 'id,number,type_id,beam_system_id\nbm-90,B1,bmt-1,\nbm-91,B2,bmt-1,bs-1\n',
  'lv-1/beam.geojson': fc([line('bm-90', [20, 0], [26, 0]), line('bm-91', [24, 10], [24, 16])]),
});

const at = (s: EditorState, id: string) => s.document!.elements.get(id)!;
const moveY = (f: Files, path: string, dy: number) => {
  const shift = (c: unknown): unknown => (Array.isArray(c) ? (typeof c[0] === 'number' ? [c[0], c[1] + dy] : c.map(shift)) : c);
  const g = JSON.parse(f[path]!);
  for (const x of g.features) x.geometry.coordinates = shift(x.geometry.coordinates);
  f[path] = JSON.stringify(g);
};

async function open(f: Files): Promise<EditorState> {
  const ds = memoryDataSource(f);
  const [project, grids] = await Promise.all([loadProject(ds), loadGrids(ds)]);
  const s = rootReducer(initialState, { type: 'SET_PROJECT', model: 'm', project, grids });
  const elements = [...parseLevelLayers(project, project.floors.get('lv-1')!.layers), ...gridsToElements(grids)];
  return rootReducer({ ...s, currentLevel: 'lv-1' }, { type: 'INIT_DOCUMENT', document: createDocument('lv-1', elements) });
}
/** What is shown, without attributes that are empty and drawing-only fields. */
const shown = (s: EditorState) => [...s.document!.elements.values()].sort((a, b) => a.id.localeCompare(b.id)).map(el => {
  const { id, tableName, attrs, start, end, vertices, position } = el as CanonicalElement & Partial<LineElement & PolygonElement & { position: unknown }>;
  return JSON.parse(JSON.stringify({ id, tableName, start, end, vertices, position, attrs: Object.fromEntries(Object.entries(attrs).filter(([k, v]) => v && k !== 'id').sort()) },
    (_, v) => (typeof v === 'number' ? Math.round(v * 1000) / 1000 : v)));
});

/** Edits with followers: [action, an element that must have followed]. */
const EDITS: Record<string, [(s: EditorState) => EditorAction, string[]]> = {
  'a moved wall': [() => ({ type: 'MOVE_ELEMENTS', ids: ['w-2'], dx: 2, dy: 0 }), ['sl-1', 'rf-1', 'cl-1', 'dm-1']],
  'a wall with its door moved': [() => ({ type: 'MOVE_ELEMENTS', ids: ['w-1'], dx: 0, dy: -1 }), ['sl-1', 'd-1', 'tg-2']],
  'a wall resized': [() => ({ type: 'UPDATE_ATTRS_MANY', ids: ['w-2'], attrs: { thickness: '0.4' } }), ['w-2']],
  'a column moved': [() => ({ type: 'MOVE_ELEMENTS', ids: ['c-1'], dx: 1, dy: 0 }), ['bm-90']],
  'a beam system respaced': [() => ({ type: 'UPDATE_ATTRS', id: 'lv-1:bs-1', attrs: { spacing: '3' } }), ['bm-91']],
  'a wall type edited': [s => ({ type: 'UPDATE_TYPES', types: { types: s.project!.types!.types.map(t => (t.id === 'wt-1' ? { ...t, values: { ...t.values, thickness: '0.3' } } : t)), saved: true } }), ['w-1']],
};

const layerChange = (path: string, change: (f: Files) => void) => ({ path, change });
const OUTSIDE: Record<string, { path?: string; change: (f: Files) => void }> = {
  ...Object.fromEntries(['slab', 'roof', 'ceiling', 'wall', 'beam', 'beam_system', 'column'].map(t =>
    [`the ${t} layer`, layerChange(`lv-1/${t}`, f => moveY(f, `lv-1/${t}.geojson`, 0.7))])),
  'a floor of the AI\'s own shape': layerChange('lv-1/slab', f => { f['lv-1/slab.geojson'] = fc([poly('sl-1', 0.4, 0.4, 9, 9)]); }),
  'a dimension': layerChange('lv-1/dimension', f => { f['lv-1/dimension.csv'] = f['lv-1/dimension.csv']!.replace(/^dm-1.*$/m, 'dm-1,1,1,8,1,w-4,w-2,0,-2,'); }),
  'a pinned tag': layerChange('lv-1/tag', f => { f['lv-1/tag.csv'] = 'id,host_id,x,y,content\ntg-1,sp-1,,,auto\ntg-2,d-1,7,-3,number\n'; }),
  'grids': { path: 'global/grid', change: f => { f['global/grid.csv'] += 'gr-2,2,5,-1,5,6\n'; } },
  'types': { change: f => { f['global/wall_type.csv'] = 'id,name,description,material,thickness\nwt-1,Brick,,brick,0.5\n'; f['global/beam_type.csv'] = f['global/beam_type.csv']!.replace('0.45', '0.6'); } },
  'levels': { change: f => { f['global/level.csv'] += 'lv-3,3,L3,6\n'; } },
  'the whole project': { change: f => { for (const t of ['wall', 'slab', 'column', 'beam_system']) moveY(f, `lv-1/${t}.geojson`, 1.3); } },
};

async function readOutside(s: EditorState, f: Files, path?: string): Promise<EditorState> {
  const ds = memoryDataSource(f);
  if (path === 'global/grid') return rootReducer(s, { type: 'UPDATE_GRIDS', grids: await loadGrids(ds), external: true });
  if (path) {
    const tableName = path.slice(5);
    return rootReducer(s, { type: 'EXTERNAL_LAYER_UPDATE', levelId: 'lv-1', tableName, layer: await loadLayer(ds, 'lv-1', tableName, 0, s.project!.types) });
  }
  return rootReducer(s, { type: 'SET_PROJECT', model: 'm', project: await loadProject(ds), grids: await loadGrids(ds) });
}

describe.each(Object.keys(EDITS))('after %s', edit => {
  const [action, followers] = EDITS[edit]!;
  /** The edited state, and the files as the editor saved them. */
  async function edited(): Promise<{ s: EditorState; f: Files; opened: EditorState }> {
    const f = model();
    const opened = await open(f);
    const s = rootReducer(opened, action(opened));
    const ds = memoryDataSource(f);
    await persistDocument(s.document!, ds, undefined, 0, s.project!.types);
    await persistTypes(s.project!.types!, ds);
    return { s, f, opened };
  }

  it('its followers follow, and undo takes them back', async () => {
    const { s, opened } = await edited();
    for (const id of followers) expect(s.document!.elements.get(id), id).not.toEqual(at(opened, id));
    expect(shown(rootReducer(s, { type: 'UNDO' }))).toEqual(shown(opened));
  });

  it.each(Object.keys(OUTSIDE))('a change from outside to %s is shown as it is and saves nothing', async kind => {
    const { change, path } = OUTSIDE[kind]!;
    const { s, f } = await edited();
    change(f);
    for (const p of path ? [path, undefined] : [undefined]) {
      const next = await readOutside(s, f, p);
      expect(next.lastMutation).toBe(s.lastMutation);
      expect(next.mutationLog).toBe(s.mutationLog);
      expect(shown(next)).toEqual(shown(await open(f)));
      expect(next.history.undoStack).toHaveLength(s.history.undoStack.length);
      // The user's next edit has followers again
      const moved = rootReducer(next, { type: 'MOVE_ELEMENTS', ids: ['w-2'], dx: 1, dy: 0 });
      expect((at(moved, 'rf-1') as PolygonElement).vertices).not.toEqual((at(next, 'rf-1') as PolygonElement).vertices);
    }
  });
});
