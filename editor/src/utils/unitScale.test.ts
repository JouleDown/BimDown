import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ReactElement } from 'react';
import '../elements/registerAll.ts';
import { getElementModule } from '../elements/registry.ts';
import { buildGeometryContext } from '../adapters/svg/buildContext.ts';
import { parseFloorLayers } from '../model/parse.ts';
import type { CanonicalElement, LineElement } from '../model/elements.ts';
import type { ProjectUnit } from '../types.ts';
import { metre, setAnnotationUnits } from '../annotation/geometry.ts';
import { findWallJoins } from '../geometry/wallJoins.ts';
import { splitWall } from '../geometry/wallEdit.ts';
import { planPens } from '../components/planDetail.ts';
import { buildIfc } from '../export/exportIfc.ts';
import { exportProject } from '../export/headless.ts';
import { duplicateSegments } from '../../../cli/src/mep/check.ts';
import { countTypes, indexStep } from '../test/ifcStep.ts';
import { orthoFitZoom } from '../views/viewGeometry.ts';
import { fc, memoryDataSource } from '../test/memoryDataSource.ts';
import { loadProject } from './loader.ts';
import { setDisplayUnit, shownStep } from './displayUnit.ts';
import { roundSnapStep } from './snap.ts';
import { createHarness } from '../test/authorHarness.ts';
import { rememberedRouteAttrs } from '../mep/routeTool.ts';
import { getModifyOptions, offsetDistanceOf, setOffsetDistance } from '../tools/modifyOptions.ts';

// A length written as a plain number in the code is right in metre projects
// only. The same model in another unit must draw and behave the same.

const PER_M: Record<string, number> = { m: 1, mm: 1000, ft: 1 / 0.3048 };
const UNITS: ProjectUnit[] = ['mm', 'ft'];

afterEach(() => { setAnnotationUnits('m'); setDisplayUnit(null); vi.unstubAllGlobals(); });

/** One storey with elements that have sizes and elements that rely on the defaults. */
function files(unit: ProjectUnit): Record<string, string> {
  const k = PER_M[unit]!;
  const n = (v: number) => String(v * k);
  const pt = (id: string, x: number, y: number, z?: number) => ({ type: 'Feature', properties: { id }, geometry: { type: 'Point', coordinates: z === undefined ? [x * k, y * k] : [x * k, y * k, z * k] } });
  const ln = (id: string, ...p: number[][]) => ({ type: 'Feature', properties: { id }, geometry: { type: 'LineString', coordinates: p.map(q => q.map(v => v * k)) } });
  const pg = (id: string, ...p: number[][]) => ({ type: 'Feature', properties: { id }, geometry: { type: 'Polygon', coordinates: [[...p, p[0]!].map(q => q.map(v => v * k))] } });
  return {
    'project_metadata.json': JSON.stringify({ format_version: 2, units: unit, spatial_z: 'absolute' }),
    'global/level.csv': `id,number,name,elevation\nlv-1,1,L1,0\nlv-2,2,L2,${n(3)}\n`,
    'global/grid.csv': 'id,number,start_x,start_y,end_x,end_y\n',
    'lv-1/wall.csv': `id,number,thickness\nw-1,,${n(0.2)}\nw-2,,\n`,
    'lv-1/wall.geojson': fc([ln('w-1', [0, 0], [8, 0]), ln('w-2', [8, 0], [8, 5])]),
    'lv-1/door.csv': `id,number,width,height,host_id,position\nd-1,D1,${n(1)},${n(2)},w-1,${n(2)}\nd-2,D2,,,w-1,${n(5)}\n`,
    'lv-1/window.csv': `id,number,width,height,host_id,position\nwn-1,W1,,,w-2,${n(2)}\n`,
    'lv-1/column.csv': 'id,number,shape,size_x,size_y\nc-1,,rect,,\n',
    'lv-1/column.geojson': fc([pt('c-1', 2, 3)]),
    'lv-1/room.csv': 'id,number,name\nrm-1,101,Office\n',
    'lv-1/room.geojson': fc([pg('rm-1', [0, 0], [8, 0], [8, 5], [0, 5])]),
    'lv-1/slab.csv': 'id,number,function,thickness\nsl-1,,floor,\n',
    'lv-1/slab.geojson': fc([pg('sl-1', [0, 0], [8, 0], [8, 5], [0, 5])]),
    'lv-1/stair.csv': 'id,number,width,step_count\nst-1,,,16\n',
    'lv-1/stair.geojson': fc([ln('st-1', [1, 1, 0], [5, 1, 3])]),
    'lv-1/beam.csv': 'id,number,shape,size_x,size_y\nbm-1,,rect,,\n',
    'lv-1/beam.geojson': fc([ln('bm-1', [0, 2, 2.8], [8, 2, 2.8])]),
    'lv-1/railing.csv': 'id,number,height\nrl-1,,\n',
    'lv-1/railing.geojson': fc([ln('rl-1', [1, 4], [4, 4])]),
    'lv-1/duct.csv': `id,number,shape,size_x,size_y,system_type\ndu-1,,rect,${n(0.4)},${n(0.3)},SA\n`,
    'lv-1/duct.geojson': fc([ln('du-1', [0, 3, 2.6], [6, 3, 2.6])]),
    'lv-1/equipment.csv': 'id,equipment_type\neq-1,fan\n',
    'lv-1/equipment.geojson': fc([pt('eq-1', 6, 4, 1)]),
  };
}

