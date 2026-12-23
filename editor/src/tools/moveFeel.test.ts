import { afterEach, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../test/authorHarness.ts';
import type { ToolContext } from './types.ts';
import type { CanonicalElement, LineElement, PointElement, PolygonElement } from '../model/elements.ts';
import { selectTool } from './selectTool.ts';
import { relocateTool } from './relocateTool.ts';
import { startRelocate } from './relocateHostedTool.ts';
import { createNudge } from './nudge.ts';
import { pointOnArc } from '../geometry/arc.ts';

const el = (h: Harness, id: string) => h.state.document!.elements.get(id) as LineElement;
const steps = (h: Harness) => h.state.history.undoStack.length;
const select = (h: Harness, ...ids: string[]) => { h.dispatch({ type: 'SET_TOOL', tool: 'select' }); h.dispatch({ type: 'SELECT', ids: ids.map(i => `lv-1:${i}`), exact: true }); };
const at = (h: Harness, id: string) => +Number(el(h, id).attrs.position).toFixed(6);
/** The middle of a door in the plan. */
const mid = (h: Harness, id: string) => [(el(h, id).start.x + el(h, id).end.x) / 2, (el(h, id).start.y + el(h, id).end.y) / 2].map(v => +v.toFixed(6));

/** Project length units per metre; the harness viewport shows 100 px a unit. */
let restore: Harness | null = null;
function inUnits(h: Harness, units: string) {
  h.dispatch({ type: 'SET_PROJECT', model: 'u', grids: [], project: { ...h.state.project!, metadata: { ...h.state.project!.metadata, units } as never } });
  restore = h;
}
afterEach(() => { if (restore) inUnits(restore, 'm'); restore = null; });

/** A closed 10 x 8 room: w-1 bottom, w-2 right, w-3 top, w-4 left; a door, a window and an opening in w-1, a door in w-2. */
function room() {
  const h = createHarness();
  h.pick('wall');
  for (const [x, y] of [[0, 0], [10, 0], [10, 8], [0, 8], [0, 0]]) h.click(x, y);
  h.done();
  h.pick('door', { width: '0.9' }); h.click(3, 0); h.click(10, 4); h.done();
  h.pick('window', { width: '1' }); h.click(5, 0); h.done();
  h.pick('opening', { width: '1' }, 'wall'); h.click(8, 0); h.done();
  return h;
}
const INSERTS = ['d-1', 'wn-1', 'op-1'];

describe('doors, windows and openings on a wall that moves', () => {
  it('stay where they are when the corners hold the wall: no arrow, Move or drag along it does anything', () => {
    const h = room(), n = steps(h), was = JSON.stringify([...h.state.document!.elements]);
    select(h, 'w-1');
    const nudge = createNudge(() => h.state, h.dispatch);
    nudge.press('ArrowLeft', true, 0.01); nudge.release('ArrowLeft');
    h.dispatch({ type: 'MOVE_ELEMENTS', ids: ['lv-1:w-1'], dx: 1, dy: 0 });
    h.use(selectTool, 'lv-1:w-1');
    h.drag([[4, 0], [4.5, 0], [6, 0]]);
    expect(JSON.stringify([...h.state.document!.elements])).toBe(was);
    expect(steps(h)).toBe(n);
  });

  it('keep their place on it when a drag across drifts sideways', () => {
    const h = room(), was = INSERTS.map(id => at(h, id));
    select(h, 'w-1');
    h.use(selectTool, 'lv-1:w-1');
    h.drag([[4, 0], [4.3, -1], [4.6, -2]]);
    expect(el(h, 'w-1').start).toEqual({ x: 0, y: -2 });
    expect(el(h, 'w-1').end).toEqual({ x: 10, y: -2 });
    expect(INSERTS.map(id => at(h, id))).toEqual(was);
    expect(mid(h, 'd-1')).toEqual([3, -2]);
  });

  it('two walls selected together: each keeps its own', () => {
    const h = room();
    select(h, 'w-1', 'w-2');
    h.dispatch({ type: 'MOVE_ELEMENTS', ids: ['lv-1:w-1', 'lv-1:w-2'], dx: 1, dy: -1 });
    // w-1 is held on the left and w-2 at the top: both get longer
    expect([el(h, 'w-1').start, el(h, 'w-1').end]).toEqual([{ x: 0, y: -1 }, { x: 11, y: -1 }]);
    expect(mid(h, 'd-1')).toEqual([3, -1]);
    expect(mid(h, 'd-2')).toEqual([11, 4]);
  });

  it('travel with a free wall, and with a whole room', () => {
    const h = createHarness();
    h.pick('wall'); h.click(0, 0); h.click(6, 0); h.done();
    h.pick('door', { width: '0.9' }); h.click(3, 0); h.done();
    h.dispatch({ type: 'MOVE_ELEMENTS', ids: ['lv-1:w-1'], dx: 2, dy: 1 });
    expect([mid(h, 'd-1'), at(h, 'd-1')]).toEqual([[5, 1], 3]);
    const r = room();
    r.dispatch({ type: 'MOVE_ELEMENTS', ids: ['w-1', 'w-2', 'w-3', 'w-4'].map(i => `lv-1:${i}`), dx: 2, dy: 1 });
    expect([mid(r, 'd-1'), mid(r, 'd-2')]).toEqual([[5, 1], [12, 5]]);
  });

  it('travel with a wall that takes the walls teed into it along', () => {
    const h = createHarness();
    h.pick('wall'); h.click(0, 0); h.click(6, 0); h.done();
    h.pick('wall'); h.click(4, 0); h.click(4, 5); h.done();
    h.pick('door', { width: '0.9' }); h.click(2, 0); h.done();
    h.dispatch({ type: 'MOVE_ELEMENTS', ids: ['lv-1:w-1'], dx: 1, dy: 0 });
    expect([mid(h, 'd-1'), at(h, 'd-1')]).toEqual([[3, 0], 2]);
  });
});

describe('dragging goes by round distances', () => {
  const wallAt = (h: Harness, y: number, len = 5) => {
    const w = { ...el(h, 'w-1'), start: { x: 0.333, y }, end: { x: 0.333 + len, y } };
    h.dispatch({ type: 'APPLY_PATCH', patches: new Map([['w-1', w]]), description: 'x' });
  };
  const oneWall = () => { const h = createHarness(); h.pick('wall'); h.click(0, 0); h.click(5, 0); h.done(); select(h, 'w-1'); h.use(selectTool, 'lv-1:w-1'); return h; };

  it('round coordinates stay round, odd ones keep their rest', () => {
    const h = oneWall();
    h.drag([[2, 0], [2.3, 1], [3.234, 2.577]]);
    expect(el(h, 'w-1').start).toEqual({ x: 1.25, y: 2.6 });
    wallAt(h, 0.777);
    h.drag([[2, 0.777], [2.3, 2], [3.234, 3.354]]);
    expect(el(h, 'w-1').start.x - 0.333).toBeCloseTo(1.25, 9);
    expect(el(h, 'w-1').start.y - 0.777).toBeCloseTo(2.6, 9);
  });

  it('in millimetres and feet too', () => {
    // At 100 px a unit: whole millimetres, quarter inches
    for (const [units, perUnit] of [['mm', 1], ['ft', 48]] as const) {
      const h = createHarness();
      inUnits(h, units);
      h.dispatch({ type: 'INIT_DOCUMENT', document: { levelId: 'lv-1', elements: new Map() } });
      h.pick('wall'); h.click(0, 0); h.click(5000, 0); h.done();
      select(h, 'w-1'); h.use(selectTool, 'lv-1:w-1');
      h.drag([[2, 0], [30, 300], [123.4, 1057.7037]]);
      const y = el(h, 'w-1').start.y;
      expect(y, units).toBeGreaterThan(1050);
      expect(Math.abs(y * perUnit - Math.round(y * perUnit)), units).toBeLessThan(1e-6);
      inUnits(h, 'm');
    }
  });

  it('what it meets wins over the round distance', () => {
    const h = oneWall();
    h.pick('column'); h.click(3, 7); h.done();
    h.dispatch({ type: 'APPLY_PATCH', patches: new Map<string, CanonicalElement>([['c-1', { ...(el(h, 'c-1') as unknown as PointElement), position: { x: 3.017, y: 7.023 } }]]), description: 'x' });
    select(h, 'w-1');
    h.use(selectTool, 'lv-1:w-1');
    h.drag([[2, 0], [3, 3], [5.0, 7.0]]);
    expect(el(h, 'w-1').start).toEqual({ x: 3.017, y: 7.023 });
  });
});

describe('Move and Copy', () => {
  const start = (mode: 'move' | 'copy') => {
    const h = createHarness();
    h.pick('wall'); h.click(0, 0); h.click(10, 0); h.done();
    select(h, 'w-1');
    startRelocate(h.state, h.dispatch, mode);
    h.use(relocateTool);
    return h;
  };
  const shown = (h: Harness) => { const d = h.state.drawingState!; return [d.cursor!.x - d.points[0].x, d.cursor!.y - d.points[0].y].map(v => +v.toFixed(6)); };

  it('with the pointer on it, leave it where it is until the pointer moves, then take it as far as the pointer goes; one click places it', () => {
    const h = start('move');
    h.move(3, 0.05);
    expect(shown(h)).toEqual([0, 0]);
    h.move(4, 2.05);
    expect(shown(h)).toEqual([1, 2]);
    h.click(4, 2.05);
    expect([el(h, 'w-1').start, h.state.activeTool]).toEqual([{ x: 1, y: 2 }, 'select']);
  });

  it('the ghost of a wall its corners hold goes only where the wall will go', () => {
    const h = room();
    select(h, 'w-1');
    startRelocate(h.state, h.dispatch, 'move');
    h.use(relocateTool);
    h.move(3, 0); h.move(5, 2);
    const ghost = h.state.drawingState!.modify!.preview!.map(g => [g.id, (g as LineElement).start, (g as LineElement).end]);
    h.click(5, 2);
    expect(el(h, 'w-1').start).toEqual({ x: 0, y: 2 });
    expect(ghost).toEqual(ghost.map(([id]) => [id, el(h, id as string).start, el(h, id as string).end]));
  });

  it('coming from the button, one click on the target puts it there', () => {
    const h = start('move');
    h.move(3, 6); h.click(2, 4);
    expect(el(h, 'w-1').start).toEqual({ x: -3, y: 4 }); // (by its middle, the nearest)
  });

  it('coming from the button, a first click on it is the point it is held by', () => {
    const h = start('move'), n = steps(h);
    h.move(3, 6); h.move(3, 0.02);
    expect(shown(h)).toEqual([0, 0]);
    h.click(3, 0.02);
    expect([shown(h), h.state.activeTool, steps(h)]).toEqual([[0, 0], 'relocate', n]);
    h.click(3, 4.02);
    expect(el(h, 'w-1').start).toEqual({ x: 0, y: 4 });
  });

  it('a curved wall is taken hold of on its curve, not on the line between its ends', () => {
    const arc = { rx: 5, ry: 5, rotation: 0, largeArc: false, sweep: true };
    const curved = () => { const h = start('move'); h.dispatch({ type: 'RESIZE_ELEMENT', id: 'w-1', changes: { start: { x: 0, y: 0 }, end: { x: 10, y: 0 }, arc } }); return h; };
    let h = curved();
    const on = pointOnArc({ x: 0, y: 0 }, { x: 10, y: 0 }, arc, 0.25).point;
    h.move(3, 20); h.move(on.x, on.y); h.click(on.x, on.y);
    expect([el(h, 'w-1').start, h.state.activeTool]).toEqual([{ x: 0, y: 0 }, 'relocate']);
    h = curved();
    h.move(3, 20); h.move(3, 0); h.click(3, 0);
    expect(el(h, 'w-1').start).not.toEqual({ x: 0, y: 0 });
    expect(h.state.activeTool).toBe('select');
  });

  it('what the ghost shows is what a click does, also a few pixels from an end or the middle', () => {
    for (const [x, y] of [[5, 0.05], [0.05, 0]]) for (const far of [0.04, 0.05, 0.06, 0.08, 0.1, 0.2]) {
      const h = start('move');
      h.move(x, y); h.move(x, y + far);
      const [dx, dy] = shown(h);
      expect(dy, `${far}`).toBeGreaterThan(0);
      h.click(x, y + far);
      expect([el(h, 'w-1').start, h.state.activeTool], `${far}`).toEqual([{ x: dx, y: dy }, 'select']);
    }
  });

  it('a slab is taken anywhere in it; coming from the button, one click puts it there, also over itself', () => {
    const slab = (fromButton: boolean) => {
      const h = createHarness();
      h.pick('slab');
      for (const [x, y] of [[0, 0], [8, 0], [8, 6], [0, 6], [0, 0]]) h.click(x, y);
      h.done();
      select(h, 'sl-1');
      startRelocate(h.state, h.dispatch, 'move', fromButton);
      h.use(relocateTool);
      return h;
    };
    const corner = (h: Harness) => (h.state.document!.elements.get('sl-1') as unknown as PolygonElement).vertices[0];
    let h = slab(false);
    h.move(3, 2); expect(shown(h)).toEqual([0, 0]);
    h.click(4, 4); expect(corner(h)).toEqual({ x: 1, y: 2 });
    h = slab(true);
    h.move(2, 1); h.click(1, 1); expect(corner(h)).toEqual({ x: 1, y: 1 });
  });

  describe('in 3D', () => {
    /** Looks north and down: a pixel up the screen is further away on a plane, and what stands higher shows higher. */
    const DOWN = 0.5;
    const view = (h: Harness, hit: { id: string; z: number } | null) => {
      const plan = (cx: number, cy: number, z = 0) => ({ x: cx / 100, y: (cy / 100 - z) / DOWN });
      const ctx = {
        dispatch: h.dispatch, getState: () => h.state, setSnap: () => {}, findElementId: () => null, screenToSvg: plan,
        screenToScenePoint: (cx: number, cy: number) => (hit ? { elementId: hit.id, ...plan(cx, cy, hit.z), elevation: hit.z } : null),
      } as unknown as ToolContext;
      const at = (cx: number, cy: number) => ({ clientX: cx, clientY: cy, button: 0, pointerType: 'mouse' }) as unknown as React.PointerEvent;
      return { move: (x: number, y: number) => relocateTool.onPointerMove!(ctx, at(x, y)), click: (x: number, y: number) => { relocateTool.onPointerMove!(ctx, at(x, y)); relocateTool.onPointerDown!(ctx, at(x, y)); } };
    };

    it('with the pointer on the face or the top, it follows from there at that height', () => {
      for (const z of [0.2, 1.5, 3]) {
        const h = start('move'), hit = { id: 'lv-1:w-1', z }, v = view(h, hit);
        v.move(300, z * 100);
        expect(shown(h), `${z}`).toEqual([0, 0]);
        v.move(300, z * 100 + 4);
        expect(shown(h)[1], `${z}`).toBeCloseTo(0.1, 6);
        v.move(300, z * 100 - 50);
        expect(shown(h)[1], `${z}`).toBeCloseTo(-1, 6); // comes forward with the pointer
        v.click(400, z * 100 - 100);
        expect(el(h, 'w-1').start, `${z}`).toEqual({ x: 1, y: -2 });
      }
    });

    it('from the button, one click on the ground puts it there; a click on its face takes hold', () => {
      const h = createHarness();
      h.pick('wall'); h.click(0, 0); h.click(10, 0); h.done();
      select(h, 'w-1');
      startRelocate(h.state, h.dispatch, 'move', true);
      const on = view(h, { id: 'lv-1:w-1', z: 1.5 }), off = view(h, null);
      off.move(500, 300); on.move(300, 150);
      expect(shown(h)).toEqual([0, 0]);
      on.click(300, 150);
      expect(h.state.activeTool).toBe('relocate');
      off.click(300, 200);
      expect(el(h, 'w-1').start).toEqual({ x: 0, y: 1 });
      select(h, 'w-1');
      startRelocate(h.state, h.dispatch, 'move', true);
      off.move(480, 300); off.click(500, 250);
      expect(el(h, 'w-1').start).toEqual({ x: 0, y: 5 });
    });
  });

  it('put back where it was: no step, no copy on top of it', () => {
    const h = start('copy'), n = steps(h);
    h.click(3, 0); h.click(3, 0);
    expect([steps(h), h.state.document!.elements.size, h.state.activeTool]).toEqual([n, 1, 'select']);
  });
});
