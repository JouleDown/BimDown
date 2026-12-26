import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { merge } from './merge.js';

let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'bimdown-merge-')); vi.spyOn(console, 'log').mockImplementation(() => {}); });
afterEach(() => { rmSync(dir, { recursive: true, force: true }); vi.restoreAllMocks(); });

function project(name: string, number: string) {
  const files: Record<string, string> = {
    'global/level.csv': 'id,number,name,elevation\nlv-1,1,L1,0\n',
    'global/view.csv': `id,name\nvw-1,${number}\n`,
    'global/dimension.csv': 'id,view_id,start_ref,end_ref\ndm-1,vw-1,,\ndm-2,north,,\n',
    'lv-1/wall.csv': `id,number\nw-1,${number}1\nw-2,${number}2\n`,
    'lv-1/slab.csv': `id,number,boundary_walls\nsl-1,${number},w-1;w-2\n`,
  };
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, name, path)), { recursive: true });
    writeFileSync(join(dir, name, path), text);
  }
  return join(dir, name);
}

it('a merged floor stays on its own walls, a view dimension on its own view', async () => {
  const out = join(dir, 'out');
  await merge([project('a', 'A'), project('b', 'B')], out);
  const read = (path: string) => readFileSync(join(out, path), 'utf-8').trim().split('\n').slice(1);
  expect(read('lv-1/wall.csv')).toEqual(['w-1,A1', 'w-2,A2', 'w-3,B1', 'w-4,B2']);
  expect(read('lv-1/slab.csv')).toEqual(['sl-1,A,w-1;w-2', 'sl-2,B,w-3;w-4']);
  expect(read('global/dimension.csv').map((r) => r.split(',')[1])).toEqual(['vw-1', 'north', 'vw-2', 'north']);
});

it('the project keeps its metadata, true north only when the sources agree on it', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  const merged = async (name: string, a: object | null, b: object | null) => {
    const dirs = [project(`${name}-a`, 'A'), project(`${name}-b`, 'B')], out = join(dir, name);
    [a, b].forEach((m, i) => m && writeFileSync(join(dirs[i], 'project_metadata.json'), JSON.stringify({ format_version: 2, units: 'ft', ...m })));
    await merge(dirs, out);
    return existsSync(join(out, 'project_metadata.json')) ? JSON.parse(readFileSync(join(out, 'project_metadata.json'), 'utf-8')) : null;
  };
  expect(await merged('same', { project_name: 'P', true_north_deg: -20 }, { true_north_deg: -20 })).toEqual({ format_version: 2, units: 'ft', project_name: 'P', true_north_deg: -20 });
  expect(await merged('one', {}, { true_north_deg: 0 })).toMatchObject({ true_north_deg: 0 });
  expect(await merged('differ', { true_north_deg: 30 }, { true_north_deg: -20 })).toEqual({ format_version: 2, units: 'ft' });
  expect(await merged('units', { units: 'm' }, {})).toBeNull();
  expect(await merged('none', null, null)).toBeNull();
});
