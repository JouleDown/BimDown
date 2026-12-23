import { describe, expect, it } from 'vitest';
import '../elements/registerAll.ts';
import { loadProject } from '../utils/loader.ts';
import { memoryDataSource, fc } from '../test/memoryDataSource.ts';
import { planTitle } from '../export/drawing/labels.ts';
import { buildPlanDrawing } from '../export/drawing/plan.ts';
import { SCHEDULES, scheduleRows } from '../schedule/schedules.ts';
import { levelLines } from '../views/viewGeometry.ts';
import { builtInText, groupLabel, levelNameIn, placeName, setNamesSource, systemLabel, typeNameIn, typedLevelName, typedText } from './displayNames.ts';
import { starterTypes } from './types/starter.ts';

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

describe('texts the app wrote are shown in Chinese, the stored ones stay', () => {
  it('starter types: names, descriptions and layers', () => {
    const same = /^(XPS|PIR|EPS 100)$/;
    for (const t of starterTypes()) {
      expect(typeNameIn(t, 'zh'), t.id).toMatch(/[\u4e00-\u9fff]/);
      expect(typeNameIn(t, 'en')).toBe(t.name);
      for (const text of [t.description, ...t.layers.map(l => l.name)].filter(x => x && !same.test(x)))
        expect(builtInText(text, 'zh'), text).toMatch(/[\u4e00-\u9fff]/);
    }
    expect(typeNameIn({ id: 'wt-concrete-200', name: 'My wall' }, 'zh')).toBe('My wall');
  });

  it('library systems and default groups', () => {
    expect(systemLabel({ system_type: 'CHWS', name: 'Chilled Water Supply' }, 'zh')).toBe('冷冻水供水');
    expect(systemLabel({ system_type: 'CHWS', name: 'North loop' }, 'zh')).toBe('North loop');
    const t = ((k: string) => (k === 'group.name' ? '组' : k)) as Parameters<typeof groupLabel>[0];
    expect([groupLabel(t, 'Group 2'), groupLabel(t, 'Core')]).toEqual(['组 2', 'Core']);
  });

  it('room names only in the example buildings: a room someone called Kitchen stays Kitchen', () => {
    setNamesSource(undefined);
    expect(placeName('Kitchen', 'zh')).toBe('Kitchen');
    setNamesSource('IFC (Duplex_A_20110907.ifc, Duplex_MEP_20110907.ifc) via bimdown import-ifc');
    expect([placeName('Kitchen', 'zh'), placeName('Kitchen', 'en'), placeName('Sauna', 'zh')]).toEqual(['厨房', 'Kitchen', 'Sauna']);
    setNamesSource(undefined);
  });

  it('a shown name left as it is keeps the stored one', () => {
    expect([typedText('厨房', '厨房', 'Kitchen'), typedText('餐厅', '厨房', 'Kitchen')]).toEqual(['Kitchen', '餐厅']);
  });
});
