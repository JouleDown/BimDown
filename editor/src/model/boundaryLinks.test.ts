/** `boundary_walls`: a copied floor belongs to the copied walls or to none, and an outline changes only when its walls do. */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { signedArea } from '../geometry/roomArea.ts';
import { createDocument } from './document.ts';
import { parseLayer } from './parse.ts';
import { parseCsv } from '../utils/csv.ts';
import { createHarness, type Harness } from '../test/authorHarness.ts';
import { clipboardFromSelection, pasteAligned } from '../state/clipboardCommands.ts';
import { levelElements } from '../state/levelEdits.ts';
import { takenIds } from './takenIds.ts';
import { arrayPatch, linearArrayTransforms, offsetPatch, transformPatch } from './modifyOps.ts';
import { mirrorAcross } from './transform.ts';
import { cloneElements, retargetLevelAttrs } from './copySet.ts';
import { taken } from '../test/taken.ts';
import type { CanonicalElement, PolygonElement } from './elements.ts';

const LEVELS = [0, 3, 6].map((elevation, i) => ({ id: `lv-${i + 1}`, number: String(i + 1), name: `L${i + 1}`, elevation }));
const WALLS = ['w-2', 'w-3', 'w-4', 'w-5'];
/** Four walls w-2 … w-5 (w-1 was deleted) round a floor linked to them; `links` in place of that. */
function room(links = WALLS.join(';'), table = 'slab'): Harness {
  const h = createHarness(LEVELS);
  h.pick('wall'); h.click(-20, 0); h.click(-20, 5); h.done();
  h.pick('wall'); for (const [x, y] of [[0, 0], [10, 0], [10, 6], [0, 6], [0, 0]]) h.click(x!, y!); h.done();
  h.dispatch({ type: 'DELETE_ELEMENTS', ids: ['lv-1:w-1'] });
  const floor = {
    id: 'sl-1', tableName: table, discipline: 'architecture', geometry: 'polygon', vertices: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 6 }, { x: 0, y: 6 }],
    attrs: { id: 'sl-1', thickness: '0.2', boundary_walls: links, boundary_face: 'centerline' },
  } as unknown as CanonicalElement;
  h.dispatch({ type: 'APPLY_PATCH', description: 'floor', patches: new Map([['sl-1', floor]]) });
  return h;
}
const all = [...WALLS, 'sl-1'];
const on = (h: Harness, level = 'lv-1') => levelElements(h.state, level);
const floors = (els: ReadonlyMap<string, CanonicalElement>) => [...els.values()].filter(e => e.tableName === 'slab') as PolygonElement[];
const box = (f: PolygonElement) => [Math.min(...f.vertices.map(v => v.x)), Math.min(...f.vertices.map(v => v.y)), Math.max(...f.vertices.map(v => v.x)), Math.max(...f.vertices.map(v => v.y))].map(v => Math.round(v * 1000) / 1000 + 0);

describe('a copied floor', () => {
  const copies: Record<string, (h: Harness, ids: string[]) => ReadonlyMap<string, CanonicalElement>> = {
    'copied beside it': (h, ids) => { h.dispatch({ type: 'DUPLICATE_ELEMENTS', ids: ids.map(i => `lv-1:${i}`), offset: { dx: 40, dy: 0 } }); return on(h); },
    'dragged with Alt': (h, ids) => {
      const copy = { type: 'DUPLICATE_ELEMENTS' as const, ids: ids.map(i => `lv-1:${i}`) };
      for (const dx of [7, 25]) h.dispatch({ ...copy, offset: { dx, dy: 0 }, preview: 'total' });
      h.dispatch({ type: 'CANCEL_PREVIEW' }); h.dispatch({ ...copy, offset: { dx: 40, dy: 0 } });
      return on(h);
    },
    'copied in 3D with another level open': (h, ids) => { h.dispatch({ type: 'SET_LEVEL', levelId: 'lv-2' }); h.dispatch({ type: 'DUPLICATE_ELEMENTS', ids: ids.map(i => `lv-1:${i}`), offset: { dx: 40, dy: 0 } }); return on(h); },
    'mirrored as a copy': (h, ids) => { h.dispatch({ type: 'APPLY_PATCH', description: 'x', patches: transformPatch(on(h), ids, mirrorAcross({ x: 30, y: 0 }, { x: 0, y: 1 }), true, takenIds(h.state, 'lv-1')).patch }); return on(h); },
    'in an array': (h, ids) => { h.dispatch({ type: 'APPLY_PATCH', description: 'x', patches: arrayPatch(on(h), ids, linearArrayTransforms({ x: 40, y: 0 }, 2, false), takenIds(h.state, 'lv-1')).patch }); return on(h); },
    'pasted on another level': (h, ids) => { h.dispatch({ type: 'SELECT', ids: ids.map(i => `lv-1:${i}`) }); pasteAligned(h.state, h.dispatch, clipboardFromSelection(h.state)!, { levels: ['lv-2'] }); return on(h, 'lv-2'); },
    'copied to a level': (h, ids) => { h.dispatch({ type: 'COPY_TO_LEVELS', ids, levelIds: ['lv-2'] }); return on(h, 'lv-2'); },
    'on a duplicated level': h => { h.dispatch({ type: 'DUPLICATE_LEVEL', levelId: 'lv-1', copies: [{ id: 'lv-9', number: '9', name: 'N', elevation: 20 }] }); return on(h, 'lv-9'); },
  };
  it.each(Object.entries(copies))('%s with its walls follows the copies, each side its own', (_, copy) => {
    const h = room(), els = copy(h, all);
    const f = floors(els).at(-1)!, links = f.attrs.boundary_walls!.split(';');
    expect(links).toHaveLength(4);
    if (els.size > 5) for (const id of links) expect(WALLS).not.toContain(id);
    const sides = links.map(id => { const w = els.get(id) as unknown as { start: { x: number; y: number }; end: { x: number; y: number } }; return [w.start, w.end]; });
    for (const p of sides.flat()) expect(f.vertices.some(v => Math.hypot(v.x - p.x, v.y - p.y) < 1e-6)).toBe(true);
  });

  it.each(Object.entries(copies).filter(([k]) => !k.includes('duplicated')))('%s without all of its walls keeps its outline and no link', (_, copy) => {
    for (const ids of [['sl-1'], ['sl-1', 'w-2', 'w-3', 'w-4']]) expect(floors(copy(room(), ids)).at(-1)!.attrs.boundary_walls).toBe('');
  });

  it('stays where it is when a wall of the original moves; the original follows', () => {
    const h = room();
    copies['copied beside it']!(h, all);
    h.dispatch({ type: 'MOVE_ELEMENTS', ids: ['lv-1:w-2'], dx: 0, dy: -2 });
    expect(floors(on(h)).map(box)).toEqual([[0, -2, 10, 6], [40, 0, 50, 6]]);
  });

  it('a multi-storey stair keeps its number of storeys; a beam offset as a copy leaves its beam system', () => {
    expect(retargetLevelAttrs({ multistory_top_level_id: 'lv-2' }, 'lv-1', 'lv-2', LEVELS).multistory_top_level_id).toBe('lv-3');
    expect(retargetLevelAttrs({ multistory_top_level_id: 'lv-3' }, 'lv-1', 'lv-3', LEVELS).multistory_top_level_id).toBe('');
    const beam = { id: 'bm-1', tableName: 'beam', discipline: 'structure', geometry: 'line', start: { x: 0, y: 0 }, end: { x: 5, y: 0 }, strokeWidth: 0.2, attrs: { beam_system_id: 'bs-1' } } as unknown as CanonicalElement;
    const els = new Map([['bm-1', beam]]);
    const r = offsetPatch(els, 'bm-1', 1, 1, true, taken(els));
    if (r && 'patch' in r) expect([...r.patch.values()][0]!.attrs.beam_system_id).toBeUndefined();
    expect([...cloneElements(els, ['bm-1'], { taken: taken(els) }).clones.values()][0]!.attrs.beam_system_id).toBe('');
  });
});

