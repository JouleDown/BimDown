/** Lengths written into the tools are metres: the same model in m, mm, ft or in gets the same answers. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import sharp from 'sharp';
import { build, validateOnly } from './build/index.js';
import { merge } from './commands/merge.js';
import { resolveTopology } from './commands/resolve-topology.js';
import { closeConnection, getConnection, runQuery } from './duckdb/engine.js';
import { hydrate } from './duckdb/hydrate.js';
import { mepReport } from './mep/index.js';
import { renderLevel } from './render.js';
import { svgToPng } from './render-png.js';
import { loadStairs } from './stair/model.js';
import { UNIT_TO_M } from './utils/units.js';

const UNITS = ['m', 'mm', 'ft', 'in'];

let root = '';
beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'bimdown-units-')); vi.spyOn(console, 'log').mockImplementation(() => {}); });
afterEach(() => { rmSync(root, { recursive: true, force: true }); vi.restoreAllMocks(); });

type Coords = number | Coords[];
interface Table { csv: string; geo?: [id: string, type: string, coordinates: Coords, props?: Record<string, unknown>][] }

/** Write a project given in metres in `unit`; CSV lengths are marked `<1.2>`. */
function write(name: string, unit: string, files: Record<string, Table>): string {
  const dir = join(root, name);
  const k = 1 / UNIT_TO_M[unit];
  const scale = (c: Coords): Coords => (Array.isArray(c) ? c.map(scale) : c * k);
  const put = (rel: string, text: string) => { mkdirSync(dirname(join(dir, rel)), { recursive: true }); writeFileSync(join(dir, rel), text); };
  put('project_metadata.json', JSON.stringify({ format_version: '3.0', units: unit }));
  for (const [path, t] of Object.entries(files)) {
    put(`${path}.csv`, t.csv.replace(/<([-\d.]+)>/g, (_, v) => String(Number(v) * k)));
    if (t.geo) {
      put(`${path}.geojson`, JSON.stringify({
        type: 'FeatureCollection',
        features: t.geo.map(([id, type, c, props]) => ({ type: 'Feature', properties: { id, ...props }, geometry: { type, coordinates: scale(c) } })),
      }));
    }
  }
  return dir;
}

const levels = (shift = 0): Table => ({ csv: `id,number,name,elevation\nlv-1,1,L1,<${shift}>\nlv-2,2,L2,<${3 + shift}>\nlv-3,3,L3,<${6 + shift}>\n` });

/** Pipes in pairs: the first ends 5 mm from the next one's start, 30 mm in the second pair; the same for two branches on a main. */
const pipes: Record<string, Table> = {
  'global/level': levels(),
  'lv-1/pipe': {
    csv: 'id,shape,size_x,system_type,from,to\n' + ['a', 'b', 'c', 'd', 'main', 'near', 'far'].map((n) => `pi-${n},round,<0.05>,DCW,,\n`).join(''),
    geo: [
      ['pi-a', 'LineString', [[0, 0, 1], [2, 0, 1]]], ['pi-b', 'LineString', [[2.005, 0, 1], [4, 0, 1]]],
      ['pi-c', 'LineString', [[0, 5, 1], [2, 5, 1]]], ['pi-d', 'LineString', [[2.03, 5, 1], [4, 5, 1]]],
      ['pi-main', 'LineString', [[0, 10, 1], [9, 10, 1]]],
      ['pi-near', 'LineString', [[3, 10.005, 1], [3, 12, 1]]], ['pi-far', 'LineString', [[6, 10.03, 1], [6, 12, 1]]],
    ],
  },
};

