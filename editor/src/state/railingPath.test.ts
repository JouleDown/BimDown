// @vitest-environment happy-dom
/** A railing along several corners: what it has between its ends goes with it, everywhere. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { buildClipboard, parseClipboard, pasteElements, serializeClipboard } from '../model/clipboard.ts';
import { pathPoints, type SpatialLineElement } from '../model/elements.ts';
import { offsetPatch, transformPatch } from '../model/modifyOps.ts';
import { elementsBounds, mirrorAcross, rotationAbout, type Xform } from '../model/transform.ts';
import { lineLength } from '../schedule/quantities.ts';
import { ProjectShell } from '../test/projectShell.ts';
import { taken } from '../test/taken.ts';
import type { EditorState } from './editorTypes.ts';
import { levelElements } from './levelEdits.ts';

vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} });

const rail = (id: string, coordinates: number[][]) => ({ type: 'Feature', properties: { id }, geometry: { type: 'LineString', coordinates } });
const U = [[0, 0, 3.5], [0, 4, 3.5], [3, 4, 4], [3, 0, 4]], RING = [[10, 0, 3], [14, 0, 3], [14, 4, 3], [10, 0, 3]];
const files = () => ({
  'project_metadata.json': JSON.stringify({ format_version: '3.0', units: 'm', spatial_z: 'absolute' }),
  'global/level.csv': 'id,number,name,elevation\nlv-1,1,L1,0\nlv-2,2,L2,3\nlv-3,3,L3,6\n',
  'lv-2/railing.csv': 'id,number,height\nr-1,1,1.1\nr-2,2,1.1\nr-3,3,1.1\n',
  'lv-2/railing.geojson': JSON.stringify({ type: 'FeatureCollection', features: [rail('r-1', U), rail('r-2', RING), rail('r-3', [[20, 0, 3], [24, 0, 3]])] }),
}) as Record<string, string>;
let p: ProjectShell;
beforeEach(async () => {
  p = await ProjectShell.open(files());
  await p.dispatch({ type: 'SET_LEVEL', levelId: 'lv-2' });
});
const saved = (id: string, level = 'lv-2') => JSON.parse(p.ds.files[`${level}/railing.geojson`]!).features.find((f: { properties: { id: string } }) => f.properties.id === id)?.geometry.coordinates;
const els = () => p.state.document!.elements;
const el = (id: string, s: EditorState = p.state) => s.document!.elements.get(id) as SpatialLineElement;
const by = (dx: number, dy: number, dz = 0) => U.map(([x, y, z]) => [x! + dx, y! + dy, z! + dz]);
const transform = (T: Xform, copy = false) => {
  const r = transformPatch(els(), ['r-1'], T, copy, taken(els()));
  return p.dispatch({ type: 'APPLY_PATCH', description: 'op', patches: r.patch }).then(() => r.select[0]!);
};

describe('a railing along corners', () => {
  it('is read and written with all of them, also when another one is edited', async () => {
    expect(pathPoints(el('r-1')).map(q => [q.x, q.y, q.z + 3])).toEqual(U);
    await p.dispatch({ type: 'UPDATE_ATTRS', id: 'r-3', attrs: { height: '0.9' } });
    expect([saved('r-1'), saved('r-2'), saved('r-3')]).toEqual([U, RING, [[20, 0, 3], [24, 0, 3]]]);
  });

  it('is as long as it goes, and as wide', () => {
    expect(lineLength(el('r-1'))).toBeCloseTo(4 + Math.hypot(3, 0.5) + 4);
    expect(lineLength(el('r-2'))).toBeCloseTo(8 + Math.hypot(4, 4));
    expect(elementsBounds([el('r-1')])!.maxY).toBeGreaterThanOrEqual(4);
  });

  it('moves as a whole, and back', async () => {
    await p.dispatch({ type: 'MOVE_ELEMENTS', ids: ['r-1'], dx: 1, dy: 2 });
    expect(saved('r-1')).toEqual(by(1, 2));
    await p.dispatch({ type: 'UNDO' });
    expect(saved('r-1')).toEqual(U);
  });

  it('turns, mirrors, and is copied so', async () => {
    await transform(rotationAbout({ x: 0, y: 0 }, 90));
    expect(saved('r-1')).toEqual(U.map(([x, y, z]) => [0 - y!, x, z]).map(r => r.map(v => v! + 0)));
    await p.dispatch({ type: 'UNDO' });
    const id = await transform(mirrorAcross({ x: 0, y: 0 }, { x: 0, y: 1 }), true);
    expect(id).not.toBe('r-1');
    expect([saved('r-1'), saved(id)]).toEqual([U, U.map(([x, y, z]) => [0 - x!, y, z])]);
  });

  it('is copied: beside, to a level, by the clipboard, with its level', async () => {
    await p.dispatch({ type: 'DUPLICATE_ELEMENTS', ids: ['r-1'], offset: { dx: 5, dy: 0 } });
    const copy = [...els().values()].find(e => e.tableName === 'railing' && !['r-1', 'r-2', 'r-3'].includes(e.id))!;
    expect(saved(copy.id)).toEqual(by(5, 0));
    await p.dispatch({ type: 'COPY_TO_LEVELS', ids: ['r-1'], levelIds: ['lv-3'] });
    const there = [...levelElements(p.state, 'lv-3').values()][0]!;
    expect(saved(there.id, 'lv-3')).toEqual(by(0, 0, 3));
    const levels = p.state.project!.levels;
    const clip = parseClipboard(serializeClipboard(buildClipboard(els(), ['r-1'], { project: 'm', levelId: 'lv-2', levels, units: 'm' })!))!;
    const { elements } = pasteElements(clip, 'lv-2', levels, taken(els()), { x: 0, y: 10 });
    await p.dispatch({ type: 'CREATE_ELEMENTS', elements });
    expect(saved(elements[0]!.id)).toEqual(by(0, 10));
    await p.dispatch({ type: 'DUPLICATE_LEVEL', levelId: 'lv-2', copies: [{ id: 'lv-9', number: '9', name: 'L9', elevation: 9 }] });
    expect(JSON.parse(p.ds.files['lv-9/railing.geojson']!).features.map((f: { geometry: { coordinates: unknown[] } }) => f.geometry.coordinates)).toContainEqual(by(0, 0, 6));
  });

  it('comes back when a deletion is undone', async () => {
    await p.dispatch({ type: 'DELETE_ELEMENTS', ids: ['r-1'] });
    expect(saved('r-1')).toBeUndefined();
    await p.dispatch({ type: 'UNDO' });
    expect(saved('r-1')).toEqual(U);
  });

  it('dragged by an end, only that end moves', async () => {
    await p.dispatch({ type: 'RESIZE_ELEMENT', id: 'r-1', changes: { end: { x: 3, y: 1 } } });
    expect(saved('r-1')).toEqual([...U.slice(0, 3), [3, 1, 4]]);
  });

  it('is raised as a whole when both ends are, one after the other or at once', async () => {
    await p.dispatch({ type: 'UPDATE_ATTRS', id: 'r-1', attrs: { start_z: '1.5' } }, { type: 'UPDATE_ATTRS', id: 'r-1', attrs: { end_z: '2' } });
    expect(saved('r-1')).toEqual(by(0, 0, 1));
    await p.dispatch({ type: 'UPDATE_ATTRS', id: 'r-1', attrs: { start_z: '0.5', end_z: '1' } });
    expect(saved('r-1')).toEqual(U);
  });

  it('is offset along all its sides', () => {
    for (const copy of [true, false]) {
      const r = offsetPatch(els(), 'r-1', 0.5, 1, copy, taken(els()));
      const next = [...(r as { patch: Map<string, SpatialLineElement> }).patch.values()][0]!;
      const inner = next.start.x > 0 ? 0.5 : -0.5;
      expect(pathPoints(next).map(q => [q.x, q.y, q.z])).toEqual([[inner, 0, 0.5], [inner, 4 - inner, 0.5], [3 - inner, 4 - inner, 1], [3 - inner, 0, 1]].map(r => r.map(v => expect.closeTo(v, 6))));
    }
  });

  it('is raised with its level, and stays through a change of level', async () => {
    await p.dispatch({ type: 'RENAME_LEVEL', levelId: 'lv-2', name: 'L2', elevation: 3.2 });
    expect(saved('r-1')).toEqual(by(0, 0, 0.2).map(r => r.map(v => Math.round(v * 1000) / 1000)));
    await p.dispatch({ type: 'SET_LEVEL', levelId: 'lv-1' }, { type: 'SET_LEVEL', levelId: 'lv-2' });
    expect(el('r-1').via).toHaveLength(2);
  });
});
