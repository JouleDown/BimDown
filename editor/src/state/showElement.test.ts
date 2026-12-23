import { expect, it } from 'vitest';
import '../elements/registerAll.ts';
import { fc, memoryDataSource } from '../test/memoryDataSource.ts';
import { loadProject } from '../utils/loader.ts';
import { elementIndex } from './showElement.ts';

const wall = (id: string, x: number) => ({ type: 'Feature', properties: { id }, geometry: { type: 'LineString', coordinates: [[x, 0], [x, 5]] } });

it('names elements by id, those of every level and of the whole building', async () => {
  const project = await loadProject(memoryDataSource({
    'project_metadata.json': '{"format_version":"3.0","units":"m"}',
    'global/level.csv': 'id,number,name,elevation\nlv-1,1,Level 1,0\nlv-2,2,Level 2,3\n',
    'lv-1/wall.csv': 'id,number\nw-1,A\n', 'lv-1/wall.geojson': fc([wall('w-1', 0)]),
    'lv-2/wall.csv': 'id,number\nw-1,\n', 'lv-2/wall.geojson': fc([wall('w-1', 0)]),
    'global/wall.csv': 'id,number,base_level_id,top_level_id\nw-9,,lv-1,\n', 'global/wall.geojson': fc([wall('w-9', 3)]),
  }));
  const index = elementIndex(project);
  expect(index.get('w-1')).toEqual([{ tableName: 'wall', levelId: 'lv-1', name: 'A' }, { tableName: 'wall', levelId: 'lv-2', name: '' }]);
  expect(index.get('w-9')).toEqual([{ tableName: 'wall', levelId: null, name: '' }]);
});
