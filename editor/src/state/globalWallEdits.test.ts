import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createHarness, type Harness } from '../test/authorHarness.ts';
import { memoryDataSource } from '../test/memoryDataSource.ts';
import { loadProject } from '../utils/loader.ts';
import { createDocument } from '../model/document.ts';
import { elementOf, parseLevelLayers, snapElements } from '../model/globalHosts.ts';
import type { LineElement } from '../model/elements.ts';
import { selectTool } from '../tools/selectTool.ts';
import { startRelocate } from '../tools/relocateHostedTool.ts';
import { alignTool, enterModifyToolFor, offsetTool } from '../tools/modifyTools.ts';
import { splitTool, trimCornerTool, trimSingleTool } from '../tools/wallModifyTools.ts';
import { createNudge } from '../tools/nudge.ts';
import { showNotice } from './modifyUi.ts';

vi.mock('./modifyUi.ts', async original => ({ ...await original<object>(), showNotice: vi.fn() }));

const line = (id: string, a: number[], b: number[]) => ({ type: 'Feature', properties: { id }, geometry: { type: 'LineString', coordinates: [a, b] } });
const fc = (...features: object[]) => JSON.stringify({ type: 'FeatureCollection', features });

/** w-1 of global/ (y = 0) stands on lv-1; lv-1 has a wall with the same id (y = 40). */
let h: Harness;
beforeEach(async () => {
  const project = await loadProject(memoryDataSource({
    'project_metadata.json': JSON.stringify({ format_version: '3.0', units: 'm', spatial_z: 'absolute' }),
    'global/level.csv': 'id,number,name,elevation\nlv-1,1,L1,0\nlv-2,2,L2,3\nlv-3,3,L3,6\n',
    'global/wall.csv': 'id,number,thickness,base_level_id,top_level_id,height\nw-1,90,0.3,lv-1,lv-3,\n',
    'global/wall.geojson': fc(line('w-1', [0, 0], [12.345, 0])),
    'lv-1/wall.csv': 'id,number,thickness,base_offset,height\nw-1,1,0.2,0,3\n',
    'lv-1/wall.geojson': fc(line('w-1', [0, 40], [10, 40])),
  }));
  h = createHarness();
  h.dispatch({ type: 'SET_PROJECT', model: 'test', project, grids: [] });
  h.dispatch({ type: 'SET_LEVEL', levelId: 'lv-1' });
  h.dispatch({ type: 'INIT_DOCUMENT', document: createDocument('lv-1', parseLevelLayers(project, project.floors.get('lv-1')!.layers)) });
  vi.mocked(showNotice).mockClear();
});

const own = () => h.state.document!.elements.get('w-1') as LineElement;
const asWas = () => {
  expect(own().start).toEqual({ x: 0, y: 40 });
  expect([h.state.document!.elements.size, h.state.history.undoStack.length, h.state.preview ?? null]).toEqual([1, 0, null]);
};
/** The notices since last asked. */
const said = () => vi.mocked(showNotice).mock.calls.splice(0).map(c => c[0]).join();

describe('a multi-storey wall in the plan', () => {
  it('is itself, not the level\'s wall with the same id', () => {
    expect((elementOf('global:w-1', h.state.document, h.state.project) as LineElement).end).toEqual({ x: 12.345, y: 0 });
    expect((elementOf('lv-1:w-1', h.state.document, h.state.project) as LineElement).end).toEqual({ x: 10, y: 40 });
  });

  it.each([false, true])('says why a drag does not move it (Alt: %s)', altKey => {
    h.use(selectTool, 'global:w-1');
    h.drag([[5, 0], [5, 2], [5, 7]], { altKey });
    expect([...h.state.selectedIds]).toEqual(['global:w-1']);
    expect(said()).toBe('notice.globalElement');
    asWas();
  });

  it('stays when what is selected with it is dragged', () => {
    h.dispatch({ type: 'SELECT', ids: ['global:w-1', 'lv-1:w-1'], exact: true });
    h.use(selectTool, 'lv-1:w-1');
    h.drag([[5, 40], [5, 42], [5, 47]]);
    expect(said()).toBe('notice.globalElement');
    expect(own().start.y).toBeCloseTo(47, 0);
    expect(h.state.history.undoStack.length).toBe(1);
  });

  it('Move, Copy, Rotate and the arrow keys say why, and open nothing', () => {
    h.dispatch({ type: 'SELECT', ids: ['global:w-1'] });
    for (const mode of ['move', 'copy'] as const) {
      startRelocate(h.state, h.dispatch, mode);
      expect([said(), h.state.activeTool]).toEqual(['notice.globalElement', 'select']);
    }
    enterModifyToolFor(h.dispatch, h.state, 'rotate');
    expect([said(), h.state.activeTool]).toEqual(['notice.globalElement', 'select']);
    const nudge = createNudge(() => h.state, h.dispatch);
    expect(nudge.press('ArrowUp', false, 0.01)).toBe(false);
    expect(said()).toBe('notice.globalElement');
    nudge.press('ArrowUp', false, 0.01); // held down: said once
    expect(said()).toBe('');
    nudge.release('ArrowUp');
    asWas();
  });

  it.each([['Align', alignTool, 2], ['Offset', offsetTool, 1], ['Trim', trimCornerTool, 1], ['Split', splitTool, 1]] as const)('%s says why it does not change it', (_, tool, clicks) => {
    h.dispatch({ type: 'SET_DRAWING_STATE', state: { points: [], cursor: null, modify: {} } });
    if (clicks === 2) { h.use(tool, 'lv-1:w-1'); h.click(5, 40); }
    h.use(tool, 'global:w-1');
    h.click(5, 0);
    expect(said()).toBe('notice.globalElement');
    asWas();
  });

  it('is a line to align with or trim to', () => {
    h.dispatch({ type: 'SET_DRAWING_STATE', state: { points: [], cursor: null, modify: {} } });
    h.use(alignTool, 'global:w-1'); h.click(5, 0);
    h.use(alignTool, 'lv-1:w-1'); h.click(5, 40);
    expect(own().start.y).toBeCloseTo(0, 6);
    h.dispatch({ type: 'UNDO' });
    h.pick('wall'); h.click(3, 5); h.click(3, 9); h.done();
    h.dispatch({ type: 'SET_DRAWING_STATE', state: { points: [], cursor: null } });
    h.use(trimSingleTool); h.click(8, 0); h.click(3, 7);
    const w = [...h.state.document!.elements.values()].at(-1) as LineElement;
    expect(Math.min(w.start.y, w.end.y)).toBeCloseTo(0, 6);
    expect(said()).toBe('');
  });

  it('is snapped to while drawing', () => {
    h.pick('wall');
    h.click(12.3, 0.04);
    h.click(12.3, 5);
    h.done();
    const drawn = [...h.state.document!.elements.values()].at(-1) as LineElement;
    expect(drawn.start).toEqual({ x: 12.345, y: 0 });
    expect(snapElements(h.state)).toBe(snapElements(h.state));
  });
});
