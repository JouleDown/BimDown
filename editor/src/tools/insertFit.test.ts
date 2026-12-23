import { describe, it, expect } from 'vitest';
import { createHarness } from '../test/authorHarness.ts';
import { fitInsert } from './insertFit.ts';
import type { LineElement } from '../model/elements.ts';

const inserts = (h: ReturnType<typeof createHarness>, table: string) =>
  [...h.state.document!.elements.values()].filter(e => e.tableName === table) as LineElement[];

describe('door / window placement without overlaps (B4)', () => {
  it('slides a partly overlapping insert to the free spot, refuses one on top of another', () => {
    const spans = [{ id: 'd-1', lo: 1.55, hi: 2.45, sill: 0, top: 2.1 }];
    expect(fitInsert(spans, 5, 0.9, 10, 0, 2.1, 0.005)).toEqual({ ok: true, position: 5, moved: false });
    expect(fitInsert(spans, 2.7, 0.9, 10, 0, 2.1, 0.005)).toEqual({ ok: true, position: expect.closeTo(2.9, 9), moved: true });
    expect(fitInsert(spans, 2, 0.9, 10, 0, 2.1, 0.005)).toEqual({ ok: false, blockedBy: 'd-1' });
    // A window above the door (sill 2.2) doesn't clash
    expect(fitInsert(spans, 2, 0.9, 10, 2.2, 0.6, 0.005)).toMatchObject({ ok: true, position: 2 });
    // Clamped to the wall
    expect(fitInsert([], 0.1, 0.9, 10, 0, 2.1, 0.005)).toMatchObject({ ok: true, position: 0.45 });
  });

  it('the door tool picks only the wall under the cursor and never stacks two doors', () => {
    const h = createHarness();
    h.pick('wall'); h.click(0, 0); h.click(10, 0); h.done();
    h.pick('door', { width: '0.9' });
    h.click(2, 0);
    expect(inserts(h, 'door')).toHaveLength(1);
    // 0.55 m off the wall centre (0.45 m past its face): out in the room, nothing placed
    h.click(2, 0.55);
    expect(inserts(h, 'door')).toHaveLength(1);
    // On the existing door: refused
    h.click(2.1, 0.05);
    expect(inserts(h, 'door')).toHaveLength(1);
    // Overlapping its edge: placed next to it
    h.click(2.7, 0);
    const doors = inserts(h, 'door');
    expect(doors).toHaveLength(2);
    expect(parseFloat(doors[1].attrs.position)).toBeCloseTo(2.9, 6);
    expect(doors[1].start.x).toBeCloseTo(2.45, 6);
    h.done();
  });

  it('an embedded curtain wall takes its stretch of the host wall', () => {
    const h = createHarness();
    h.pick('wall'); h.click(0, 0); h.click(10, 0); h.done();
    h.pick('curtain_wall'); h.click(5, 0); h.click(8, 0); h.done();
    h.pick('door', { width: '0.9' });
    h.click(6, 0);
    expect(inserts(h, 'door')).toHaveLength(0);
    h.click(4.8, 0);
    const d = inserts(h, 'door');
    expect(d).toHaveLength(1);
    expect(parseFloat(d[0].attrs.position)).toBeCloseTo(4.55, 6);
    h.done();
  });

  it('keeps a stub of wall beside a wall that meets its own (171)', () => {
    const h = createHarness();
    h.pick('wall', { thickness: '0.2' }); h.click(0, 0); h.click(6, 0); h.done();
    h.pick('wall', { thickness: '0.4' }); h.click(0, 0); h.click(0, 5); h.done();
    h.pick('wall', { thickness: '0.2' }); h.click(4, 0); h.click(4, 5); h.done();
    const wall = [...h.state.document!.elements.values()].find(e => e.geometry === 'line' && Math.abs(e.start.y - e.end.y) < 1e-6) as LineElement;
    h.pick('door', { width: '0.9' });
    h.click(0.1, 0);
    const lo = (d: LineElement) => Math.min(d.start.x, d.end.x), hi = (d: LineElement) => Math.max(d.start.x, d.end.x);
    const first = inserts(h, 'door')[0];
    expect(first.hostId).toBe(wall.id);
    expect(lo(first)).toBeCloseTo(0.3, 3); // half of 0.4 and 0.1 of wall
    // On the T junction it goes to the side the pointer is on
    h.click(3.8, 0);
    expect(hi(inserts(h, 'door')[1])).toBeCloseTo(3.8, 3);
    // Moved toward the corner it keeps the stub too
    h.dispatch({ type: 'MOVE_ELEMENTS', ids: [first.id], dx: -3, dy: 0 });
    expect(lo(inserts(h, 'door').find(d => d.id === first.id)!)).toBeCloseTo(0.3, 3);
  });

  it('a wall shorter than the door and its stubs still takes it', () => {
    const h = createHarness();
    h.pick('wall', { thickness: '0.2' }); h.click(0, 0); h.click(1.2, 0); h.click(1.2, 3); h.done();
    h.pick('wall', { thickness: '0.2' }); h.click(0, 0); h.click(0, 3); h.done();
    h.pick('door', { width: '0.9' });
    h.click(0.6, 0);
    expect(inserts(h, 'door')).toHaveLength(1);
  });

  it('one that already stands closer to a crossing wall, or in it, moves by what is asked', () => {
    const h = createHarness();
    h.pick('wall', { thickness: '0.2' }); h.click(0, 0); h.click(8, 0); h.done();
    h.pick('wall', { thickness: '0.2' }); h.click(4, 0); h.click(4, 5); h.done();
    h.pick('door', { width: '0.9' }); h.click(6, 0);
    const door = inserts(h, 'door')[0];
    const lo = () => { const d = inserts(h, 'door')[0]; return Math.min(d.start.x, d.end.x); };
    // 50 mm beside the wall, 30 mm in it, right across it
    for (const x of [4.15, 4.07, 3.5]) for (const dx of [0.01, -0.01]) {
      const there = { ...door, start: { x, y: 0 }, end: { x: x + 0.9, y: 0 }, attrs: { ...door.attrs, position: String(x + 0.45) }, locationParam: x + 0.45 };
      h.dispatch({ type: 'APPLY_PATCH', description: 'there', patches: new Map([[door.id, there]]) });
      h.dispatch({ type: 'MOVE_ELEMENTS', ids: [door.id], dx, dy: 0 });
      expect(lo(), `${x} ${dx}`).toBeCloseTo(x + dx, 6);
    }
  });
});
