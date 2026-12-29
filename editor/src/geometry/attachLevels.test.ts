/** Which roof or slab a wall's top is attached to when several levels have one with the id it names. */
import { describe, expect, it } from 'vitest';
import '../elements/registerAll.ts';
import { buildGeometryContext } from '../adapters/svg/buildContext.ts';
import { wallGeometryFor } from '../elements/_lineWallShared.tsx';
import { attachChoices } from './attach.ts';
import { buildCrossLevelIndex } from '../model/crossLevel.ts';
import type { CanonicalElement, LineElement } from '../model/elements.ts';
import { takenIds } from '../model/takenIds.ts';
import { fc, memoryDataSource } from '../test/memoryDataSource.ts';
import { loadProject } from '../utils/loader.ts';
import { editorReducer, initialState } from '../state/editorReducer.ts';
import type { EditorState } from '../state/editorTypes.ts';
import { levelElements } from '../state/levelEdits.ts';
import { typicalFloors } from '../state/typicalFloors.ts';

const LEVELS = [1, 2, 3, 4, 5, 6, 7, 8];
/** Storeys of 4 m; slabs of 0.2 m, `[level, id, base_offset]`; one wall. */
async function open(slabs: [number, string, number?][], wall: { on: number; top?: string; to: string; offset?: string }): Promise<EditorState> {
  const files: Record<string, string> = { 'global/level.csv': `id,number,name,elevation\n${LEVELS.map(n => `lv-${n},${n},Level ${n},${(n - 1) * 4}`).join('\n')}\n` };
  for (const n of LEVELS) {
    const here = slabs.filter(s => s[0] === n);
    if (here.length === 0) continue;
    files[`lv-${n}/slab.csv`] = `id,number,function,thickness\n${here.map(s => `${s[1]},,floor,0.2`).join('\n')}\n`;
    files[`lv-${n}/slab.geojson`] = fc(here.map(([, id, base_offset = 0]) => ({ type: 'Feature', properties: { id, ...(base_offset ? { base_offset } : {}) }, geometry: { type: 'Polygon', coordinates: [[[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]]] } })));
  }
  files[`lv-${wall.on}/wall.csv`] = `id,number,thickness,top_level_id,top_attach_id\nw-1,,0.2,${wall.top ?? ''},${wall.to}\n`;
  files[`lv-${wall.on}/wall.geojson`] = fc([{ type: 'Feature', properties: { id: 'w-1', ...(wall.offset ? { base_offset: Number(wall.offset) } : {}) }, geometry: { type: 'LineString', coordinates: [[1, 5], [9, 5]] } }]);
  return { ...initialState, project: await loadProject(memoryDataSource(files)), currentLevel: 'lv-1' };
}
/** The top of wall `id` with each level open in turn: the same whichever it is. */
function top(s: EditorState, levelId: string, id = 'w-1'): number {
  const levels = s.project!.levels, level = levels.find(l => l.id === levelId)!, elements = levelElements(s, levelId);
  const tops = [undefined, ...levels].map(l => {
    const ctx = buildGeometryContext({ level, allLevels: levels, allElements: elements as Map<string, CanonicalElement>, crossLevel: buildCrossLevelIndex(s.project!, l && { levelId: l.id, elements: levelElements(s, l.id) }) });
    const f = wallGeometryFor(elements.get(id) as LineElement, ctx, 'wall')!;
    return Math.round((f.baseY + f.height) * 1000) / 1000;
  });
  expect(new Set(tops).size).toBe(1);
  return tops[0]!;
}
const same = (from: number, to: number, offset?: number) => LEVELS.filter(n => n >= from && n <= to).map((n): [number, string, number?] => [n, 'sl-3', offset]);

describe('several levels have a slab with the id', () => {
  it.each<[string, [number, string, number?][], Parameters<typeof open>[1], number]>([
    ['the only one, wherever it is, as before', [[5, 'sl-3']], { on: 3, top: 'lv-4', to: 'sl-3' }, 15.8],
    ['the wall\'s own floor is not its ceiling', same(4, 8), { on: 5, top: 'lv-6', to: 'sl-3' }, 19.8],
    ['a wall below them', same(4, 8), { on: 3, top: 'lv-4', to: 'sl-3' }, 11.8],
    ['no top level written: the next one up', same(4, 8), { on: 5, to: 'sl-3' }, 19.8],
    ['a level between that has none', same(4, 8).filter(s => s[0] !== 6), { on: 6, top: 'lv-7', to: 'sl-3' }, 23.8],
    ['a wall over several storeys', same(4, 8), { on: 5, top: 'lv-8', to: 'sl-3' }, 27.8],
    ['the last one, with another slab above: its own top', [...same(4, 7), [8, 'sl-9']], { on: 7, top: 'lv-8', to: 'sl-3' }, 28],
    ['a canopy on the wall\'s own level', same(4, 8, 3.5), { on: 5, top: 'lv-6', to: 'sl-3' }, 19.3],
  ])('%s', async (_, slabs, wall, z) => expect(top(await open(slabs, wall), `lv-${wall.on}`)).toBe(z));

  it('a new slab does not take the id a wall\'s top is attached to', async () => {
    const s = await open([[4, 'sl-1']], { on: 3, top: 'lv-4', to: 'sl-1' });
    expect(takenIds(s, 'lv-6').has('sl-1')).toBe(true);
  });
});

