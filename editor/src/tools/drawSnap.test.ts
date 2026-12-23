import { snapNameKey } from '../components/SnapOverlay.tsx';
import { describe, it, expect, vi } from 'vitest';
import '../elements/registerAll.ts';
import { compass, drawStep } from './drawSnap.ts';
import { createHarness, type Harness } from '../test/authorHarness.ts';
import type { LineElement, PointElement } from '../model/elements.ts';
import { drawHostedTool } from './drawHostedTool.ts';
import { rotatePlacement } from './placementRotate.ts';
import { drawStairTool } from './drawStairTool.ts';
import { splitTool, trimCornerTool } from './wallModifyTools.ts';
import { offsetTool } from './modifyTools.ts';
import { relocateTool } from './relocateTool.ts';
import { resolveTypedPoint } from './typedInput.ts';
import { escapeTool } from './drawingControl.ts';
import { showNotice } from '../state/modifyUi.ts';
import type { Tool } from '../state/editorTypes.ts';
import { setDisplayUnit } from '../utils/displayUnit.ts';

vi.mock('../state/modifyUi.ts', async load => ({ ...await load<typeof import('../state/modifyUi.ts')>(), showNotice: vi.fn() }));

const of = (h: Harness, table: string) => [...h.state.document!.elements.values()].filter(e => e.tableName === table) as LineElement[];
const type = (h: Harness, s: string) => { for (const k of s) h.key(k); };
const end = (h: Harness) => of(h, 'wall').at(-1)!.end;
const wall = (h: Harness, a: [number, number], b: [number, number]) => { h.pick('wall'); h.click(...a); h.click(...b); h.done(); };

describe('directions and lengths while drawing (21, 34)', () => {
  it('compass gives the nearest of 0 / 45 / 90°', () => {
    expect(compass({ x: 10, y: 3 })).toEqual({ x: 1, y: 0 });
    expect(compass({ x: 10, y: 6 }).y).toBeCloseTo(Math.SQRT1_2, 9);
    expect(compass({ x: -1, y: -10 })).toEqual({ x: 0, y: -1 });
  });

  it('the step follows the zoom: 100 mm at 100 %, 10 mm close up, in whatever unit the project is stored', () => {
    expect(drawStep(1 / 30, 'm')).toBeCloseTo(0.1, 9);
    expect(drawStep(1 / 300, 'm')).toBeCloseTo(0.01, 9);
    expect(drawStep(1 / 3, 'm')).toBeCloseTo(1, 9);
    expect(drawStep(1000 / 30, 'mm')).toBeCloseTo(100, 6);
  });

  for (const table of ['wall', 'beam', 'pipe', 'railing', 'stair']) {
    it(`Shift holds a ${table} to 0 / 45 / 90°`, () => {
      const h = createHarness();
      h.pick(table);
      h.click(0, 0);
      h.click(6.03, 4.91, 0, { shiftKey: true });
      const l = of(h, table)[0] ?? { start: { x: 0, y: 0 }, end: h.state.drawingState!.cursor! };
      expect(l.end.x - l.start.x).toBeCloseTo(l.end.y - l.start.y, 6);
    });
  }

  it('a free wall end takes a round length, also at an angle; a corner nearby wins, Alt takes the pointer', () => {
    const h = createHarness();
    wall(h, [0, 0], [4.013, 0.02]);
    expect(end(h)).toEqual({ x: 4, y: 0 });
    wall(h, [10, 0], [13.017, 1.513]);
    expect(Math.hypot(end(h).x - 10, end(h).y) / 0.05 % 1).toBeCloseTo(0, 6);
    wall(h, [0, 3.37], [4.02, 0.03]);
    expect(end(h)).toEqual({ x: 4, y: 0 });
    h.pick('wall'); h.click(20, 0); h.click(23.017, 0.513, 0, { altKey: true }); h.done();
    expect(end(h).x).toBeCloseTo(23.017, 9);
  });

  it('Shift makes a wall rectangle square', () => {
    const h = createHarness();
    h.pick('wall', { __wall_mode: 'rect' });
    h.click(0, 0); h.click(5, 3.2, 0, { shiftKey: true });
    expect(of(h, 'wall')).toHaveLength(4);
    for (const w of of(h, 'wall')) expect(Math.hypot(w.end.x - w.start.x, w.end.y - w.start.y)).toBeCloseTo(5, 6);
  });

  it('a diagonal move keeps round coordinates round', () => {
    const h = createHarness();
    h.pick('column'); h.click(1, 2); h.done();
    h.dispatch({ type: 'SELECT', ids: [`lv-1:${[...h.state.document!.elements.keys()][0]}`] });
    h.dispatch({ type: 'SET_DRAWING_STATE', state: { points: [{ x: 1, y: 2 }], cursor: { x: 1, y: 2 } } });
    h.dispatch({ type: 'SET_DRAWING_TARGET', target: { tableName: 'move', discipline: '' } });
    h.use(relocateTool);
    h.click(3.01, 4.02);
    expect((of(h, 'column')[0] as unknown as PointElement).position).toEqual({ x: 3, y: 4 });
  });
});

