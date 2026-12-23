import { beforeEach, describe, expect, it } from 'vitest';
import { createHarness } from '../test/authorHarness.ts';
import { STARTER_KEY_ATTR } from '../elements/equipment.tsx';
import { lastStarter } from '../elements/equipment_starters.ts';
import { getDrawingFields } from '../model/drawingSchema.ts';
import { startingAttrs } from '../state/editorReducer.ts';
import type { EditorState } from '../state/editorTypes.ts';
import type { SpatialLineElement } from '../model/elements.ts';
import { clearNotice, currentNotice } from '../state/modifyUi.ts';
import { withNewPoint } from '../tools/drawPointTool.ts';
import { finishPortDrag, getPortDragSnapshot, tryStartPortDrag, updatePortDrag } from '../tools/portDragTool.ts';
import { systemLines } from './SystemsPanel.tsx';
import { UNASSIGNED } from './mepView.ts';

type H = ReturnType<typeof createHarness>;
const els = (s: EditorState, table: string) => [...s.document!.elements.values()].filter(e => e.tableName === table);
let h: H;
beforeEach(() => { h = createHarness(); clearNotice(); });

describe('device tools', () => {
  it('start with a real device, not a nameless block', () => {
    const start = (tableName: string, variantId?: string) => startingAttrs(h.state, { tableName, variantId })[STARTER_KEY_ATTR];
    expect(start('equipment')).toBe('fcu_chw_2pipe');
    expect(start('terminal', 'single')).toBe('diffuser_supply');
    expect(start('terminal', 'array')).toBe('sprinkler_pendent');
    expect(lastStarter('column')).toBe('');
  });

  it('a device under the pointer follows its settings at once', () => {
    h.pick('equipment', { [STARTER_KEY_ATTR]: 'fcu_chw_2pipe' });
    const s = { ...h.state, activeTool: 'draw_point', drawingState: { points: [], cursor: { x: 1, y: 1 } }, drawingAttrs: { ...h.state.drawingAttrs, [STARTER_KEY_ATTR]: 'panelboard' } } as EditorState;
    expect(withNewPoint(s)!.preview![0].attrs.equipment_type).toBe('panelboard');
  });

  it('a device grid shows its pipes before the click, and turns its devices', () => {
    h.pick('terminal', { rotation: '30', [STARTER_KEY_ATTR]: 'sprinkler_pendent' }, 'array');
    const s = { ...h.state, activeTool: 'draw_point', drawingState: { points: [{ x: 0, y: 0 }], cursor: { x: 6, y: 6 } } } as EditorState;
    const shown = withNewPoint(s)!.preview!;
    expect(shown.some(e => e.tableName === 'pipe')).toBe(true);
    expect(shown.filter(e => e.tableName === 'terminal').map(e => e.attrs.rotation)).toEqual(['30', '30', '30', '30']);
  });
});

describe('accessories', () => {
  const kinds = () => els(h.state, 'mep_node').map(n => n.attrs.kind).filter(Boolean);
  it('a click puts in what the run under it takes', () => {
    h.pick('duct', { start_z: '3', system_type: 'SA' }); h.click(0, 0); h.click(6, 0); h.done();
    h.pick('pipe', { start_z: '3', system_type: 'CHWS' }); h.click(0, 4); h.click(6, 4); h.done();
    h.pick('mep_node', {}, 'accessory');
    h.click(3, 0); h.click(3, 4);
    expect(kinds()).toEqual(['damper', 'gate_valve']);
  });

  it('a click on nothing says where to click', () => {
    h.pick('mep_node', {}, 'accessory');
    h.click(3, 3);
    expect(kinds()).toEqual([]);
    expect(currentNotice()).toBe('notice.accessoryNoRun');
  });

  it('offers ducts and pipes their own', () => {
    const field = (k: string) => getDrawingFields('mep_node', [], 'accessory').find(f => f.key === k)!;
    expect(field('__kind_duct').options!.map(o => o.value)).toEqual(['damper', 'fire_damper']);
    expect(field('kind').optionsFor!({ kind: 'gate_valve' }, 'en').some(o => o.value.includes('damper'))).toBe(false);
    expect(field('fitting')).toBeUndefined();
  });
});

describe('a run pulled out of a port', () => {
  const PX = 100;
  const pull = (x: number, y: number) => {
    h.pick('equipment', { [STARTER_KEY_ATTR]: 'fcu_chw_2pipe' }); h.click(0, 0); h.done();
    const ctx = {
      dispatch: h.dispatch, svgRef: { current: null }, containerRef: { current: null },
      getState: () => ({ ...h.state, transform: { x: 0, y: 0, scale: PX } }),
      screenToSvg: (cx: number, cy: number) => ({ x: cx / PX, y: cy / PX }), findElementId: () => null, setSnap: () => {},
    } as unknown as Parameters<typeof finishPortDrag>[0];
    const sa = els(h.state, 'connector').find(c => c.attrs.name === 'sa')!;
    const at = (px: number, py: number) => ({ clientX: px * PX, clientY: py * PX, pointerId: 1, target: {} }) as unknown as React.PointerEvent;
    tryStartPortDrag(ctx, at(-0.5, 0), sa.id);
    updatePortDrag(ctx, at(x, y));
    const shown = getPortDragSnapshot()!;
    finishPortDrag(ctx);
    return { shown, ducts: els(h.state, 'duct') as SpatialLineElement[] };
  };

  it('goes straight on when the pointer is off its axis by less than its width', () => {
    const { shown, ducts } = pull(-4, 0.3);
    expect(shown.path).toHaveLength(2);
    expect(shown).toMatchObject({ table: 'duct', systemType: 'SA', sizeX: 0.6, sizeY: 0.15 });
    expect(ducts).toHaveLength(1);
    expect(ducts[0].end.y).toBeCloseTo(0, 9);
  });

  it('turns when it is further off', () => {
    const { shown, ducts } = pull(-4, 2);
    expect(shown.path).toHaveLength(3);
    expect(ducts).toHaveLength(2);
  });
});

it('one list of systems: the defined ones, codes only the elements name, what has none', () => {
  const row = (system: string, curves: number, devices = 0) => ({ system, curves, length: curves, devices, ids: [] });
  const def = (system_type: string) => ({ id: system_type, system_type, name: '', color: '', discipline: 'hvac' });
  const lines = systemLines([def('SA'), def('DHW'), def('FP')], [row('CD', 1), row('DHWS', 2, 1), row('SA', 3), row(UNASSIGNED, 0, 1)]);
  expect(lines.map(l => [l.code, !!l.def, l.curves + l.devices])).toEqual([['SA', true, 3], ['DHW', true, 3], ['FP', true, 0], ['CD', false, 1], [UNASSIGNED, false, 1]]);
});

