import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../test/authorHarness.ts';
import { memoryDataSource } from '../test/memoryDataSource.ts';
import { loadProject } from '../utils/loader.ts';
import { createDocument } from '../model/document.ts';
import { globalLinesOnLevel, parseLevelLayers } from '../model/globalHosts.ts';
import { buildGeometryContext } from '../adapters/svg/buildContext.ts';
import { getElementModule } from '../elements/registry.ts';
import { drawnElements, getProcessedLayersFromDocument } from './selectors.ts';
import type { LineElement } from '../model/elements.ts';
import { clipboardFromSelection, copyToLevels, pasteAligned, pasteAtCursor } from './clipboardCommands.ts';
import { levelElements } from './levelEdits.ts';
import { setModifyOptions } from '../tools/modifyOptions.ts';
import { enterModifyToolFor, mirrorTool, pasteTool } from '../tools/modifyTools.ts';
import type { ToolContext } from '../tools/types.ts';
import { relocateHostedTool, startRelocate } from '../tools/relocateHostedTool.ts';

const line = (id: string, a: number[], b: number[]) => ({ type: 'Feature', properties: { id }, geometry: { type: 'LineString', coordinates: [a, b] } });
const fc = (...features: object[]) => JSON.stringify({ type: 'FeatureCollection', features });

/** w-90 (12 m, y = 0) in global/ stands on lv-1 and lv-2, not on lv-3; w-1 across it at x = 6 on lv-1 only. wn-1 and d-1 of lv-1 sit on w-90. */
let h: Harness;
beforeEach(async () => {
  const project = await loadProject(memoryDataSource({
    'project_metadata.json': JSON.stringify({ format_version: '3.0', units: 'm', spatial_z: 'absolute' }),
    'global/level.csv': 'id,number,name,elevation\nlv-1,1,L1,0\nlv-2,2,L2,3\nlv-3,3,L3,6\n',
    'global/wall.csv': 'id,number,thickness,base_level_id,top_level_id,height\nw-90,90,0.3,lv-1,lv-3,\n',
    'global/wall.geojson': fc(line('w-90', [0, 0], [12, 0])),
    'lv-1/wall.csv': 'id,number,thickness,base_offset,height\nw-1,1,0.2,0,3\n',
    'lv-1/wall.geojson': fc(line('w-1', [6, 0], [6, 5])),
    'lv-1/window.csv': 'id,number,host_id,position,width,height,base_offset\nwn-1,1,w-90,2,1.2,1.5,0.9\n',
    'lv-1/door.csv': 'id,number,host_id,position,width,height,base_offset,operation,hinge_position,swing_side\nd-1,1,w-90,4,0.9,2.1,0,single_swing,start,left\n',
  }));
  h = createHarness();
  h.dispatch({ type: 'SET_PROJECT', model: 'test', project, grids: [] });
  h.dispatch({ type: 'SET_LEVEL', levelId: 'lv-1' });
  h.dispatch({ type: 'INIT_DOCUMENT', document: createDocument('lv-1', parseLevelLayers(project, project.floors.get('lv-1')!.layers)) });
});
afterEach(() => setModifyOptions({ mirrorMode: 'pick', mirrorCopy: true }));

const select = (...ids: string[]) => h.dispatch({ type: 'SELECT', ids: ids.map(i => `lv-1:${i}`) });
const on = (level: string, table: string) => [...levelElements(h.state, level).values()].filter(e => e.tableName === table) as LineElement[];
const place = (e: LineElement) => [e.attrs.host_id, +(+e.attrs.position).toFixed(3)];

