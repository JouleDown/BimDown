import { describe, expect, it } from 'vitest';
import '../elements/registerAll.ts';
import type { CanonicalElement } from '../model/elements.ts';
import { clearNotice, currentNotice, saidAtCursor } from '../state/modifyUi.ts';
import { createHarness } from '../test/authorHarness.ts';
import { roofAttrRules } from './roof.tsx';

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