describe('typed values (75)', () => {
  it('@3,2 is 3 across and 2 up, @5<90 is polar, a bare length follows the pointer', () => {
    const h = createHarness();
    h.pick('wall'); h.click(1, 1);
    type(h, '@3,2'); h.key('Enter'); h.done();
    expect(end(h)).toEqual({ x: 4, y: 3 });
    h.pick('wall'); h.click(1, 1); type(h, '@5<90'); h.key('Enter'); h.done();
    expect(end(h)).toEqual({ x: 1, y: 6 });
    h.pick('wall'); h.click(1, 1); type(h, '@-3,2'); h.key('Enter'); h.done();
    expect(end(h)).toEqual({ x: -2, y: 3 });
  });

  it('the typed value also decides where a click lands', () => {
    const h = createHarness();
    h.pick('wall'); h.click(0, 0); type(h, '3.217'); h.click(5, 0); h.done();
    expect(end(h)).toEqual({ x: 3.217, y: 0 });
  });

  it('a mark that means nothing in a length is refused with a reason, and nothing is lost', () => {
    const h = createHarness();
    h.pick('wall'); h.click(0, 0); type(h, '3');
    h.key('#');
    expect(showNotice).toHaveBeenLastCalledWith('notice.typedKey', { key: '#' });
    expect(h.state.drawingState!.typed!.length).toBe('3');
  });

  it('in millimetres 5 is a 5 m wall, also at an angle; ΔX and ΔY are what is typed; 0 says why', () => {
    setDisplayUnit('mm');
    try {
      const to = (s: string, table = 'wall') => {
        const h = createHarness();
        h.pick(table); h.click(0, 0); h.move(1, 0); type(h, s); h.key('Enter'); h.done();
        return of(h, table).map(w => w.end)[0];
      };
      expect([to('5'), to('5<90'), to('3000'), to('3.6'), to('5mm<90')]).toEqual([{ x: 5, y: 0 }, { x: 0, y: 5 }, { x: 3, y: 0 }, { x: 3.6, y: 0 }, { x: 0, y: 0.005 }]);
      expect([to('@3000,2000'), to('@3.0,2.0'), to('@300,5'), to('@5,300')]).toEqual([{ x: 3, y: 2 }, { x: 3, y: 2 }, { x: 0.3, y: 0.005 }, { x: 0.005, y: 0.3 }]);
      // Two small whole numbers are metres, like 5 and 5<45
      expect([to('@3,2'), to('@-3,2'), to('@3,'), to('@0,49'), to('@3mm,200')]).toEqual([{ x: 3, y: 2 }, { x: -3, y: 2 }, { x: 3, y: 0 }, { x: 0, y: 49 }, { x: 0.003, y: 0.2 }]);
      expect([to('@3,2', 'beam'), to('@3,2', 'stair')]).toMatchObject([{ x: 3, y: 2 }, { x: 3, y: 2 }]);
      const move = (typed: string) => resolveTypedPoint({ x: 0, y: 0 }, { x: 1, y: 0 }, { length: typed.split(',')[0], angle: typed.split(',')[1], field: 'angle', relative: true }, 'm');
      expect([move('3,2'), move('-3,2')]).toEqual([{ x: 0.003, y: 0.002 }, { x: -0.003, y: 0.002 }]);
      expect(to('5<90', 'beam')).toEqual({ x: 0, y: 5 });
      for (const zero of ['0', '@0,0']) for (const table of ['wall', 'beam']) {
        vi.mocked(showNotice).mockClear();
        expect(to(zero, table)).toBeUndefined();
        expect(showNotice, zero + table).toHaveBeenCalledWith('input.zeroLength');
      }
    } finally { setDisplayUnit(null); }
  });

  it('works in polygons, beams and stairs too', () => {
    for (const table of ['slab', 'beam', 'stair']) {
      const h = createHarness();
      h.pick(table); h.click(1, 1);
      expect(h.key('@'), table).toBe(true);
    }
  });
});

