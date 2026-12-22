import { describe, it, expect } from 'vitest';
import { createHarness } from '../test/authorHarness.ts';

const LEVELS = [
  { id: 'lv-1', number: '1', name: 'Level 1', elevation: 0 },
  { id: 'lv-2', number: '2', name: 'Level 2', elevation: 3 },
];
const WALL = 'architecture/wall';

function twoLevels() {
  const h = createHarness(LEVELS);
  h.pick('wall'); h.click(0, 0); h.click(5, 0); h.done();
  h.dispatch({ type: 'SYNC_DOCUMENT' });
  return h;
}

describe('hidden layers', () => {
  it('stay hidden through level, view and 3D floor changes', () => {
    const h = twoLevels();
    expect(h.state.visibleLayers.has(WALL)).toBe(true);
    h.dispatch({ type: 'TOGGLE_LAYER', key: WALL });
    for (const a of [
      { type: 'SET_LEVEL', levelId: 'lv-2' }, { type: 'SET_LEVEL', levelId: 'lv-1' },
      { type: 'SET_VIEW_MODE', mode: '3d' }, { type: 'SET_FLOOR_3D_MODE', mode: 'all' }, { type: 'SET_VIEW_MODE', mode: '2d' },
    ] as const) {
      h.dispatch(a);
      expect(h.state.visibleLayers.has(WALL), JSON.stringify(a)).toBe(false);
    }
    h.dispatch({ type: 'TOGGLE_LAYER', key: WALL });
    expect(h.state.visibleLayers.has(WALL)).toBe(true);
    expect(h.state.hiddenLayers.size).toBe(0);
  });

  it('show again when something is drawn on them', () => {
    const h = twoLevels();
    h.dispatch({ type: 'SET_VISIBLE_LAYERS', keys: new Set() });
    expect(h.state.hiddenLayers.has(WALL)).toBe(true);
    h.pick('wall'); h.click(0, 3); h.click(5, 3); h.done();
    expect(h.state.visibleLayers.has(WALL)).toBe(true);
    expect(h.state.hiddenLayers.has(WALL)).toBe(false);
  });
});

describe('starting to draw', () => {
  it('leaves the selection behind; tools that work on it keep it', () => {
    const h = twoLevels();
    h.dispatch({ type: 'SELECT', ids: ['lv-1:w-1'] });
    h.dispatch({ type: 'SET_TOOL', tool: 'rotate' });
    expect(h.state.selectedIds.size).toBe(1);
    h.dispatch({ type: 'SET_TOOL', tool: 'draw_line' });
    expect(h.state.selectedIds.size).toBe(0);
  });
});
