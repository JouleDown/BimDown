// @vitest-environment happy-dom
/** Undo of a copied level whose walls end under a slab above, after someone else has changed such a wall. */
import { describe, expect, it } from 'vitest';
import '../elements/registerAll.ts';
import { buildGeometryContext } from '../adapters/svg/buildContext.ts';
import { wallGeometryFor } from '../elements/_lineWallShared.tsx';
import { buildCrossLevelIndex } from '../model/crossLevel.ts';
import type { CanonicalElement, LineElement } from '../model/elements.ts';
import { fc } from '../test/memoryDataSource.ts';
import { modelOf, modelOnDisk, ProjectShell } from '../test/projectShell.ts';
import { loadGrids, loadProject } from '../utils/loader.ts';
import type { EditorAction } from './editorTypes.ts';
import { levelElements } from './levelEdits.ts';
import { typicalFloors } from './typicalFloors.ts';

const slab = (id: string) => ({
  csv: `id,number,function,thickness\n${id},,floor,0.2\n`,
  geo: fc([{ type: 'Feature', properties: { id }, geometry: { type: 'Polygon', coordinates: [[[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]]] } }]),
});
const files = (): Record<string, string> => ({
  'project_metadata.json': JSON.stringify({ format_version: '3.0', units: 'm', spatial_z: 'absolute', project_name: 'P' }),
  'global/level.csv': 'id,number,name,elevation\nlv-1,1,Level 1,0\nlv-2,2,Level 2,4\nlv-3,3,Level 3,8\nlv-4,4,Level 4,12\n',
  ...Object.fromEntries(['lv-2', 'lv-3'].flatMap(lv => { const s = slab(lv === 'lv-2' ? 'sl-2' : 'sl-3'); return [[`${lv}/slab.csv`, s.csv], [`${lv}/slab.geojson`, s.geo]]; })),
  'lv-2/wall.csv': 'id,number,thickness,top_level_id,top_attach_id\nw-1,1,0.2,lv-3,sl-3\nw-2,2,0.2,lv-3,sl-3\n',
  'lv-2/wall.geojson': fc([['w-1', 3], ['w-2', 6]].map(([id, y]) => ({ type: 'Feature', properties: { id }, geometry: { type: 'LineString', coordinates: [[1, y], [9, y]] } }))),
});
const UNDO: EditorAction = { type: 'UNDO' }, REDO: EditorAction = { type: 'REDO' };
const set = (id: string, attrs: Record<string, string>): EditorAction => ({ type: 'UPDATE_ATTRS', id, attrs });

async function others(p: ProjectShell, levelId: string, ...actions: EditorAction[]) {
  const shell = await ProjectShell.open({ ...p.ds.files }), f = p.ds.files;
  await shell.dispatch({ type: 'SET_LEVEL', levelId }, ...actions);
  for (const k of new Set([...Object.keys(f), ...Object.keys(shell.ds.files)])) if (shell.ds.files[k] === undefined) delete f[k]; else f[k] = shell.ds.files[k]!;
  await p.dispatch({ type: 'SET_PROJECT', model: 'm', project: await loadProject(p.ds), grids: await loadGrids(p.ds) });
}
async function copied(count: number) {
  const p = await ProjectShell.open(files());
  await p.dispatch({ type: 'SET_LEVEL', levelId: 'lv-2' });
  const plan = typicalFloors(p.state, 'lv-2', count, 4, l => l.name)!;
  await p.dispatch({ type: 'DUPLICATE_LEVEL', levelId: 'lv-2', copies: plan.copies, others: plan.others });
  return { p, copies: plan.copies.map(c => c.id) };
}
const wall = (p: ProjectShell, id: string, lv = 'lv-2') => levelElements(p.state, lv).get(id) as LineElement;
function top(p: ProjectShell, id: string, lv = 'lv-2') {
  const levels = p.state.project!.levels;
  const ctx = buildGeometryContext({ level: levels.find(l => l.id === lv)!, allLevels: levels, allElements: levelElements(p.state, lv) as Map<string, CanonicalElement>, crossLevel: buildCrossLevelIndex(p.state.project!, p.state.document ?? undefined) });
  const f = wallGeometryFor(wall(p, id, lv), ctx, 'wall')!;
  return Math.round((f.baseY + f.height) * 1000) / 1000;
}
const look = (p: ProjectShell) => ({
  levels: p.state.project!.levels.map(l => l.elevation), notice: p.state.refusal ? [p.state.refusal.key, p.state.refusal.values?.count] : undefined,
  walls: ['w-1', 'w-2'].map(id => (!wall(p, id) ? 'global' : [wall(p, id).attrs.top_level_id, wall(p, id).attrs.top_attach_id, top(p, id)])),
});
const saved = async (p: ProjectShell) => expect(await modelOnDisk(p.ds.files)).toEqual(modelOf(p.state));

describe.each([1, 3])('%i copies, and someone else', count => {
  const kept = ['notice.othersKept', 1];
  // w-1 with the copies and without them, and the notice; w-2 is always as the step has it
  it.each<[string, Record<string, string>, unknown, unknown, unknown]>([
    ['made w-1 thicker: all goes back', { thickness: '0.3' }, ['copy', 'slab', 7.8], ['lv-3', 'sl-3', 7.8], undefined],
    ['took w-1 off the slab: it stays off, and ends at the level above', { top_attach_id: '' }, ['copy', '', 8], ['lv-3', '', 8], kept],
    ['made w-1 two storeys high: it stays so', { top_attach_id: '', top_level_id: 'lv-4' }, 'global', 'global', kept],
  ])('%s', async (_, change, withCopies, without, notice) => {
    const { p, copies } = await copied(count);
    await others(p, 'lv-2', set('w-1', change));
    const names = (w: unknown) => (Array.isArray(w) ? w.map(v => (v === copies[0] ? 'copy' : levelElements(p.state, copies[0]!).get(v as string)?.tableName ?? v)) : w);
    expect(look(p).walls.map(names)).toEqual([withCopies, ['copy', 'slab', 7.8]]);
    for (const step of [UNDO, REDO, UNDO]) {
      await p.dispatch(step);
      const { levels, walls, notice: said } = look(p);
      if (step === UNDO) expect([levels, walls, said]).toEqual([[0, 4, 8, 12], [without, ['lv-3', 'sl-3', 7.8]], notice]);
      else expect([levels.length, walls.map(names), said]).toEqual([4 + count, [withCopies, ['copy', 'slab', 7.8]], notice]);
      await saved(p);
    }
  });

  it('changed a wall of the copy: it stays, with its level', async () => {
    const { p, copies } = await copied(count);
    const id = [...levelElements(p.state, copies[0]!).values()].find(e => e.tableName === 'wall')!.id;
    await others(p, copies[0]!, set(id, { thickness: '0.35' }));
    await p.dispatch(UNDO);
    expect([wall(p, id, copies[0]).attrs.thickness, look(p).notice]).toEqual(['0.35', kept]);
    await saved(p);
  });
});
