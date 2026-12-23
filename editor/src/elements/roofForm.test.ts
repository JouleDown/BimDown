import { describe, expect, it } from 'vitest';
import '../elements/registerAll.ts';
import type { CanonicalElement } from '../model/elements.ts';
import { clearNotice, currentNotice, saidAtCursor } from '../state/modifyUi.ts';
import { createHarness } from '../test/authorHarness.ts';
import { roofAttrRules } from './roof.tsx';
import { standsUnder } from '../components/RoofEdgesPanel.tsx';
import { starterCatalog } from '../model/types/starter.ts';
import { drawingAttrsForType, typeForShape } from '../model/types/drawingType.ts';
import { unusedParamsOf } from '../model/types/catalog.ts';
import type { LineElement } from '../model/elements.ts';

const roof = (attrs: Record<string, string>): CanonicalElement => ({
  id: 'ro-1', tableName: 'roof', discipline: 'architecture', geometry: 'polygon',
  vertices: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 8 }, { x: 0, y: 8 }], attrs: { id: 'ro-1', ...attrs },
});
const of = (h: ReturnType<typeof createHarness>) => h.state.document!.elements.get('ro-1')!.attrs;

describe('a pitched form for a roof without a slope', () => {
  it('takes 30°, in one undo step', () => {
    const h = createHarness();
    h.dispatch({ type: 'CREATE_ELEMENT', element: roof({ roof_type: 'flat', slope: '0' }) });
    const steps = h.state.history.undoStack.length;
    h.dispatch({ type: 'UPDATE_ATTRS', id: 'ro-1', attrs: { roof_type: 'hip' } });
    expect(of(h)).toMatchObject({ roof_type: 'hip', slope: '30' });
    expect(h.state.history.undoStack.length).toBe(steps + 1);
    h.dispatch({ type: 'UNDO' });
    expect(of(h)).toMatchObject({ roof_type: 'flat', slope: '0' });
  });

  it('keeps a slope that was typed, 0 typed afterwards included', () => {
    expect(roofAttrRules({ slope: '12' }, { roof_type: 'gable' })).toEqual({});
    expect(roofAttrRules({ edge_slopes: '20;0;20;0' }, { roof_type: 'hip' })).toEqual({});
    expect(roofAttrRules({ roof_type: 'hip', slope: '30' }, { slope: '0' })).toEqual({});
    expect(roofAttrRules({ slope: '0' }, { roof_type: 'flat' })).toEqual({});
  });
});

describe('the build-up follows the form', () => {
  it('a flat roof made a hip roof gets the pitched one and its thickness, in one undo step; one that fits stays', () => {
    const h = createHarness(), types = { ...starterCatalog(), saved: true };
    h.dispatch({ type: 'SET_TYPES', types });
    h.dispatch({ type: 'CREATE_ELEMENT', element: roof(drawingAttrsForType('roof', { roof_type: 'flat', slope: '0' }, 'rot-flat-insulated', types)) });
    const flat = of(h), steps = h.state.history.undoStack.length;
    h.dispatch({ type: 'UPDATE_ATTRS', id: 'ro-1', attrs: { roof_type: 'hip' } });
    expect(of(h)).toMatchObject({ roof_type: 'hip', slope: '30', type_id: 'rot-pitched-tile' });
    expect(of(h).thickness).not.toBe(flat.thickness);
    expect(h.state.refusal).toMatchObject({ key: 'notice.roofType', values: { type: { id: 'rot-pitched-tile' } } });
    expect(h.state.history.undoStack.length).toBe(steps + 1);
    h.dispatch({ type: 'UPDATE_ATTRS', id: 'ro-1', attrs: { roof_type: 'gable' } });
    expect(of(h).type_id).toBe('rot-pitched-tile');
    expect(typeForShape('roof', { roof_type: 'hip' }, types)).toBeUndefined();
  });
});

describe('a roof with a thickness set by hand', () => {
  it('keeps it and its type, flat to pitched and back, alone or with others', () => {
    const types = { ...starterCatalog(), saved: true };
    for (const [typeId, from, to] of [['rot-flat-insulated', 'flat', 'hip'], ['rot-pitched-tile', 'hip', 'flat']]) for (const many of [false, true]) {
      const h = createHarness();
      h.dispatch({ type: 'SET_TYPES', types });
      h.dispatch({ type: 'CREATE_ELEMENT', element: roof(drawingAttrsForType('roof', { roof_type: from, slope: from === 'hip' ? '30' : '0' }, typeId, types)) });
      h.dispatch({ type: 'UPDATE_ATTRS', id: 'ro-1', attrs: { thickness: '0.42' } });
      h.dispatch(many ? { type: 'UPDATE_ATTRS_MANY', ids: ['ro-1'], attrs: { roof_type: to } } : { type: 'UPDATE_ATTRS', id: 'ro-1', attrs: { roof_type: to } });
      expect(of(h)).toMatchObject({ roof_type: to, thickness: '0.42', type_id: typeId });
      expect(h.state.refusal).toBeUndefined();
    }
  });
});

describe('the walls under a roof', () => {
  const wall = (x1: number, y1: number, x2: number, y2: number) => ({ geometry: 'line', strokeWidth: 0.2, start: { x: x1, y: y1 }, end: { x: x2, y: y2 } }) as LineElement;
  const outline = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 8 }, { x: 0, y: 8 }];
  it('are all four of a roof drawn on their centre lines, not one beside it', () => {
    expect([wall(0, 0, 10, 0), wall(10, 0, 10, 8), wall(10, 8, 0, 8), wall(0, 8, 0, 0), wall(3, 1, 3, 7)].map(w => standsUnder(w, outline))).toEqual([true, true, true, true, true]);
    expect(standsUnder(wall(0, 8.5, 10, 8.5), outline)).toBe(false);
  });
});

describe('the sizes a section has', () => {
  it('a rectangle has no flange, a round one no depth, a wall all it has', () => {
    expect(unusedParamsOf('structure_column', { shape: 'rect' }).sort()).toEqual(['flange', 'root_radius', 'thickness', 'web']);
    expect(unusedParamsOf('column', {})).toContain('flange');
    expect(unusedParamsOf('beam', { shape: 'i_shape' })).toEqual(['thickness']);
    expect(unusedParamsOf('column', { shape: 'round' })).toContain('size_y');
    expect(unusedParamsOf('wall', {})).toEqual([]);
  });
});

describe('the room tool outside the walls', () => {
  it('says why at the cursor only; with a finger in the notice', () => {
    const h = createHarness();
    clearNotice();
    h.pick('space'); h.move(9, 2); h.click(9, 2);
    expect(h.state.drawingState?.note).toMatchObject({ key: 'notice.roomNoWalls', warn: true });
    expect(currentNotice()).toBeNull();
    expect(saidAtCursor({ warn: true }, { pointerType: 'touch' })).toBe(false);
  });
});
