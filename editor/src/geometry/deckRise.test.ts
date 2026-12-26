import { describe, expect, it } from 'vitest';
import * as WebIFC from 'web-ifc';
import '../elements/registerAll.ts';
import { loadGrids, loadProject } from '../utils/loader.ts';
import { fc, memoryDataSource } from '../test/memoryDataSource.ts';
import { createHarness, saveHarnessAll } from '../test/authorHarness.ts';
import { buildViewDrawing } from '../export/drawing/section.ts';
import { itemsBounds } from '../export/drawing/plan.ts';
import { collectViewParts } from '../export/drawing/viewSolids.ts';
import { buildIfc } from '../export/exportIfc.ts';
import { elementQuantities } from '../schedule/quantities.ts';
import { levelElements } from '../state/levelEdits.ts';
import { typicalFloors } from '../state/typicalFloors.ts';
import { serializeToCsv } from '../model/serialize.ts';
import { lengthLimitOf, readLengthField } from '../utils/lengthText.ts';
import type { CanonicalElement } from '../model/elements.ts';

/**
 * A 6 × 4 room (walls 0.2) under a mansard at 3.2: outline 7 × 5, 60° on every
 * edge, 0.2 thick (0.4 upright), deck 1.5 above the eaves. The deck starts
 * 1.5 / tan 60° = 0.866 in; the slopes alone would meet at 2.5 · tan 60° = 4.33.
 * Eaves underside 3.2, deck underside 4.7, top 5.1. `k`: units per metre.
 */
function files(k = 1, units = 'm', meta: Record<string, unknown> = { format_version: '3.0', spatial_z: 'absolute' }): Record<string, string> {
  const at = (r: number[][]) => r.map(p => p.map(v => v * k));
  const wall = (id: string, a: number[], b: number[]) => ({ type: 'Feature', properties: { id }, geometry: { type: 'LineString', coordinates: at([a, b]) } });
  const ring = [[-0.5, -0.5], [6.5, -0.5], [6.5, 4.5], [-0.5, 4.5], [-0.5, -0.5]];
  return {
    'project_metadata.json': JSON.stringify({ ...meta, units }),
    'global/level.csv': `id,number,name,elevation\nlv-1,1,Ground,0\nlv-2,2,Roof,${3.2 * k}\n`,
    'global/view.csv': `id,name,view_type,start_x,start_y,end_x,end_y,depth\nvw-1,A,section,${-k},${2 * k},${7 * k},${2 * k},\n`,
    'lv-1/wall.csv': `id,number,thickness,material,top_attach_id\nw-1,,${0.2 * k},brick,ro-1\nw-2,,${0.2 * k},brick,ro-1\n`,
    // w-1 across the middle; w-2 along the south side, half a metre in from the eave
    'lv-1/wall.geojson': fc([wall('w-1', [3, 0], [3, 4]), wall('w-2', [0, 0], [6, 0])]),
    'lv-2/roof.csv': `id,number,roof_type,slope,edge_slopes,deck_rise,thickness,base_offset\nro-1,,mansard,60,60;60;60;60,${1.5 * k},${0.2 * k},0\n`,
    'lv-2/roof.geojson': fc([{ type: 'Feature', properties: { id: 'ro-1' }, geometry: { type: 'Polygon', coordinates: [at(ring)] } }]),
  };
}
const open = async (f: Record<string, string>) => ({ project: await loadProject(memoryDataSource(f)), grids: await loadGrids(memoryDataSource(f)) });