async function planMarkup(unit: ProjectUnit): Promise<Map<string, string>> {
  const project = await loadProject(memoryDataSource(files(unit)));
  setDisplayUnit('m');
  const level = project.levels.find(l => l.id === 'lv-1')!;
  const all = new Map<string, CanonicalElement>();
  for (const el of parseFloorLayers(project.floors.get('lv-1')!.layers)) all.set(el.id, el);
  const ctx = buildGeometryContext({ level, allLevels: project.levels, allElements: all });
  const out = new Map<string, string>();
  for (const el of all.values()) {
    const mod = getElementModule(el.tableName);
    const facts = mod?.geometry(el, ctx);
    if (!mod || !facts) continue;
    for (const selected of [false, true]) {
      const node = mod.draw2D(facts, { elementId: el.id, selected, hovered: false, scale: 1 });
      out.set(`${el.id}:${selected}`, 
        // The words are the project's own unit (a size tag reads 1'-4" in feet): compare the drawing
        renderToStaticMarkup(node as ReactElement).replace(/>[^<]+</g, '><'));
    }
  }
  return out;
}

const NUM = /-?\d+(?:\.\d+)?(?:e[-+]?\d+)?/g;
/** Lengths that must scale with the unit whatever they are. */
const SIZES = /(?:stroke-width|font-size|stroke-dasharray|stroke-dashoffset)[=:]"?([^";]+)/g;

describe('plan drawing in every unit', () => {
  it.each(UNITS)('%s: strokes, text, dashes and symbols are the metre ones, scaled', async unit => {
    const k = PER_M[unit]!;
    const base = await planMarkup('m');
    const other = await planMarkup(unit);
    expect([...other.keys()]).toEqual([...base.keys()]);
    expect(base.size).toBeGreaterThanOrEqual(24);
    for (const [id, m] of base) {
      const o = other.get(id)!;
      expect(o.replace(NUM, '#'), id).toBe(m.replace(NUM, '#'));
      const a = m.match(NUM) ?? [], b = o.match(NUM) ?? [];
      a.forEach((v, i) => {
        const x = Number(v), y = Number(b[i]);
        const near = (want: number) => Math.abs(y - want) <= 2e-3 * Math.max(Math.abs(want), k * 0.01);
        if (!near(x) && !near(x * k)) throw new Error(`${id}: ${v} became ${b[i]} (wanted ${x * k})\n${o}`);
      });
      const sizes = (s: string) => [...s.matchAll(SIZES)].flatMap(q => (q[1]!.match(NUM) ?? []).map(Number));
      const sm = sizes(m), so = sizes(o);
      sm.forEach((v, i) => expect(so[i]! / k, `${id} ${v}`).toBeCloseTo(v, 4));
    }
  });

  it('metre projects keep their plain numbers', async () => {
    const m = await planMarkup('m');
    expect(metre()).toBe(1);
    expect(m.get('w-1:false')).toContain('stroke-width="0.01"');
  });

  it('pen widths change at the same zoom and are as wide on screen', () => {
    for (const pxPerMetre of [5, 19.4, 37, 64, 300]) {
      const onScreen = (upm: number) => planPens(pxPerMetre / upm, 'medium', upm).cut * (pxPerMetre / upm);
      for (const u of UNITS) expect(onScreen(PER_M[u]!)).toBeCloseTo(onScreen(1), 9);
    }
  });
});

