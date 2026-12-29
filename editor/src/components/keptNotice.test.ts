// @vitest-environment happy-dom
/** The notice of what an undo left has a button that picks it; the one of runs that went along has Undo. */
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it } from 'vitest';
import '../elements/registerAll.ts';
import type { EditorAction, EditorState } from '../state/editorTypes.ts';
import { EditorProvider, useEditorDispatch, useEditorState } from '../state/EditorContext.tsx';
import { fc, memoryDataSource } from '../test/memoryDataSource.ts';
import { DataSourceProvider } from '../utils/DataSourceContext.tsx';
import { createDocument } from '../model/document.ts';
import { loadGrids, loadLayer, loadProject } from '../utils/loader.ts';
import { parseLevelLayers } from '../model/globalHosts.ts';
import ModifyHost from './ModifyHost.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

it('picks what was left, each time', async () => {
  const line = (id: string, y: number) => ({ type: 'Feature', properties: { id }, geometry: { type: 'LineString', coordinates: [[0, y], [5, y]] } });
  const walls = (y: number) => fc([line('w-1', 0), line('w-2', y), line('w-3', y + 5)]);
  const ds = memoryDataSource({ 'global/level.csv': 'id,number,name,elevation\nlv-1,1,L1,0\n', 'lv-1/wall.csv': 'id,number,thickness\nw-1,1,0.2\nw-2,2,0.2\nw-3,3,0.2\n', 'lv-1/wall.geojson': walls(10) });
  let state!: EditorState, dispatch!: (a: EditorAction) => void;
  const Probe = () => { state = useEditorState(); dispatch = useEditorDispatch(); return null; };
  const host = document.body.appendChild(document.createElement('div')), root = createRoot(host);
  const send = (a: EditorAction) => act(async () => dispatch(a));
  await act(async () => root.render(createElement(DataSourceProvider, { ds, children: createElement(EditorProvider, { children: [createElement(Probe, { key: 1 }), createElement(ModifyHost, { key: 2 })] }) })));
  const project = await loadProject(ds);
  await send({ type: 'SET_PROJECT', model: 'm', project, grids: await loadGrids(ds) });
  await send({ type: 'INIT_DOCUMENT', document: createDocument('lv-1', parseLevelLayers(project, project.floors.get('lv-1')!.layers)) });
  await send({ type: 'MOVE_ELEMENTS', ids: ['w-1', 'w-2', 'w-3'], dx: 1, dy: 0 });
  ds.files['lv-1/wall.geojson'] = fc([{ ...line('w-1', 0), geometry: { type: 'LineString', coordinates: [[1, 0], [6, 0]] } }, line('w-2', 20), line('w-3', 25)]);
  await send({ type: 'EXTERNAL_LAYER_UPDATE', levelId: 'lv-1', tableName: 'wall', layer: await loadLayer(ds, 'lv-1', 'wall', 0) });
  const button = () => host.querySelector<HTMLButtonElement>('[data-testid="notice-action"]');
  for (let i = 0; i < 3; i++) {
    await send({ type: 'UNDO' });
    await act(async () => button()!.click());
    expect([[...state.selectedIds].sort(), button()]).toEqual([['w-2', 'w-3'], null]);
    await send({ type: 'CLEAR_SELECTION' });
    await send({ type: 'REDO' });
    expect(button()).toBeNull();
  }
  await act(async () => root.unmount());
});

it('runs that went along with a height: the notice undoes that edit, not a later one', async () => {
  const line = (id: string, a: number[], b: number[]) => ({ type: 'Feature', properties: { id }, geometry: { type: 'LineString', coordinates: [a, b] } });
  const ds = memoryDataSource({
    'global/level.csv': 'id,number,name,elevation\nlv-1,1,L1,0\n',
    'lv-1/mep_node.csv': 'id,base_offset\nn-1,2.5\n', 'lv-1/mep_node.geojson': fc([{ type: 'Feature', properties: { id: 'n-1' }, geometry: { type: 'Point', coordinates: [4, 0] } }]),
    'lv-1/duct.csv': 'id,system_type,size_x,size_y,from,to\nd-1,SA,0.3,0.2,,n-1\nd-2,SA,0.3,0.2,n-1,\n', 'lv-1/duct.geojson': fc([line('d-1', [0, 0, 2.5], [4, 0, 2.5]), line('d-2', [4, 0, 2.5], [8, 0, 2.5])]),
  });
  let state!: EditorState, dispatch!: (a: EditorAction) => void;
  const Probe = () => { state = useEditorState(); dispatch = useEditorDispatch(); return null; };
  const host = document.body.appendChild(document.createElement('div')), root = createRoot(host);
  const send = (a: EditorAction) => act(async () => dispatch(a));
  await act(async () => root.render(createElement(DataSourceProvider, { ds, children: createElement(EditorProvider, { children: [createElement(Probe, { key: 1 }), createElement(ModifyHost, { key: 2 })] }) })));
  const project = await loadProject(ds);
  await send({ type: 'SET_PROJECT', model: 'm', project, grids: await loadGrids(ds) });
  await send({ type: 'INIT_DOCUMENT', document: createDocument('lv-1', parseLevelLayers(project, project.floors.get('lv-1')!.layers)) });
  const button = () => host.querySelector<HTMLButtonElement>('[data-testid="notice-action"]');
  const node = () => state.document!.elements.get('n-1')!.attrs.base_offset;
  await send({ type: 'UPDATE_ATTRS', id: 'd-2', attrs: { start_z: '2.3' } });
  expect([node(), !!button()]).toEqual(['2.3', true]);
  await act(async () => button()!.click());
  expect([node(), state.history.undoStack.length, button()]).toEqual(['2.5', 0, null]);
  await send({ type: 'UPDATE_ATTRS', id: 'd-2', attrs: { start_z: '2.3' } });
  await send({ type: 'UPDATE_ATTRS', id: 'd-2', attrs: { size_x: '0.4' } });
  expect(button()).toBeNull();
  expect(node()).toBe('2.3');
  await act(async () => root.unmount());
});
