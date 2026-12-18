import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import DxfParser from 'dxf-parser';
import { runExport } from './export.js';

const fc = (features: unknown[]) => JSON.stringify({ type: 'FeatureCollection', features });
const line = (id: string, a: number[], b: number[]) => ({ type: 'Feature', properties: { id }, geometry: { type: 'LineString', coordinates: [a, b] } });
const box = (w: number, d: number) => [line('w-1', [0, 0], [w, 0]), line('w-2', [w, 0], [w, d]), line('w-3', [w, d], [0, d]), line('w-4', [0, d], [0, 0])];

/** Two storeys of a 10 × 6 m box with a door, a room and two sheets (one plan each, 1:100 on A3). */
function project(dir: string) {
  const files: Record<string, string> = {
    'project_metadata.json': JSON.stringify({ format_version: 2, project_name: 'Test House', units: 'm', spatial_z: 'absolute' }),
    'global/level.csv': 'id,number,name,elevation\nlv-1,1,Ground,0\nlv-2,2,Upper,3\n',
    'global/sheet.csv': 'id,number,name,paper\nsh-1,A-101,Ground floor plan,A3\nsh-2,A-102,二层平面图,A3\n',
    'global/sheet_viewport.csv': 'id,sheet_id,view_type,level_id,scale,x,y\nvp-1,sh-1,plan,lv-1,100,210,160\nvp-2,sh-2,plan,lv-2,100,210,160\n',
  };
  for (const lv of ['lv-1', 'lv-2']) {
    files[`${lv}/wall.csv`] = 'id,thickness,height\nw-1,0.2,3\nw-2,0.2,3\nw-3,0.2,3\nw-4,0.2,3\n';
    files[`${lv}/wall.geojson`] = fc(box(10, 6));
    files[`${lv}/space.csv`] = 'id,number,name,x,y\nsp-1,101,Living,5,3\n';
  }
  files['lv-1/door.csv'] = 'id,number,host_id,position,width,height\nd-1,D1,w-1,4,0.9,2.1\n';
  for (const [p, c] of Object.entries(files)) {
    mkdirSync(join(dir, p, '..'), { recursive: true });
    writeFileSync(join(dir, p), c);
  }
}

const pdfPages = (b: Buffer) => (b.toString('latin1').match(/\/Type \/Page\b/g) ?? []).length;

describe('bimdown export', () => {
  let dir: string;
  beforeAll(() => { dir = mkdtempSync(join(tmpdir(), 'bd-export-')); project(dir); });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it('sheets-pdf: one page per sheet, into <dir>/exports', async () => {
    const r = await runExport(dir, 'sheets-pdf');
    expect(r.paths).toEqual([join(dir, 'exports', 'Test House-sheets.pdf')]);
    const pdf = readFileSync(r.paths[0]);
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
    expect(pdfPages(pdf)).toBe(2);
    // The Chinese sheet name embeds the CJK font
    expect(pdf.toString('latin1')).toContain('NotoSansSC');
  });

  it('sheets-pdf --sheets picks sheets by number', async () => {
    const r = await runExport(dir, 'sheets-pdf', { sheets: ['A-101'], out: join(dir, 'one') });
    expect(pdfPages(readFileSync(r.paths[0]))).toBe(1);
    await expect(runExport(dir, 'sheets-pdf', { sheets: ['A-999'] })).rejects.toThrow(/No sheet A-999/);
  });

  it('sheets-dxf: one parseable DXF per sheet', async () => {
    const r = await runExport(dir, 'sheets-dxf', { out: join(dir, 'sd') });
    expect(r.paths.map(p => basename(p))).toEqual(['Test House-A-101-Ground floor plan.dxf', 'Test House-A-102-二层平面图.dxf']);
    const dxf = new DxfParser().parseSync(readFileSync(r.paths[0], 'utf8'))!;
    expect(dxf.entities.length).toBeGreaterThan(10);
  });

  it('pdf / dxf plans: every level, or one with --level', async () => {
    const pdf = await runExport(dir, 'pdf', { scale: 100, out: join(dir, 'p') });
    expect(pdfPages(readFileSync(pdf.paths[0]))).toBe(2);
    expect(pdf.summary).toContain('1:100');
    const dxf = await runExport(dir, 'dxf', { level: 'lv-1', out: join(dir, 'd') });
    expect(dxf.paths.map(p => basename(p))).toEqual(['Test House-Ground.dxf']);
    const parsed = new DxfParser().parseSync(readFileSync(dxf.paths[0], 'utf8'))!;
    expect(parsed.entities.some(e => e.layer === 'A-WALL')).toBe(true);
    await expect(runExport(dir, 'dxf', { level: 'lv-9' })).rejects.toThrow(/No level lv-9/);
  });

  it('ifc, glb and xlsx', async () => {
    const ifc = await runExport(dir, 'ifc4', { out: join(dir, 'i') });
    const text = readFileSync(ifc.paths[0], 'utf8');
    expect(text.startsWith('ISO-10303-21;')).toBe(true);
    expect(text).toContain("FILE_SCHEMA(('IFC4'))");
    expect(text).toContain('IFCWALL');
    const glb = await runExport(dir, 'glb', { out: join(dir, 'g') });
    expect(readFileSync(glb.paths[0]).subarray(0, 4).toString()).toBe('glTF');
    const xlsx = await runExport(dir, 'xlsx', { out: join(dir, 'x') });
    expect(readFileSync(xlsx.paths[0]).subarray(0, 2).toString()).toBe('PK');
    expect(xlsx.summary).toContain('Rooms');
  });

  it('refuses unknown formats, non-projects and projects without sheets', async () => {
    await expect(runExport(dir, 'dwg')).rejects.toThrow(/Unknown format "dwg"/);
    const empty = mkdtempSync(join(tmpdir(), 'bd-export-empty-'));
    try {
      await expect(runExport(empty, 'pdf')).rejects.toThrow(/not a BimDown project/);
      mkdirSync(join(empty, 'global'));
      writeFileSync(join(empty, 'global/level.csv'), 'id,number,name,elevation\nlv-1,1,L1,0\n');
      await expect(runExport(empty, 'sheets-pdf')).rejects.toThrow(/No sheets/);
    } finally {
      rmSync(empty, { recursive: true, force: true });
    }
  });
});
