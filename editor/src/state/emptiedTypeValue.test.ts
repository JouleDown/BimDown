// @vitest-environment happy-dom
/** A parameter of the type that is emptied on an element follows the type at once, not only once the file is read again. */
import { expect, it } from 'vitest';
import { fc } from '../test/memoryDataSource.ts';
import { ProjectShell } from '../test/projectShell.ts';
import type { LineElement } from '../model/elements.ts';

const line = (id: string, y: number) => ({ type: 'Feature', properties: { id }, geometry: { type: 'LineString', coordinates: [[0, y], [10, y]] } });
const files = () => ({
  'project_metadata.json': JSON.stringify({ format_version: '3.0', units: 'm', spatial_z: 'absolute' }),
  'global/level.csv': 'id,number,name,elevation\nlv-1,1,L1,0\nlv-2,2,L2,3\n',
  'global/curtain_wall_type.csv': 'id,name,description,material,u_spacing,v_spacing,panel_material,mullion_width,mullion_depth,mullion_profile,solid_material\ncwt-1,A,,aluminum,1.5,1.2,glass,0.05,0.15,rect,aluminum\n',
  'global/wall_type.csv': 'id,name,description,material,thickness\nwt-1,W,,concrete,0.3\n',
  'lv-1/curtain_wall.csv': 'id,number,base_offset,top_level_id,top_offset,type_id,u_grid_count,v_grid_count,u_spacing,v_spacing,u_grids,v_grids,panels\ncw-1,1,,lv-2,,cwt-1,,,,3,,,\n',
  'lv-1/curtain_wall.geojson': fc([line('cw-1', 0)]),
  'lv-1/wall.csv': 'id,number,base_offset,top_level_id,top_offset,type_id,material,thickness\nw-1,1,,lv-2,,wt-1,,0.5\n',
  'lv-1/wall.geojson': fc([line('w-1', 5)]),
});

it.each([['cw-1', 'v_spacing', '3', '1.2'], ['w-1', 'thickness', '0.5', '0.3']])('%s: %s emptied is the type\'s, on the plan and after a reload; undo gives the own value back', async (id, key, own, ofType) => {
  const p = await ProjectShell.open(files()), at = (q: ProjectShell) => q.state.document!.elements.get(id) as LineElement;
  expect(at(p).attrs[key]).toBe(own);
  await p.dispatch({ type: 'UPDATE_ATTRS', id, attrs: { [key]: '' } });
  expect(at(p).attrs[key]).toBe(ofType);
  const again = at(await ProjectShell.open({ ...p.ds.files }));
  expect([again.attrs[key], again.strokeWidth]).toEqual([ofType, at(p).strokeWidth]);
  await p.dispatch({ type: 'UNDO' });
  expect(at(p).attrs[key]).toBe(own);
});