describe('stairs show and make what is clicked (40, 39)', () => {
  it('a straight stair is as long as clicked, and the preview is the stair the click makes', () => {
    const h = createHarness();
    h.pick('stair', { stair_type: 'straight', step_count: '18' });
    h.click(0, 0); h.click(5.8, 0);
    const [s] = of(h, 'stair');
    expect(s.end.x - s.start.x).toBeCloseTo(5.8, 6);
    expect(h.state.drawingState?.preview).toBeUndefined();
  });

  it('warns when the treads get too shallow, before the click', () => {
    const h = createHarness();
    h.pick('stair', { stair_type: 'straight', step_count: '18' });
    h.click(0, 0);
    h.use({ ...drawStairTool, onPointerDown: undefined });
    h.click(2, 0);
    expect(h.state.drawingState?.note).toMatchObject({ key: 'drawing.stairShort', warn: true });
    expect(h.state.drawingState?.preview?.some(e => e.tableName === 'stair')).toBe(true);
  });

  it('an L clicked on axis stays on axis: corner and second run where they were clicked', () => {
    const h = createHarness();
    h.pick('stair', { stair_type: 'quarter_turn', width: '1.2', step_count: '18' });
    h.click(0, 0); h.click(3.3, 0); h.click(3.3, 3.5);
    const [s] = of(h, 'stair'), [run] = of(h, 'stair_run');
    expect([s.start.y, s.end.y]).toEqual([0, 0]);
    expect(run.start.x).toBeCloseTo(3.3, 6);
    expect(run.end.x).toBeCloseTo(3.3, 6);
  });
});

describe('doors and windows (41, 92)', () => {
  const room = () => { const h = createHarness(); wall(h, [0, 0], [8, 0]); return h; };
  const door = (h: Harness) => of(h, 'door').at(-1)!;

  it('opens to the side the pointer is on, a round distance from the nearer end', () => {
    const h = room();
    h.pick('door');
    h.click(2.013, 0.08); expect(door(h).attrs.swing_side).toBe('left');
    h.click(6.013, -0.08); expect(door(h).attrs.swing_side).toBe('right');
    const w = Math.abs(door(h).end.x - door(h).start.x);
    expect((8 - 6.013 - w / 2) / 0.05).not.toBeCloseTo(Math.round((8 - 6.013 - w / 2) / 0.05), 3);
    const gap = 8 - Math.max(door(h).end.x, door(h).start.x);
    expect(gap / 0.05).toBeCloseTo(Math.round(gap / 0.05), 1);
  });

  it('says there is no room on another door, not on the one just placed', () => {
    const h = room();
    h.pick('door');
    h.click(3, 0.05);
    h.use({ cursor: '', onPointerMove: drawHostedTool.onPointerMove });
    h.click(3.05, 0.05);
    expect(h.state.drawingState?.note).toBeUndefined();
    h.click(6, 0.05); h.click(3.05, 0.05);
    expect(h.state.drawingState?.note).toMatchObject({ key: 'notice.insertOverlap', warn: true });
  });

  it('a typed distance is measured from the nearer end; Space swaps the hinge', () => {
    const h = room();
    h.pick('door', { width: '0.9' });
    h.use({ cursor: '', onPointerMove: drawHostedTool.onPointerMove, onKeyDown: drawHostedTool.onKeyDown });
    h.click(6, 0.05);
    const before = h.state.drawingState!.preview![0].attrs.hinge_position ?? 'start';
    rotatePlacement({ ...h.state, activeTool: 'draw_hosted' }, h.dispatch);
    h.click(6, 0.05);
    expect(h.state.drawingState!.preview![0].attrs.hinge_position).not.toBe(before);
    type(h, '0.337'); h.key('Enter');
    expect(8 - Math.max(door(h).start.x, door(h).end.x)).toBeCloseTo(0.337, 3);
  });
});

describe('Esc (92)', () => {
  const at = (h: Harness, tool: Tool, state: object) => ({ ...h.state, activeTool: tool, drawingState: { points: [], cursor: null, ...state } });
  it('drops the step in progress, else goes back to Select, in every tool', () => {
    const h = createHarness();
    for (const tool of ['draw_line', 'draw_hosted', 'draw_point', 'draw_polygon', 'draw_grid', 'draw_section', 'relocate_hosted', 'split', 'trim_corner', 'match_type', 'offset', 'draw_text'] as Tool[]) {
      const sent: { type: string; tool?: string }[] = [];
      expect(escapeTool(at(h, tool, {}) as never, a => { sent.push(a as never); }), tool).toBe(true);
      expect(sent, tool).toContainEqual({ type: 'SET_TOOL', tool: 'select' });
    }
    for (const [tool, state] of [['draw_line', { points: [{ x: 0, y: 0 }] }], ['trim_corner', { pick: { id: 'w', point: { x: 0, y: 0 } } }]] as [Tool, object][]) {
      const sent: { type: string }[] = [];
      escapeTool(at(h, tool, state) as never, a => { sent.push(a as never); });
      expect(sent.map(a => a.type)).toEqual(['SET_DRAWING_STATE']);
    }
    expect(escapeTool(at(h, 'select', {}) as never, () => {})).toBe(false);
  });

  it('a door just placed leaves nothing in progress', () => {
    const h = createHarness();
    wall(h, [0, 0], [8, 0]);
    h.pick('door'); h.click(3, 0);
    const sent: object[] = [];
    escapeTool({ ...h.state, activeTool: 'draw_hosted' } as never, a => { sent.push(a); });
    expect(sent).toContainEqual({ type: 'SET_TOOL', tool: 'select' });
  });
});

