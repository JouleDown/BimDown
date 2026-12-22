import { describe, it, expect } from 'vitest';
import '../elements/registerAll.ts';
import { load } from '../test/annotationFixture.ts';
import { rootReducer } from './EditorContext.tsx';
import { liveProject } from './liveProject.ts';

const wallIds = (p: { floors: Map<string, { layers: { tableName: string; csvRows: Map<string, unknown> }[] }> }) =>
  [...(p.floors.get('lv-1')?.layers.find(l => l.tableName === 'wall')?.csvRows.keys() ?? [])];

describe('liveProject', () => {
  it('has the open level\'s edits that state.project does not have yet', async () => {
    const { state } = await load();
    const all = wallIds(state.project!);
    const next = rootReducer(state, { type: 'DELETE_ELEMENTS', ids: ['lv-1:w-1'] });
    expect(wallIds(next.project!)).toEqual(all);
    expect(wallIds(liveProject(next)!.project)).toEqual(all.filter(id => id !== 'w-1'));
  });
});
