import { describe, expect, it } from 'vitest';
import type { DrawingState, EditorAction } from '../state/editorTypes.ts';
import type { TypedInput } from '../state/editorTypes.ts';
import { setDisplayUnit } from '../utils/displayUnit.ts';
import { parseTypedLength, typedKey } from './typedInput.ts';
import { canFinish, cleanTyped, hasStarted, stepBack, typedEntry } from './drawingControl.ts';

type State = Parameters<typeof stepBack>[0];

function state(patch: Partial<State>, ds: Partial<DrawingState> | null = null): State {
  return {
    activeTool: 'draw_line',
    drawingTarget: { tableName: 'wall', discipline: 'architecture' },
    drawingAttrs: {},
    drawingState: ds && { points: [], cursor: null, ...ds },
    history: { undoStack: [], redoStack: [] },
    ...patch,
  } as State;
}

const wall = (id: string, x: number) => new Map([[id, { id, tableName: 'wall', geometry: 'line', start: { x: x - 4, y: 0 }, end: { x, y: 0 } }]]);
const P = (x: number) => ({ x, y: 0 });

/** What stepping back dispatches. */
function back(s: State) {
  const actions: EditorAction[] = [];
  const done = stepBack(s, a => actions.push(a));
  const set = actions.find(a => a.type === 'SET_DRAWING_STATE') as { state: DrawingState } | undefined;
  return { done, undo: actions.some(a => a.type === 'UNDO'), points: set?.state.points, chain: set?.state.chain?.ids };
}

describe('stepBack', () => {
  it('has nothing to do before the first point', () => {
    expect(back(state({}, {})).done).toBe(false);
  });

  it('drops the start point', () => {
    expect(back(state({}, { points: [P(0)] }))).toEqual({ done: true, undo: false, points: [], chain: undefined });
  });

  it('takes back the last wall of a chain and goes on from the point before', () => {
    const undoStack = [{ before: new Map([['w-2', null]]), after: wall('w-2', 8) }];
    const s = state({ history: { undoStack, redoStack: [] } as unknown as State['history'] },
      { points: [P(8)], chain: { path: [P(0), P(4), P(8)], ids: ['w-1', 'w-2'], through: [P(4), P(8)] } });
    expect(back(s)).toEqual({ done: true, undo: true, points: [P(4)], chain: ['w-1'] });
  });

  it('removes the last corner of a sketched outline without touching the model', () => {
    const s = state({ activeTool: 'draw_polygon', drawingTarget: { tableName: 'slab', discipline: 'architecture' } }, { points: [P(0), P(4), P(8)] });
    expect(back(s)).toMatchObject({ undo: false, points: [P(0), P(4)] });
  });

  it('does not take the preview of a door for a point', () => {
    const s = state({ activeTool: 'draw_hosted', drawingTarget: { tableName: 'door', discipline: 'architecture' } }, { points: [P(0)] });
    expect(back(s).done).toBe(false);
    expect(hasStarted(s)).toBe(false);
  });
});

describe('what the buttons offer', () => {
  it('a chain can be finished once it has a wall, an outline once it has three corners', () => {
    expect(canFinish(state({}, { points: [P(0)] }))).toBe(false);
    expect(canFinish(state({}, { points: [P(4)], chain: { path: [P(0), P(4)], ids: ['w-1'], through: [P(4)] } }))).toBe(true);
    const slab = { activeTool: 'draw_polygon', drawingTarget: { tableName: 'slab', discipline: 'architecture' } } as Partial<State>;
    expect(canFinish(state(slab, { points: [P(0), P(4)] }))).toBe(false);
    expect(canFinish(state(slab, { points: [P(0), P(4), P(8)] }))).toBe(true);
  });

  it('a length can be typed after the first point; a rectangle takes two values', () => {
    expect(typedEntry(state({}, {}))).toBeNull();
    expect(typedEntry(state({}, { points: [P(0)] }))?.kind).toBe('length');
    expect(typedEntry(state({ drawingAttrs: { __wall_mode: 'rect' } }, { points: [P(0)] }))?.kind).toBe('rect');
  });

  it('keeps what the tools can read of a typed value', () => {
    expect(cleanTyped('3,5 m', 'length')).toBe('3,5m');
    expect(cleanTyped('-4', 'length')).toBe('4');
    expect(cleanTyped('-45', 'angle')).toBe('-45');
    expect(cleanTyped('5’-6”', 'length')).toBe(`5'-6"`);
  });

  it('reads units and thousands from the touch bar as from the keyboard', () => {
    // As the bar hands it over: key by key into the tool's own typed value
    const typed = (text: string) => [...cleanTyped(text, 'length')].reduce<TypedInput | undefined>((t, key) => typedKey({ key } as KeyboardEvent, t).typed, undefined)!.length;
    const metres = (text: string) => parseTypedLength(typed(text), 'm');
    setDisplayUnit('m');
    expect(['200mm', '200 毫米', '20cm', '0.2 m', '1,2', '12,000', '3500'].map(metres)).toEqual([0.2, 0.2, 0.2, 0.2, 1.2, 12, 3.5]);
    setDisplayUnit('mm');
    expect(['12,000', '3.6', '4.0', '3600'].map(metres)).toEqual([12, 3.6, 4, 3.6]);
    setDisplayUnit(null);
    // A rectangle's second value is a length too; an angle has no unit
    expect(cleanTyped('200mm', 'angle', 'rect')).toBe('200mm');
    expect([cleanTyped('45°', 'angle'), cleanTyped('-12,5', 'length', 'angle')]).toEqual(['45', '-12,5']);
  });
});