/** Walls with gaps, overlaps and doors around the limits, rooms, blank structural sizes, a stair, a roof. */
const house: Record<string, Table> = {
  'global/level': levels(),
  'global/grid': { csv: 'id,number,start_x,start_y,end_x,end_y\ngr-1,1,<0>,<-1>,<0>,<6>\n' },
  'lv-1/wall': {
    csv: 'id,thickness\nw-1,<0.2>\nw-2,<0.2>\nw-3,<0.2>\nw-4,<0.2>\nw-5,<0.1>\nw-6,<0.1>\nw-7,<0.1>\nw-8,\nw-9,\n',
    geo: [
      // 4 mm short of the first corner; the partition w-5 stops 8 mm short of w-3
      ['w-1', 'LineString', [[0, 0], [9.996, 0]]], ['w-2', 'LineString', [[10, 0], [10, 5]]],
      ['w-3', 'LineString', [[10, 5], [0, 5]]], ['w-4', 'LineString', [[0, 5], [0, 0]]],
      ['w-5', 'LineString', [[4, 0], [4, 4.992]]],
      // 65 mm off w-5 (100 mm thick: touches it); 90 mm off (does not)
      ['w-6', 'LineString', [[4.065, 2], [6, 2]]], ['w-7', 'LineString', [[4.09, 3], [6, 3]]],
      // one inside the other (default thickness), side by side for 2 m
      ['w-8', 'LineString', [[20, 0], [24, 0]]], ['w-9', 'LineString', [[22, 0.08], [26, 0.08]]],
    ],
  },
  // d-2 is 5 mm into d-1, d-3 is 50 mm into d-2; the window over d-3 is above it by default heights
  'lv-1/door': { csv: 'id,host_id,position,width,height\nd-1,w-3,<1>,<1>,\nd-2,w-3,<1.995>,<1>,\nd-3,w-3,<2.945>,<1>,\nd-4,w-4,<4.505>,<1>,\n' },
  'lv-1/window': { csv: 'id,host_id,position,width,base_offset,height\nwn-1,w-3,<3>,<1>,<2.2>,\nwn-2,w-1,<2>,<1>,,\nwn-3,w-1,<2.5>,<1>,,\n' },
  'lv-1/space': { csv: 'id,name,x,y\nsp-1,A,<2>,<2.5>\nsp-2,B,<8>,<2.5>\n' },
  'lv-1/structure_column': {
    csv: 'id,shape,size_x,size_y,material\nsc-1,rect,,,concrete\nsc-2,i_shape,,,steel\nsc-3,round,,,concrete\n',
    geo: [['sc-1', 'Point', [30, 0]], ['sc-2', 'Point', [36, 0]], ['sc-3', 'Point', [42, 0]]],
  },
  'lv-1/beam': {
    csv: 'id,shape,size_x,size_y,material\n' + ['rect', 'c_shape', 't_shape', 'l_shape', 'open_web', 'round_hollow', 'rect_hollow'].map((s, i) => `bm-${i + 1},${s},,,steel\n`).join(''),
    geo: [['bm-1', 'LineString', [[30, 0, 3], [36, 0, 3]]], ...[2, 3, 4, 5, 6, 7].map((n): [string, string, Coords] => [`bm-${n}`, 'LineString', [[30, n, 3], [36, n, 3]]])],
  },
  'lv-1/foundation': {
    csv: 'id,kind,thickness,width,length\nf-1,pad,,,\nf-2,pile,,,\nf-3,strip,,,\n',
    geo: [['f-1', 'Point', [30, 20]], ['f-2', 'Point', [36, 20]], ['f-3', 'LineString', [[30, 25], [36, 25]]]],
  },
  'lv-1/structure_slab': { csv: 'id,thickness\nss-1,\n', geo: [['ss-1', 'Polygon', [[[30, 0], [42, 0], [42, 8], [30, 8], [30, 0]]]]] },
  'lv-1/stair': { csv: 'id,width,step_count\nst-1,,18\n', geo: [['st-1', 'LineString', [[50, 0, 0], [55, 0, 3]]]] },
  'lv-1/railing': { csv: 'id,host_id,side,height\nrl-1,st-1,left,\n' },
  'lv-2/roof': {
    csv: 'id,roof_type,slope,thickness\nro-1,hip,30,<0.2>\nro-2,mansard,40,<0.2>\n',
    geo: [['ro-1', 'Polygon', [[[0, 0], [10, 0], [10, 4], [6, 4], [6, 9], [0, 9], [0, 0]]]], ['ro-2', 'Polygon', [[[20, 0], [31, 0], [31, 7], [20, 7], [20, 0]]]]],
  },
};

