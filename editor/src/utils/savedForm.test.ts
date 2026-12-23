import { expect, it } from 'vitest';
import '../elements/registerAll.ts';
import { fc } from '../test/memoryDataSource.ts';
import { savedForm } from './savedForm.ts';

const files = new Map(Object.entries({
  'project_metadata.json': '{"format_version":"3.0","units":"m","spatial_z":"absolute"}',
  'global/level.csv': 'id,name,number,elevation\nlv-1,L1,1,0\n',
  'global/wall_type.csv': 'id,name,thickness\nwt-1,A,0.2\n',
  'global/grid.csv': 'id,number,start_x,start_y,end_x,end_y\ngr-1,1,0,0,0,9.0\n',
  'lv-1/wall.csv': 'id,type_id,thickness\nw-1,wt-1,0.2\nw-2,wt-1,0.3\n',
  'lv-1/wall.geojson': fc(['w-1', 'w-2'].map(id => ({ type: 'Feature', properties: { id }, geometry: { type: 'LineString', coordinates: [[0, 0], [0, 4.00001]] } }))),
}));

it('is what the editor writes with nothing edited, and stays that when read again', async () => {
  const once = await savedForm(files, 'lv-1/wall');
  expect([...once.keys()].sort()).toEqual(['lv-1/wall.csv', 'lv-1/wall.geojson']);
  const [, one, two] = once.get('lv-1/wall.csv')!.trim().split('\n');
  expect(one).not.toContain('0.2'); // the type says it
  expect(two).toContain('0.3');
  expect(await savedForm(new Map([...files, ...once]), 'lv-1/wall')).toEqual(once);
  expect((await savedForm(files, 'global/level')).get('global/level.csv')).toBe('id,number,name,elevation\nlv-1,1,L1,0\n');
  expect((await savedForm(files, 'global/grid')).get('global/grid.csv')).toContain('gr-1,1,0,0,0,9\n');
  expect((await savedForm(files, 'global/wall_type')).has('global/wall_type.csv')).toBe(true);
  expect((await savedForm(files, 'lv-1/nothing')).size).toBe(0);
});
