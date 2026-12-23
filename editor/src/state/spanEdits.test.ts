// @vitest-environment happy-dom
/** Values typed for a wall or its door that the model cannot hold as typed. */
import { describe, expect, it } from 'vitest';
import '../elements/registerAll.ts';
import { fc } from '../test/memoryDataSource.ts';
import { ProjectShell } from '../test/projectShell.ts';
import type { LineElement } from '../model/elements.ts';
import { spanHeight } from '../schedule/quantities.ts';

const files = () => ({
  'project_metadata.json': JSON.stringify({ format_version: '3.0', units: 'm', spatial_z: 'absolute' }),
  'global/level.csv': 'id,number,name,elevation\nlv-1,1,L1,0\nlv-2,2,L2,3.3\n',
  'lv-1/wall.csv': 'id,number,thickness,top_level_id\nw-1,1,0.2,lv-2\n',
  'lv-1/wall.geojson': fc([{ type: 'Feature', properties: { id: 'w-1' }, geometry: { type: 'LineString', coordinates: [[0, 0], [12, 0]] } }]),
  'lv-1/door.csv': 'id,number,host_id,position,width,height\nd-1,D1,w-1,3,0.9,2.1\n',
});
const el = (p: ProjectShell, id: string) => p.state.document!.elements.get(id)!;
const height = (p: ProjectShell) => spanHeight(el(p, 'w-1'), p.state.project!.levels[0], p.state.project!.levels);

describe('a door typed past the end of its wall', () => {
  it.each([['30', '11.55'], ['0', '0.45'], ['-2', '0.45'], ['12', '11.55']])('%s stops at the end, and says where it is', async (typed, at) => {
    const p = await ProjectShell.open(files());
    await p.dispatch({ type: 'UPDATE_ATTRS', id: 'd-1', attrs: { position: typed } });
    const d = el(p, 'd-1') as LineElement;
    expect([d.attrs.position, d.locationParam, (d.start.x + d.end.x) / 2]).toEqual([at, Number(at), expect.closeTo(Number(at), 6)]);
    expect(p.state.refusal?.key).toBe('notice.atWallEnd');
  });

  it('one on its wall is left as typed, without a word', async () => {
    const p = await ProjectShell.open(files());
    await p.dispatch({ type: 'UPDATE_ATTRS', id: 'd-1', attrs: { position: '5' } });
    expect([el(p, 'd-1').attrs.position, p.state.refusal]).toEqual(['5', undefined]);
  });
});

describe('the height of a wall', () => {
  it('is typed as such and kept as the offset from its top level', async () => {
    const p = await ProjectShell.open(files());
    await p.dispatch({ type: 'UPDATE_ATTRS', id: 'w-1', attrs: { height: '2.8' } });
    const { top_level_id, top_offset, height: own } = el(p, 'w-1').attrs;
    expect([top_level_id, top_offset, own, height(p)]).toEqual(['lv-2', '-0.5', undefined, expect.closeTo(2.8, 6)]);
    await p.dispatch({ type: 'UNDO' });
    expect(height(p)).toBeCloseTo(3.3, 6);
  });

  it('stays when the top is tied to its own level, and follows another level it is tied to', async () => {
    const p = await ProjectShell.open(files());
    await p.dispatch({ type: 'UPDATE_ATTRS', id: 'w-1', attrs: { top_level_id: 'lv-1' } });
    expect([el(p, 'w-1').attrs.top_offset, height(p)]).toEqual(['3.3', expect.closeTo(3.3, 6)]);
    await p.dispatch({ type: 'UPDATE_ATTRS', id: 'w-1', attrs: { height: '2.5' } }, { type: 'UPDATE_ATTRS', id: 'w-1', attrs: { top_level_id: 'lv-2' } });
    expect([el(p, 'w-1').attrs.top_offset, height(p)]).toEqual(['0', expect.closeTo(3.3, 6)]);
  });

  it.each([{ top_offset: '-4' }, { base_offset: '3.3' }, { height: '0' }] as Record<string, string>[])('is never zero or less: %o is refused', async attrs => {
    const p = await ProjectShell.open(files());
    const was = el(p, 'w-1');
    await p.dispatch({ type: 'UPDATE_ATTRS', id: 'w-1', attrs });
    expect([el(p, 'w-1'), p.state.refusal?.key]).toEqual([was, 'notice.topBelowBase']);
  });
});