describe('deck_rise carried through the editor', () => {
  for (const [name, k, units, meta] of [
    ['metres', 1, 'm', undefined], ['millimetres', 1000, 'mm', undefined], ['a project of version 1', 1, 'm', { format_version: 1 }],
  ] as const) {
    it(`section, 3D and the walls attached below: ${name}`, async () => {
      const model = await open(files(k, units, meta));
      const parts = collectViewParts({ project: model.project });
      const zs = (id: string) => parts.find(p => p.id === id)!.tris.filter((_, i) => i % 3 === 2);
      expect(Math.min(...zs('ro-1')) / k).toBeCloseTo(3.2, 5);
      expect(Math.max(...zs('ro-1')) / k).toBeCloseTo(5.1, 5);
      // Under the deck a wall ends at its underside; w-2's inner face is 0.6 in from the eave
      expect(Math.max(...zs('w-1')) / k).toBeCloseTo(4.7, 5);
      expect(Math.max(...zs('w-2')) / k).toBeCloseTo(3.2 + 0.6 * Math.tan(Math.PI / 3), 5);
      const cut = buildViewDrawing(model, { kind: 'section', id: 'vw-1' }, 100)!.items.filter(i => i.layer === 'A-SECT-PATT' && i.kind === 'path');
      expect(Math.max(...cut.map(i => itemsBounds([i])!.maxY)) / k).toBeCloseTo(5.1, 4);
    });
  }

  it('IFC: the body goes up to the top of the deck', async () => {
    const data = await buildIfc((await open(files())).project, 'test');
    const api = new WebIFC.IfcAPI();
    await api.Init();
    const model = api.OpenModel(data);
    const y: number[] = [];
    api.StreamAllMeshesWithTypes(model, [WebIFC.IFCROOF], mesh => {
      for (let g = 0; g < mesh.geometries.size(); g++) {
        const placed = mesh.geometries.get(g), geom = api.GetGeometry(model, placed.geometryExpressID), m = placed.flatTransformation;
        const v = api.GetVertexArray(geom.GetVertexData(), geom.GetVertexDataSize());
        for (let i = 0; i < v.length; i += 6) y.push(m[1] * v[i] + m[5] * v[i + 1] + m[9] * v[i + 2] + m[13]);
      }
    });
    api.CloseModel(model);
    expect([Math.min(...y), Math.max(...y)]).toEqual([expect.closeTo(3.2, 5), expect.closeTo(5.1, 5)]);
  });

  const roof = (attrs: Record<string, string>) => ({
    geometry: 'polygon', id: 'ro-1', tableName: 'roof', discipline: 'architecture',
    vertices: [{ x: 0, y: 0 }, { x: 12, y: 0 }, { x: 12, y: 8 }, { x: 0, y: 8 }], attrs: { thickness: '0.2', roof_type: 'mansard', edge_slopes: '45;45;45;45', ...attrs },
  }) as unknown as CanonicalElement;

  it('quantities: 12 × 8 at 45° with the deck at 1 is 10 × 6 flat and 36 · √2 sloped', () => {
    const level = { id: 'lv-1', number: '1', name: 'L1', elevation: 0 }, el = roof({ deck_rise: '1' });
    const q = elementQuantities(el, level, [level], [el], 1);
    const sloped = 60 + 36 * Math.SQRT2;
    expect([q.area, q.sloped_area, q.volume]).toEqual([expect.closeTo(96, 6), expect.closeTo(sloped, 6), expect.closeTo(sloped * 0.2, 6)]);
  });

  it('the file has the column only when a roof uses it', () => {
    const head = (...els: CanonicalElement[]) => serializeToCsv(els, 'roof').split('\n')[0].split(',');
    expect(head(roof({}), roof({ deck_rise: '' }))).not.toContain('deck_rise');
    expect(head(roof({}), roof({ deck_rise: '1' }))).toContain('deck_rise');
  });

  it('is set, saved, copied with its level, and taken back', async () => {
    const h = createHarness();
    h.pick('roof', { roof_type: 'mansard', slope: '40' });
    for (const [x, y] of [[0, 0], [10, 0], [10, 6], [0, 6], [0, 0]]) h.click(x, y);
    h.done();
    const roofs = () => h.state.project!.levels.map(l => [...levelElements(h.state, l.id).values()].find(e => e.tableName === 'roof'));
    h.dispatch({ type: 'UPDATE_ATTRS', id: roofs()[0]!.id, attrs: { deck_rise: '1.2' } });
    h.dispatch({ type: 'DUPLICATE_LEVEL', levelId: 'lv-1', ...typicalFloors(h.state, 'lv-1', 1, 3, l => l.name)! });
    expect(roofs().map(r => r?.attrs.deck_rise)).toEqual(['1.2', '1.2']);
    const saved = await saveHarnessAll(h);
    const csvs = Object.keys(saved).filter(p => p.endsWith('/roof.csv'));
    expect(csvs).toHaveLength(2);
    for (const p of csvs) expect(saved[p].split('\n')[0]).toContain('deck_rise');
    h.dispatch({ type: 'UNDO' });
    h.dispatch({ type: 'UNDO' });
    expect(roofs()[0]!.attrs.deck_rise ?? '').toBe('');
  });

  it('the field takes a length above 0, in any unit', () => {
    const limit = lengthLimitOf('roof', 'deck_rise', 'm');
    const read = (text: string) => readLengthField(text, 'm', limit);
    expect(read('1.2')).toMatchObject({ value: 1.2 });
    expect(read('1200mm')).toMatchObject({ value: 1.2 });
    expect(read('1200')).toMatchObject({ value: 1.2, note: { key: 'input.readAs' } });
    expect(read('0')).toHaveProperty('error');
    expect(read('-1')).toHaveProperty('error');
  });
});
