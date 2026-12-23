import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runImportIfc } from './import-ifc.js';
import { fixtureIfc } from '../ifc-import/fixture.test-util.js';

const GRIDS = 'id,number,start_x,start_y,end_x,end_y\ngr-1,1,0,10,0,-10\ngr-2,A,-10,0,10,0';
let root: string;
beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), 'bd-cmd-ifc-'));
  writeFileSync(join(root, 'a.ifc'), fixtureIfc({ walls: [{ from: [0, 0], to: [6000, 0], thickness: 200 }] }));
});
afterAll(() => rmSync(root, { recursive: true, force: true }));

describe('import-ifc into a project that is there already', () => {
  const into = async (name: string, grids: string, more: Record<string, string> = {}) => {
    const dir = join(root, name);
    mkdirSync(join(dir, 'global'), { recursive: true });
    mkdirSync(join(dir, 'lv-9'), { recursive: true });
    for (const [p, c] of Object.entries({ 'global/grid.csv': grids, ...more })) writeFileSync(join(dir, p), c);
    await runImportIfc(join(root, 'a.ifc'), dir, { force: true, quiet: true });
    return existsSync(join(dir, 'global/grid.csv')) ? readFileSync(join(dir, 'global/grid.csv'), 'utf-8') : null;
  };
  it('the two grids of a new project go when the IFC has none', async () => {
    expect(await into('new', GRIDS)).toBeNull();
  });
  it('grids someone moved, or a model with elements, stay as they are', async () => {
    const moved = GRIDS.replace('gr-1,1,0,10,0', 'gr-1,1,2,10,2');
    expect(await into('moved', moved)).toBe(moved);
    expect(await into('drawn', GRIDS, { 'lv-9/wall.geojson': '{"type":"FeatureCollection","features":[]}' })).toBe(GRIDS);
  });
});