describe('an outline linked to walls', () => {
  it('stays as it is when a wall gets a number or a height; follows its thickness', () => {
    // (picked from walls a hand's breadth away from where they are now)
    const h = room(), f = () => floors(on(h))[0]!;
    h.dispatch({ type: 'APPLY_PATCH', description: 'x', patches: new Map([['sl-1', { ...f(), vertices: f().vertices.map(v => ({ x: v.x, y: v.y + 0.1 })), attrs: { ...f().attrs, boundary_walls: WALLS.join(';'), boundary_face: 'interior' } } as CanonicalElement]]) });
    const link = { ...f(), attrs: { ...f().attrs, boundary_walls: WALLS.join(';') } } as CanonicalElement;
    h.dispatch({ type: 'APPLY_PATCH', description: 'x', patches: new Map([['sl-1', link]]) });
    const was = f().vertices;
    h.dispatch({ type: 'UPDATE_ATTRS', id: 'w-2', attrs: { number: '7' } });
    h.dispatch({ type: 'UPDATE_ATTRS', id: 'w-3', attrs: { height: '2' } });
    expect(f().vertices).toEqual(was);
    h.dispatch({ type: 'UPDATE_ATTRS', id: 'w-2', attrs: { thickness: '0.4' } });
    expect(box(f())).toEqual([0.1, 0.2, 9.9, 5.9]);
  });

  it('a link to walls somewhere else (a copy saved by an older version) does not move the floor there', () => {
    const h = room();
    h.dispatch({ type: 'DUPLICATE_ELEMENTS', ids: ['lv-1:sl-1'], offset: { dx: 40, dy: 0 } });
    const copy = floors(on(h))[1]!;
    h.dispatch({ type: 'APPLY_PATCH', description: 'x', patches: new Map([[copy.id, { ...copy, attrs: { ...copy.attrs, boundary_walls: WALLS.join(';') } }]]) });
    h.dispatch({ type: 'MOVE_ELEMENTS', ids: ['lv-1:w-2'], dx: 0, dy: -2 });
    expect(floors(on(h)).map(box)).toEqual([[0, -2, 10, 6], [40, 0, 50, 6]]);
  });

  it('is never replaced by one that crosses itself (a ceiling of the sample whose walls give no clean loop)', () => {
    const dir = fileURLToPath(new URL('../../../sample_data/rac_advanced/lv-1/', import.meta.url));
    const layer = (table: string) => parseLayer({
      tableName: table, discipline: 'architecture', geojsonContent: readFileSync(`${dir}${table}.geojson`, 'utf8'),
      csvRows: new Map(parseCsv(readFileSync(`${dir}${table}.csv`, 'utf8')).map(r => [r.id!, r])),
    });
    const h = createHarness(LEVELS);
    h.dispatch({ type: 'INIT_DOCUMENT', document: createDocument('lv-1', [...layer('wall'), ...layer('ceiling')]) });
    const area = () => Math.abs(signedArea((on(h).get('cl-1') as PolygonElement).vertices));
    expect(area()).toBeCloseTo(41.6, 1);
    for (const attrs of [{ number: '7' }, { thickness: '0.31' }] as Record<string, string>[]) {
      h.dispatch({ type: 'UPDATE_ATTRS', id: 'w-6', attrs });
      expect(area()).toBeCloseTo(41.6, 1);
    }
  });
});