describe('the slabs are on a third level', () => {
  /** A wall of level a up to `top` (0 to 3 m), slabs `ss-1` on the levels named. */
  async function structure(levels: Record<string, number>, slabs: string[], top?: string): Promise<EditorState> {
    const files: Record<string, string> = {
      'global/level.csv': `id,number,name,elevation\n${Object.entries(levels).map(([id, z]) => `${id},${id},${id},${z}`).join('\n')}\n`,
      'a/wall.csv': `id,number,thickness,top_level_id,top_attach_id\nw-1,,0.2,${top ?? ''},ss-1\n`,
      'a/wall.geojson': fc([{ type: 'Feature', properties: { id: 'w-1' }, geometry: { type: 'LineString', coordinates: [[1, 5], [9, 5]] } }]),
    };
    for (const id of slabs) {
      files[`${id}/structure_slab.csv`] = 'id,number,function,thickness\nss-1,,floor,0.2\n';
      files[`${id}/structure_slab.geojson`] = fc([{ type: 'Feature', properties: { id: 'ss-1' }, geometry: { type: 'Polygon', coordinates: [[[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]]] } }]);
    }
    return { ...initialState, project: await loadProject(memoryDataSource(files)), currentLevel: 'a' };
  }
  const STRUCTURE = { a: 0, bs: 2.7, b: 3, cs: 5.7, c: 6 }, TWIN = { a: 0, b: 3, b2: 3, c: 6, c2: 6 };
  it.each<[string, Record<string, number>, string[], string | undefined, number, string | undefined]>([
    ['a structural level 0.3 m below the floor', STRUCTURE, ['bs', 'cs'], 'b', 2.5, 'bs'],
    ['the same, no top level written', STRUCTURE, ['bs', 'cs'], undefined, 2.5, 'bs'],
    ['two levels at one height, architecture and structure', TWIN, ['b2', 'c2'], 'b', 2.8, 'b2'],
    ['the nearest is a storey too high: the wall\'s own top', { a: 0, b: 3, c: 6, d: 9 }, ['c', 'd'], 'b', 3, undefined],
  ])('%s', async (_, levels, slabs, topLevel, z, choice) => {
    const s = await structure(levels, slabs, topLevel);
    expect(top(s, 'a')).toBe(z);
    // The list in the card has the one the wall meets
    const wall = levelElements(s, 'a').get('w-1') as LineElement;
    expect(attachChoices(wall, buildCrossLevelIndex(s.project!), { id: 'a', elevation: 0 }).map(e => e.levelId)).toEqual(choice ? [choice] : []);
  });
});

describe('a copied level', () => {
  it.each([1, 3])('%i copies above: the walls below them end where they did, under the copy; undone, all is as before', async count => {
    const s = await open([[2, 'sl-2'], [3, 'sl-3']], { on: 2, top: 'lv-3', to: 'sl-3' });
    const plan = typicalFloors(s, 'lv-2', count, 4, l => l.name)!;
    const next = editorReducer(s, { type: 'DUPLICATE_LEVEL', levelId: 'lv-2', copies: plan.copies, others: plan.others });
    const wall = levelElements(next, 'lv-2').get('w-1')!;
    expect([wall.attrs.top_level_id, top(next, 'lv-2')]).toEqual([plan.copies[0]!.id, 7.8]);
    expect(levelElements(next, plan.copies[0]!.id).get(wall.attrs.top_attach_id)?.tableName).toBe('slab');
    const back = editorReducer(next, { type: 'UNDO' });
    expect([levelElements(back, 'lv-2').get('w-1')!.attrs.top_attach_id, top(back, 'lv-2')]).toEqual(['sl-3', 7.8]);
  });

  it('nothing over the walls in the copy: they end at the level above', async () => {
    const s = await open([[3, 'sl-3']], { on: 2, top: 'lv-3', to: 'sl-3' });
    const plan = typicalFloors(s, 'lv-2', 1, 4, l => l.name)!;
    const next = editorReducer(s, { type: 'DUPLICATE_LEVEL', levelId: 'lv-2', copies: plan.copies, others: plan.others });
    expect([levelElements(next, 'lv-2').get('w-1')!.attrs.top_attach_id, top(next, 'lv-2')]).toEqual(['', 8]);
  });
});