describe('trim, extend and split show the change (70)', () => {
  it('trim shows what stays and what goes', () => {
    const h = createHarness();
    wall(h, [0, 0], [6, 0]); wall(h, [4, -2], [4, 3]);
    h.use(trimCornerTool);
    h.click(1, 0);
    h.use({ cursor: '', onPointerMove: trimCornerTool.onPointerMove });
    h.click(4, 2);
    const m = h.state.drawingState?.modify;
    expect(m?.preview?.length).toBeGreaterThan(0);
    const cut = (m?.cut ?? []).map(c => Math.hypot(c.end.x - c.start.x, c.end.y - c.start.y)).sort();
    expect(cut).toHaveLength(2);
    expect(cut[0]).toBeCloseTo(2, 3); expect(cut[1]).toBeCloseTo(2, 3);
  });

  it('split shows both lengths and takes a typed one from the nearer end', () => {
    const h = createHarness();
    wall(h, [0, 0], [6, 0]);
    h.use({ cursor: '', onPointerMove: splitTool.onPointerMove, onKeyDown: splitTool.onKeyDown });
    h.click(1.03, 0);
    const d = h.state.drawingState!.dims!;
    expect(d.map(x => Math.round(Math.hypot(x.b.x - x.a.x, x.b.y - x.a.y) * 1000))).toEqual([1050, 4950]);
    type(h, '1.234'); h.key('Enter');
    expect(of(h, 'wall').map(w => Math.round(Math.hypot(w.end.x - w.start.x, w.end.y - w.start.y) * 1000)).sort()).toEqual([1234, 4766]);
  });

  it('a typed cut follows the wall rule in millimetres, and says why there is none', () => {
    setDisplayUnit('mm');
    try {
      const h = createHarness();
      wall(h, [0, 0], [6, 0]);
      h.use({ cursor: '', onPointerMove: splitTool.onPointerMove, onKeyDown: splitTool.onKeyDown });
      h.click(1.03, 0);
      type(h, '9'); h.key('Enter');
      expect(of(h, 'wall')).toHaveLength(1);
      expect(showNotice).toHaveBeenLastCalledWith('notice.splitNoRoom', { min: '100 mm', length: '6000 mm' });
      h.key('Backspace'); type(h, '2'); h.key('Enter');
      expect(of(h, 'wall').map(w => +(w.end.x - w.start.x).toFixed(6)).sort()).toEqual([2, 4]);
    } finally { setDisplayUnit(null); }
  });
});

describe('offset', () => {
  it('previews and uses the typed distance; Enter offsets the line pointed at, one undo takes it back', () => {
    const h = createHarness();
    wall(h, [0, 0], [6, 0]);
    h.dispatch({ type: 'SET_DRAWING_STATE', state: { points: [], cursor: null, modify: {} } });
    h.use({ cursor: '', onPointerMove: offsetTool.onPointerMove, onKeyDown: offsetTool.onKeyDown }, 'w-1');
    h.click(3, 0.05);
    type(h, '1.25');
    expect((h.state.drawingState!.modify!.preview![0] as LineElement).start.y).toBeCloseTo(1.25, 6);
    h.key('Enter');
    expect(of(h, 'wall').map(w => +w.start.y.toFixed(6))).toEqual([0, 1.25]);
    h.dispatch({ type: 'UNDO' });
    expect(of(h, 'wall')).toHaveLength(1);
  });
});

describe('the name beside the cursor', () => {
  it('is that of a point there, not of one it only lines up with', () => {
    const at = (x: number, y: number, onPoint: boolean) => ({ point: { x, y }, snapX: null, snapY: null, guides: [], dominantType: 'endpoint' as const, ...(onPoint ? { onPoint } : {}) });
    expect([snapNameKey(at(0, 0, true)), snapNameKey(at(0, 5, false)), snapNameKey(null)]).toEqual(['snap.endpoint', null, null]);
  });
});