describe('elevation and section views in every unit', () => {
  it.each(['m', ...UNITS] as ProjectUnit[])('%s: the building fills the pane', unit => {
    setAnnotationUnits(unit);
    const k = PER_M[unit]!;
    expect(orthoFitZoom([-2 * k, 28 * k], [0, 8 * k], 600, 400) * k).toBeCloseTo(20, 6);
    expect(orthoFitZoom([0, 0], [0, 0], 600, 400) * k).toBeCloseTo(400, 6);
  });
});

describe('tolerances in every unit', () => {
  const wall = (id: string, a: [number, number], b: [number, number], k: number) => ({
    id, tableName: 'wall', discipline: 'architecture', geometry: 'line', strokeWidth: 0.2 * k, attrs: {},
    start: { x: a[0] * k, y: a[1] * k }, end: { x: b[0] * k, y: b[1] * k },
  } as unknown as LineElement);

  it.each(['m', ...UNITS] as ProjectUnit[])('%s: walls 1 mm apart are joined, 10 cm apart are not', unit => {
    setAnnotationUnits(unit);
    const k = PER_M[unit]!;
    const joins = (gap: number) => findWallJoins(new Map([wall('w-1', [0, 0], [5, 0], k), wall('w-2', [5 + gap, 0.0], [5 + gap, 4], k)].map(w => [w.id, w])), ['w-1']);
    expect(joins(0.001).map(j => j.kind)).toContain('corner');
    expect(joins(0.1).filter(j => j.kind === 'corner')).toEqual([]);
  });

  it.each(['m', ...UNITS] as ProjectUnit[])('%s: a split keeps at least 10 cm on each side', unit => {
    setAnnotationUnits(unit);
    const k = PER_M[unit]!;
    const m = new Map<string, CanonicalElement>([['w-1', wall('w-1', [0, 0], [5, 0], k)]]);
    const taken = new Set(m.keys()) as unknown as Parameters<typeof splitWall>[3];
    expect(splitWall(m, 'w-1', { x: 0.09 * k, y: 0 }, taken)).toBeNull();
    expect(splitWall(m, 'w-1', { x: 0.12 * k, y: 0 }, taken)).not.toBeNull();
  });

  it('round snapping steps are the metre ones in a millimetre project', () => {
    const at = [0.002, 0.01, 0.05];
    const inM = at.map(px => roundSnapStep(px));
    setAnnotationUnits('mm');
    expect(at.map(px => roundSnapStep(px * 1000) / 1000)).toEqual(inM);
  });

  it('a field step is given in metres and shown as a round number', () => {
    setDisplayUnit('mm');
    expect(shownStep(0.1, 'ft')).toBe(100);
    expect(shownStep(0.1, 'mm')).toBe(100);
    setDisplayUnit('ft');
    expect(shownStep(0.1, 'mm')).toBe(0.2);
    setDisplayUnit('m');
    expect(shownStep(0.1, 'mm')).toBe(0.1);
  });
});

