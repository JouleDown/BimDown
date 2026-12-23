import { describe, expect, it } from 'vitest';
import '../elements/registerAll.ts';
import { editorReducer, initialState } from '../state/editorReducer.ts';
import type { EditorAction } from '../state/editorTypes.ts';
import { createDocument } from '../model/document.ts';
import type { PointElement } from '../model/elements.ts';
import type { ToolContext } from './types.ts';
import { selectTool } from './selectTool.ts';

/** a·x + e, d·y + f: the plan drawn at 10 px a unit, y up. */
interface M { a: number; d: number; e: number; f: number }
const PLAN: M = { a: 10, d: -10, e: 100, f: 500 };

/** A device drawn at 0,0 in a node with its own translate(x, y), as air terminals and downlights are. */
function node(el: PointElement) {
  const m = { ...PLAN, e: PLAN.e + PLAN.a * el.position.x, f: PLAN.f + PLAN.d * el.position.y };
  return {
    getAttribute: () => el.id, closest: () => null, parentElement: null, getScreenCTM: () => m,
    getBBox: () => ({ x: -el.width / 2, y: -el.height / 2, width: el.width, height: el.height }),
  };
}

function plan(els: PointElement[]) {
  let state = { ...initialState };
  const dispatch = (a: EditorAction) => { state = editorReducer(state, a); };
  dispatch({ type: 'SET_PROJECT', model: 't', grids: [], project: { levels: [{ id: 'lv-1', number: '1', name: 'L', elevation: 0 }], floors: new Map(), globalLayers: [], mepSystems: [], metadata: { units: 'm' } } as never });
  dispatch({ type: 'INIT_DOCUMENT', document: createDocument('lv-1', els) });
  const svg = {
    querySelectorAll: () => els.map(node),
    createSVGPoint: () => ({ x: 0, y: 0, matrixTransform(m: M) { return { x: m.a * this.x + m.e, y: m.d * this.y + m.f }; } }),
  };
  const ctx = {
    dispatch, getState: () => ({ ...state, activeDiscipline: null, transform: { x: 0, y: 0, scale: 1 } }), svgRef: { current: svg }, findElementId: () => null, setSnap: () => {},
    containerRef: { current: { getBoundingClientRect: () => ({ left: 20, top: 30, width: 800, height: 600 }) } },
    screenToSvg: (x: number, y: number) => ({ x: (x - PLAN.e) / PLAN.a, y: (y - PLAN.f) / PLAN.d }),
  } as unknown as ToolContext;
  /** A box between two points of the plan. */
  return (from: [number, number], to: [number, number]) => {
    const at = ([x, y]: [number, number]) => ({ clientX: PLAN.a * x + PLAN.e, clientY: PLAN.d * y + PLAN.f, button: 0, pointerId: 1, target: {} }) as unknown as React.PointerEvent;
    dispatch({ type: 'CLEAR_SELECTION' });
    selectTool.onPointerDown!(ctx, at(from)); selectTool.onPointerMove!(ctx, at(to)); selectTool.onPointerUp!(ctx, at(to));
    return [...state.selectedIds].map(i => i.split(':')[1]).sort();
  };
}

const device = (id: string, x: number, y: number, more: Partial<PointElement> = {}) => ({
  id, tableName: 'terminal', discipline: 'mep', geometry: 'point', position: { x, y }, width: 0.6, height: 0.6, attrs: {}, ...more,
}) as unknown as PointElement;

describe('a box dragged left to right', () => {
  it('takes every device inside it, however far from 0,0', () => {
    const box = plan([device('at-1', 10, 10), device('at-2', 16, 12), device('at-3', 22, 10), device('at-4', 40, 10)]);
    expect(box([8, 14], [25, 8])).toEqual(['at-1', 'at-2', 'at-3']);
    expect(box([10, 14], [25, 8])).toEqual(['at-2', 'at-3']); // cuts through the first
    expect(box([25, 14], [10, 8])).toEqual(['at-1', 'at-2', 'at-3']);
  });

  it('goes by the outline of a turned one', () => {
    const box = plan([device('at-1', 10, 10, { width: 4, height: 0.4, attrs: { rotation: '90' } })]);
    expect(box([9, 13], [11, 7])).toEqual(['at-1']);
    expect(box([7, 11], [13, 9])).toEqual([]);
  });
});