/** A message with its numbers and unit names out (ids stay). */
const plain = (s: string) => s.replace(/(?<![\w-])-?\d+(\.\d+)?(?![\w-])/g, '#').replace(/# ?(mm|m|ft|in)(²?)(?![\w-])/g, '# U$2');
const csvRows = (dir: string, rel: string) => {
  const [head, ...lines] = readFileSync(join(dir, rel), 'utf-8').trim().split('\n').map((l) => l.split(','));
  return lines.map((l) => Object.fromEntries(head.map((h, i) => [h, l[i]])) as Record<string, string>);
};

describe.each(UNITS)('a model in %s', (unit) => {
  const upm = 1 / UNIT_TO_M[unit];

  it('resolve-topology joins ends 5 mm apart, not 30 mm', () => {
    const dir = write('p', unit, pipes);
    resolveTopology(dir);
    const r = new Map(csvRows(dir, 'lv-1/pipe.csv').map((x) => [x.id, x]));
    expect(r.get('pi-a')!.to).not.toBe('');
    expect(r.get('pi-a')!.to).toBe(r.get('pi-b')!.from);
    expect(r.get('pi-c')!.to || 'open').not.toBe(r.get('pi-d')!.from || 'none');
    // One tee: the near branch splits the main, the far one does not
    expect(r.size).toBe(8);
    expect(r.get('pi-near')!.from).toBe(r.get('pi-main')!.to);
    const nodes = mepReport(dir).problems.filter((p) => p.code === 'node_far');
    expect(nodes).toEqual([]);
  });

  it('merge joins levels 0.5 mm and grids 5 mm apart, not 5 mm and 30 mm', async () => {
    const source = (name: string, dz: number, dx: number) => write(name, unit, {
      'global/level': levels(dz),
      'global/grid': { csv: `id,number,start_x,start_y,end_x,end_y\ngr-1,1,<${dx}>,<0>,<${dx}>,<9>\n` },
    });
    const merged = async (out: string, dz: number, dx: number) => {
      await merge([source(`${out}-a`, 0, 0), source(`${out}-b`, dz, dx)], join(root, out));
      return [csvRows(join(root, out), 'global/level.csv').length, csvRows(join(root, out), 'global/grid.csv').length];
    };
    expect(await merged('near', 0.0005, 0.005)).toEqual([3, 1]);
    expect(await merged('far', 0.005, 0.03)).toEqual([6, 2]);
  });

  it('validate and build say the same, rooms have the same area', () => {
    const metre = write('metre', 'm', house), dir = write('p', unit, house);
    const said = (r: { issues: string[]; warnings: string[] }) => [...r.issues, ...r.warnings].map(plain).sort();
    expect(said(validateOnly(dir))).toEqual(said(validateOnly(metre)));
    const built = build(dir);
    expect(said(built)).toEqual(said(build(metre)));
    const text = built.warnings.join('\n');
    expect(text).toMatch(/w-7 start .* has no connected line element/);
    expect(text).not.toMatch(/w-[1-5] (start|end) .* has no connected|w-6 start .* has no connected/);
    expect(text).toMatch(/w-8 and w-9 overlap/);
    expect(text).toMatch(/d-2 and d-3 overlap/);
    expect(text).toMatch(/wn-2 and wn-3 overlap/);
    expect(text).not.toMatch(/d-1 and d-2|wn-1|d-4 extends/);
    const areas = (d: string, k: number) => JSON.parse(readFileSync(join(d, 'lv-1/space.geojson'), 'utf-8')).features
      .map((f: { properties: { id: string; net_area: number } }) => [f.properties.id, Math.round((f.properties.net_area / k ** 2) * 100) / 100]);
    expect(areas(dir, upm)).toEqual(areas(metre, 1));
    expect(areas(dir, upm)).toHaveLength(2);
  });

  it('blank structural sizes, stair widths and railing heights fall back to the same real size', async () => {
    const dir = write('p', unit, house);
    const conn = await getConnection();
    let rows: Record<string, unknown>[];
    try {
      await hydrate(conn, dir);
      rows = (await runQuery(conn, `SELECT id, volume, cut_length, weight FROM beam UNION ALL SELECT id, volume, NULL, weight FROM structure_column
        UNION ALL SELECT id, volume, NULL, NULL FROM foundation UNION ALL SELECT id, volume, NULL, NULL FROM structure_slab`)).rows;
    } finally { await closeConnection(); }
    const volume = Object.fromEntries(rows.map((r) => [r.id, Number(r.volume) / upm ** 3]));
    expect(volume['sc-1']).toBeCloseTo(0.3 * 0.3 * 3, 3);
    expect(volume['f-1']).toBeCloseTo(1.5 * 1.5 * 0.4, 3);
    expect(volume['f-2']).toBeCloseTo(Math.PI * 0.09 * 0.4, 3);
    expect(volume['f-3']).toBeCloseTo(6 * 0.8 * 0.4, 3);
    expect(volume['ss-1']).toBeCloseTo(12 * 8 * 0.2, 2);
    const beam = rows.find((r) => r.id === 'bm-1')!;
    expect(Number(beam.cut_length) / upm).toBeCloseTo(6 - 0.15 - 0.1, 3);
    expect(rows.filter((r) => String(r.id).startsWith('bm')).map((r) => [r.id, Math.round(Number(r.weight))])).toEqual(
      [['bm-1', 4062], ['bm-2', 179], ['bm-3', 537], ['bm-4', 294], ['bm-5', 49], ['bm-6', 227], ['bm-7', 358]]);

    const d = loadStairs(dir).find((x) => x.dir === 'lv-1')!;
    expect(d.stairs[0].asm.runs[0].width / upm).toBeCloseTo(1.2);
    expect(d.railings[0].height / upm).toBeCloseTo(1);
    // 5 cm in from the edge of the 1.2 m flight
    expect(Math.abs(d.railings[0].paths[0][0].a.y) / upm).toBeCloseTo(0.55);
  });

  it('render draws the same picture, in any size of number', async () => {
    const metre = write('metre', 'm', { ...house, ...pipes }), dir = write('p', unit, { ...house, ...pipes });
    for (const lv of ['lv-1', 'lv-2']) {
      const pixels = (d: string) => svgToPng(renderLevel(d, lv), 800).then((png) => sharp(png).resize(800, 400, { fit: 'fill' }).greyscale().raw().toBuffer());
      const a = await pixels(metre), b = await pixels(dir);
      const off = a.reduce((n, v, i) => n + (Math.abs(v - b[i]) > 60 ? 1 : 0), 0);
      expect(off / a.length).toBeLessThan(0.004);
      expect(a.some((v) => v < 200)).toBe(true);
    }
  });
});