describe('doors and windows on a multi-storey wall', () => {
  it('Copy to levels puts them on it where it stands, and says what was left out elsewhere', () => {
    select('wn-1');
    expect(copyToLevels(h.state, h.dispatch, ['lv-2'])).toBe('notice.copiedToLevel');
    expect(on('lv-2', 'window').map(place)).toEqual([['w-90', 2]]);
    expect(copyToLevels(h.state, h.dispatch, ['lv-3'])).toBe('notice.insertsLeftOut');
    expect(on('lv-3', 'window')).toEqual([]);
    // A second time it says so, not that they were copied
    expect(copyToLevels(h.state, h.dispatch, ['lv-2'])).toBe('notice.alreadyThere');
  });

  it('Paste Aligned and Paste find it', () => {
    select('wn-1');
    const p = clipboardFromSelection(h.state)!;
    expect(pasteAligned(h.state, h.dispatch, p, { levels: ['lv-2'] })).toBeNull();
    expect(on('lv-2', 'window').map(place)).toEqual([['w-90', 2]]);
    pasteAtCursor(h.state, h.dispatch, p);
    h.use(pasteTool);
    h.click(9, 0);
    expect(on('lv-1', 'window').map(place)).toEqual([['w-90', 2], ['w-90', 9]]);
  });

  it('Mirror keeps the door on it, hinged on the other side', () => {
    select('d-1');
    enterModifyToolFor(h.dispatch, h.state, 'mirror', { mirrorMode: 'pick' });
    h.use(mirrorTool, 'lv-1:w-1');
    h.click(6, 3);
    const doors = on('lv-1', 'door');
    expect(doors.map(place)).toEqual([['w-90', 4], ['w-90', 8]]);
    expect(doors[1].attrs).toMatchObject({ hinge_position: 'end', swing_side: 'left' });
    // The wall itself stays in global/
    expect(on('lv-1', 'wall').map(w => w.id)).toEqual(['w-1']);
  });

  it('Copy, Move and Duplicate go along it', () => {
    select('wn-1');
    startRelocate(h.state, h.dispatch, 'copy');
    h.use(relocateHostedTool);
    h.click(8, 0);
    expect(on('lv-1', 'window').map(place)).toEqual([['w-90', 2], ['w-90', 8]]);
    startRelocate(h.state, h.dispatch, 'move');
    h.click(10, 0);
    expect(on('lv-1', 'window').map(place)).toEqual([['w-90', 2], ['w-90', 10]]);
    h.dispatch({ type: 'DUPLICATE_ELEMENTS', ids: ['wn-1'], offset: { dx: 5, dy: 0 } });
    expect(on('lv-1', 'window').map(place)).toEqual([['w-90', 2], ['w-90', 10], ['w-90', 7]]);
  });

  it('Duplicate level: they stay on it when it stands on the new level', () => {
    h.dispatch({ type: 'DUPLICATE_LEVEL', levelId: 'lv-1', copies: [{ id: 'lv-4', number: '4', name: 'Mezzanine', elevation: 1.5 }] });
    expect(on('lv-4', 'window').map(place)).toEqual([['w-90', 2]]);
    expect(on('lv-4', 'door').map(place)).toEqual([['w-90', 4]]);
  });

  it('the door and window tools place on it, on the open level, clear of what is there', () => {
    h.pick('door');
    h.click(8, 0.05);
    expect(on('lv-1', 'door').map(place)).toEqual([['w-90', 4], ['w-90', 8]]);
    h.pick('window');
    h.click(2, 0); // on wn-1: no room
    h.key('1'); h.key('Enter');
    expect(on('lv-1', 'window')).toHaveLength(1);
    h.click(10, 0);
    expect(on('lv-1', 'window').map(place)).toEqual([['w-90', 2], ['w-90', 10.05]]);
    // The wall itself stays in global/, and the other level has no new doors
    expect(on('lv-1', 'wall').map(w => w.id)).toEqual(['w-1']);
    expect(on('lv-2', 'door')).toEqual([]);
  });

  it('they place on it from another level it stands on, and not where it does not stand', () => {
    for (const [level, n] of [['lv-2', 1], ['lv-3', 0]] as const) {
      h.done();
      h.dispatch({ type: 'SET_LEVEL', levelId: level });
      h.dispatch({ type: 'INIT_DOCUMENT', document: createDocument(level, []) });
      h.pick('door');
      h.click(4, 0);
      expect(on(level, 'door').map(place), level).toEqual(n ? [['w-90', 4]] : []);
    }
  });

  it("moved in 3D: on it at the height it had, and never on a wall of another level that has an id of this one", () => {
    const click = (elementId: string, x: number, y: number) => {
      const ctx = { dispatch: h.dispatch, getState: () => h.state, setSnap: () => {}, screenToSvg: () => ({ x: 50, y: 50 }), screenToScenePoint: () => ({ elementId, x, y, elevation: 5 }) } as unknown as ToolContext;
      relocateHostedTool.onPointerDown!(ctx, { clientX: 0, clientY: 0, button: 0 } as React.PointerEvent);
    };
    select('wn-1');
    startRelocate(h.state, h.dispatch, 'move');
    click('lv-2:w-1', 6, 2);
    expect(on('lv-1', 'window').map(place)).toEqual([['w-90', 2]]);
    click('global:w-90', 9, 0);
    expect(on('lv-1', 'window').map(place)).toEqual([['w-90', 9]]);
    expect(on('lv-1', 'window')[0].attrs.base_offset).toBe('0.9');
  });

  it('the plan draws the wall on the levels it stands on, joined, with the opening in it', () => {
    const drawn = (level: string) => {
      const layers = getProcessedLayersFromDocument(h.state);
      const project = h.state.project!;
      const ctx = buildGeometryContext({
        level: project.levels.find(l => l.id === level)!, allLevels: project.levels,
        allElements: drawnElements(h.state.document!.elements, layers)!, levelGlobals: globalLinesOnLevel(project, level),
      });
      const w = layers.flatMap(l => l.elements).find(e => e.id === 'global:w-90');
      return w && (getElementModule('wall')!.geometry(w, ctx) as { segments: unknown[] }).segments.length;
    };
    expect(drawn('lv-1')).toBe(3); // split by the door (and the window, below the cut)
    for (const [level, n] of [['lv-2', 1], ['lv-3', undefined]] as const) {
      h.dispatch({ type: 'SET_LEVEL', levelId: level });
      h.dispatch({ type: 'INIT_DOCUMENT', document: createDocument(level, []) });
      expect(drawn(level), level).toBe(n);
    }
  });
});
