import { describe, expect, it } from 'vitest';
import '../elements/registerAll.ts';
import { loadProject } from '../utils/loader.ts';
import { memoryDataSource, fc } from '../test/memoryDataSource.ts';
import { planTitle } from '../export/drawing/labels.ts';
import { buildPlanDrawing } from '../export/drawing/plan.ts';
import { SCHEDULES, scheduleRows } from '../schedule/schedules.ts';
import { levelLines } from '../views/viewGeometry.ts';
import { levelNameIn, typedLevelName } from './displayNames.ts';

describe('a level has one name in a language', () => {
  it('floor list, plan title, schedules and elevations agree', async () => {
    const project = await loadProject(memoryDataSource({
      'project_metadata.json': JSON.stringify({ format_version: '3.0', units: 'm', spatial_z: 'absolute' }),
      'global/level.csv': 'id,number,name,elevation\nlv-1,1,Ground Floor,0\nlv-2,2,Level 2,3\nlv-3,3,Mezzanine,6\n',
      'lv-1/wall.csv': 'id,number,thickness\nw-1,,0.2\n',
      'lv-1/wall.geojson': fc([{ type: 'Feature', properties: { id: 'w-1' }, geometry: { type: 'LineString', coordinates: [[0, 0], [4, 0]] } }]),
    }));
    expect(project.levels.map(l => levelNameIn(l, 'zh'))).toEqual(['首层', '2 层', 'Mezzanine']);
    expect(project.levels.map(l => levelNameIn(l, 'en'))).toEqual(['Ground Floor', 'Level 2', 'Mezzanine']);
    expect(levelLines(project.levels, 'zh').map(l => l.name)).toEqual(['首层', '2 层', 'Mezzanine']);
    const name = buildPlanDrawing({ project, levelId: 'lv-1', lang: 'zh' }, 100)!.levelName;
    expect(planTitle('zh', 'architecture', name)).toBe('首层建筑平面图');
    const walls = SCHEDULES.find(s => s.key === 'walls')!;
    expect(scheduleRows(walls, project, 'm', t => t, undefined, undefined, 'zh')[0].values.level).toBe('首层');
  });

  it('renaming stores what was typed, and nothing when the shown name is left as it is', () => {
    const t = ((k: string) => (k === 'levelName.ground' ? '首层' : k)) as Parameters<typeof typedLevelName>[0];
    const level = { id: 'lv-1', number: '1', name: 'Ground Floor' };
    expect(typedLevelName(t, level, '首层')).toBe('Ground Floor');
    expect(typedLevelName(t, level, '  ')).toBe('Ground Floor');
    expect(typedLevelName(t, level, ' 大堂 ')).toBe('大堂');
  });
});