describe('exports in every unit', () => {
  // node has no FileReader; the glTF exporter reads its buffers with one
  class NodeFileReader {
    result: ArrayBuffer | null = null;
    onloadend: (() => void) | null = null;
    readAsArrayBuffer(b: Blob) { void b.arrayBuffer().then(a => { this.result = a; this.onloadend?.(); }); }
  }

  /** World box of every mesh of a GLB (metres by the format's rule), rounded to 0.1 mm. */
  async function glbBoxes(unit: ProjectUnit): Promise<string[]> {
    vi.stubGlobal('FileReader', NodeFileReader);
    const { Box3, Matrix4, Quaternion, Vector3 } = await import('three');
    const r = await exportProject(memoryDataSource(files(unit)), 'glb', {});
    const data = r.files[0]!.data as Uint8Array;
    const view = new DataView(data.buffer, data.byteOffset);
    const json = JSON.parse(new TextDecoder().decode(data.subarray(20, 20 + view.getUint32(12, true))));
    const out: string[] = [];
    const walk = (i: number, parent: InstanceType<typeof Matrix4>) => {
      const n = json.nodes[i];
      const m = n.matrix ? new Matrix4().fromArray(n.matrix)
        : new Matrix4().compose(new Vector3(...(n.translation ?? [0, 0, 0])), new Quaternion(...(n.rotation ?? [0, 0, 0, 1])), new Vector3(...(n.scale ?? [1, 1, 1])));
      m.premultiply(parent);
      if (n.mesh !== undefined) for (const p of json.meshes[n.mesh].primitives) {
        const a = json.accessors[p.attributes.POSITION];
        const b = new Box3(new Vector3(...(a.min as [number, number, number])), new Vector3(...(a.max as [number, number, number]))).applyMatrix4(m);
        out.push(`${n.name}: ${[...b.min.toArray(), ...b.max.toArray()].map(v => (Math.round(v * 1e3) / 1e3 + 0).toFixed(3)).join(' ')}`);
      }
      for (const c of n.children ?? []) walk(c, m);
    };
    for (const i of json.scenes[0].nodes) walk(i, new Matrix4());
    return out;
  }

  it.each(UNITS)('%s: the GLB is in metres with the same parts', async unit => {
    const m = await glbBoxes('m');
    expect(m.length).toBeGreaterThan(8);
    expect(await glbBoxes(unit)).toEqual(m);
  });

  it.each(UNITS)('%s: the IFC has the same entities and default sizes', async unit => {
    const k = PER_M[unit]!;
    const step = async (u: ProjectUnit) => indexStep(new TextDecoder().decode(await buildIfc(await loadProject(memoryDataSource(files(u))), 'x', {})));
    const m = await step('m'), o = await step(unit);
    // Feet are written as conversion units: those rows are the only ones that may differ
    const parts = (e: typeof m) => Object.fromEntries(Object.entries(countTypes(e)).filter(([t]) => !/UNIT|DIMENSIONALEXPONENTS/.test(t)));
    expect(parts(o)).toEqual(parts(m));
    const profiles = (e: typeof m, s: number) => [...e.values()].filter(x => x.type === 'IFCRECTANGLEPROFILEDEF').map(x => x.args.slice(3).map(v => (Number(v) / s).toFixed(3)).join('x')).sort();
    expect(profiles(m, 1).length).toBeGreaterThan(3);
    expect(profiles(o, k)).toEqual(profiles(m, 1));
  });

  it('MEP checks measure in metres', () => {
    const run = (k: number) => [{ id: 'du-1', table: 'duct', a: [0, 0, 0], b: [4 * k, 0, 0] }, { id: 'du-2', table: 'duct', a: [2 * k, 0.001 * k, 0], b: [6 * k, 0.001 * k, 0] }] as unknown as Parameters<typeof duplicateSegments>[0];
    expect(duplicateSegments(run(1))).toHaveLength(1);
    expect(duplicateSegments(run(1000), 1000)).toHaveLength(1);
  });
});

describe('what a tool remembers, in the next project', () => {
  it('the offset distance is the same length', () => {
    setAnnotationUnits('mm');
    setOffsetDistance(500);
    expect(offsetDistanceOf(getModifyOptions())).toBe(500);
    setAnnotationUnits('m');
    expect(offsetDistanceOf(getModifyOptions())).toBe(0.5);
    setAnnotationUnits('ft');
    setOffsetDistance(1.5);
    expect(offsetDistanceOf(getModifyOptions())).toBe(1.5);
  });
  it('duct and pipe sizes stay with the unit they were given in', () => {
    // (a new harness forgets what tools remember: all are made first)
    const projects = Array.from({ length: 6 }, () => createHarness());
    const draw = (unit: ProjectUnit, table: string, length: number) => {
      setAnnotationUnits(unit);
      const h = projects.pop()!;
      h.pick(table, {});
      h.click(0, 0); h.click(length, 0); h.done();
      return Number([...h.state.document!.elements.values()].find(e => e.tableName === table)!.attrs.size_x);
    };
    for (const table of ['duct', 'pipe']) {
      const size = draw('m', table, 4);
      expect(rememberedRouteAttrs(table).size_x).toBe(String(size));
      expect(draw('mm', table, 4000)).toBeCloseTo(size * 1000, 6);
      expect(draw('m', table, 4)).toBe(size);
    }
  });
});
