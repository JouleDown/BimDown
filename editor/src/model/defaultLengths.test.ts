import { afterEach, describe, expect, it } from 'vitest';
import '../elements/registerAll.ts';
import { allElementModules } from '../elements/registry.ts';
import { setAnnotationUnits } from '../annotation/geometry.ts';
import { getStarter } from '../elements/equipment_starters.ts';
import { variantDefaults } from '../tools/variantDefaults.ts';
import { getDefaultDrawingAttrs, getDrawingFields } from './drawingSchema.ts';
import { defaultAttrs } from './defaults.ts';
import type { ProjectUnit } from '../types.ts';

afterEach(() => setAnnotationUnits('m'));
const inUnit = <T>(unit: ProjectUnit, f: () => T): T => { setAnnotationUnits(unit); try { return f(); } finally { setAnnotationUnits('m'); } };

describe('default sizes in the unit of the project', () => {
  it('a door is 0.9 m wide in feet, inches and millimetres', () => {
    const of = (unit: ProjectUnit) => inUnit(unit, () => [defaultAttrs('door', 'lv-1').width, getDefaultDrawingAttrs('door', 'lv-1', []).width]);
    expect([of('m'), of('ft'), of('in'), of('mm')]).toEqual([['0.9', '0.9'], ['2.95276', '2.95276'], ['35.4331', '35.4331'], ['900', '900']]);
  });

  it('so is every length a tool starts from, and nothing else changes', () => {
    let lengths = 0;
    for (const mod of allElementModules()) {
      for (const variant of [undefined, ...(mod.toolbarVariants ?? []).map(v => v.id)]) {
        const read = () => ({ ...defaultAttrs(mod.table, 'lv-1'), ...variantDefaults(mod.table, variant), ...getDefaultDrawingAttrs(mod.table, 'lv-1', [{ id: 'lv-1', number: '1', name: '1', elevation: 0 }], variant) });
        const m = read(), mm = inUnit('mm', read);
        const isLength = new Set(getDrawingFields(mod.table, undefined, variant).filter(f => f.unit === 'm').map(f => f.key));
        for (const [k, v] of Object.entries(m)) {
          const n = Number(v);
          if (!n || !Number.isFinite(n)) expect(mm[k], `${mod.table} ${k}`).toBe(v);
          else if (isLength.has(k)) { lengths++; expect(Number(mm[k]), `${mod.table} ${variant} ${k}`).toBeCloseTo(n * 1000, 6); }
          else expect([n, n * 1000], `${mod.table} ${k}`).toContain(Number(mm[k]));
        }
      }
    }
    expect(lengths).toBeGreaterThan(40);
  });

  it('counts, angles and paper sizes stay', () => {
    inUnit('mm', () => {
      expect(defaultAttrs('stair', 'lv-1')).toMatchObject({ step_count: '18', width: '1200', end_z: '3000' });
      expect(variantDefaults('roof', 'by_walls')).toMatchObject({ slope: '30', __overhang: '500' });
      expect(defaultAttrs('text_note', 'lv-1').paper_size).toBe('2.5');
      expect(defaultAttrs('circuit', 'lv-1').rating).toBe('16');
    });
  });

  it('library equipment comes with its size and ports converted, directions kept', () => {
    const s = inUnit('mm', () => getStarter('ahu_chw_2pipe'))!;
    expect(s.default_size).toEqual({ w: 2400, d: 1200, h: 1500 });
    expect(s.ports[0]).toMatchObject({ offset: [-1200, 0, 1050], dir: [-1, 0, 0], size_w: 800, size_h: 500 });
    expect(getStarter('ahu_chw_2pipe')!.default_size.w).toBe(2.4);
  });
});
