import { describe, expect, it } from 'vitest';
import { createHarness } from '../test/authorHarness.ts';
import { reach } from '../test/mepMoves.ts';
import { vanished } from '../geometry/wallJoins.ts';
import type { CanonicalElement, LineElement, Point } from '../model/elements.ts';

type P = [number, number];
const pt = ([x, y]: P): Point => ({ x, y });
const line = (table: string, id: string, a: P, b: P, attrs: Record<string, string> = {}): CanonicalElement => ({
  id, tableName: table, discipline: 'architecture', geometry: 'line', start: pt(a), end: pt(b), strokeWidth: 0.2, attrs: { id, ...attrs },
}) as LineElement;
const spatial = (table: string, id: string, a: P, b: P, attrs: Record<string, string> = {}) =>
  ({ ...line(table, id, a, b, { start_z: '2.6', end_z: '2.6', ...attrs }), geometry: 'spatial_line' }) as CanonicalElement;
const point = (table: string, id: string, p: P): CanonicalElement => ({
  id, tableName: table, discipline: 'architecture', geometry: 'point', position: pt(p), width: 0.4, height: 0.4, attrs: { id, shape: 'rect', size_x: '0.4', size_y: '0.4' },
}) as CanonicalElement;

function model(...els: CanonicalElement[]) {
  const h = createHarness();
  h.dispatch({ type: 'APPLY_PATCH', description: 'model', patches: new Map(els.map(e => [e.id, e])) });
  const ends = (id: string) => { const w = h.state.document!.elements.get(id) as LineElement; return [w.start.x, w.start.y, w.end.x, w.end.y].map(v => Math.round(v * 1e6) / 1e6 + 0); };
  const move = (ids: string[], dx: number, dy: number) => h.dispatch({ type: 'MOVE_ELEMENTS', ids, dx, dy });
  return { h, ends, move };
}

describe('walls that lie on each other', () => {
  it('a wall put on another and moved on takes nothing along; undo goes back step by step', () => {
    for (const [a, b] of [[[20, 0], [20, 8]], [[20, 8], [20, 0]]] as [P, P][]) {
      const { h, ends, move } = model(line('wall', 'w-1', [10, 0], [10, 8]), line('wall', 'w-2', a, b));
      move(['w-1'], 10, 0); move(['w-1'], 3, 0);
      expect([ends('w-1'), ends('w-2')]).toEqual([[23, 0, 23, 8], [...a, ...b]]);
      h.dispatch({ type: 'UNDO' }); expect(ends('w-1')).toEqual([20, 0, 20, 8]);
      h.dispatch({ type: 'UNDO' }); expect(ends('w-1')).toEqual([10, 0, 10, 8]);
    }
  });

  it('nor does one that lies on part of the other, longer, shorter or shifted, in any table', () => {
    for (const [a, b] of [[2, 6], [-2, 12], [4, 12], [0, 4]]) for (const table of ['wall', 'curtain_wall', 'room_separator']) {
      const { ends, move } = model(line(table, 'w-1', [0, 0], [0, 8]), line(table, 'w-2', [0, a], [0, b]));
      move(['w-1'], 3, 1);
      expect([ends('w-1'), ends('w-2')], `${table} ${a} ${b}`).toEqual([[3, 1, 3, 9], [0, a, 0, b]]);
    }
  });

  it('the same for beams, ducts and grid lines', () => {
    for (const el of [(id: string) => spatial('beam', id, [0, 0], [0, 8]), (id: string) => spatial('duct', id, [0, 0], [0, 8]), (id: string) => line('grid', id, [0, 0], [0, 8])]) {
      const { ends, move } = model(el('a-1'), el('a-2'));
      move(['a-1'], 3, 1);
      expect([ends('a-1'), ends('a-2')]).toEqual([[3, 1, 3, 9], [0, 0, 0, 8]]);
    }
  });

  it('walls that meet end to end or at a corner still go along', () => {
    const { ends, move } = model(line('wall', 'w-1', [0, 0], [0, 8]), line('wall', 'w-2', [0, 8], [6, 8]), line('wall', 'w-3', [0, 8], [0, 12]));
    move(['w-2'], 0, 1);
    expect([ends('w-1'), ends('w-2'), ends('w-3')]).toEqual([[0, 0, 0, 9], [0, 9, 6, 9], [0, 9, 0, 12]]);
  });
});

describe('what a move would shrink to a point', () => {
  it('is said, and nothing moves: a wall between two others, a beam between columns, a pipe between fittings', () => {
    const cases: [CanonicalElement[], string][] = [
      [[line('wall', 'm', [0, 0], [0, 8]), line('wall', 'w-2', [0, 0], [10, 0]), line('wall', 'w-3', [10, 0], [10, 8])], 'w-2'],
      [[point('structure_column', 'm', [0, 0]), point('structure_column', 'c-2', [10, 0]), spatial('beam', 'b-1', [0, 0], [10, 0])], 'b-1'],
      [[point('equipment', 'm', [0, 0]), point('equipment', 'n-2', [10, 0]), spatial('pipe', 'p-1', [0, 0], [10, 0], { from: 'm', to: 'n-2' })], 'p-1'],
    ];
    for (const [els, lost] of cases) {
      const { h, move } = model(...els), before = h.state.document!.elements;
      move(['m'], 10, 0);
      expect(h.state.document!.elements).toBe(before);
      expect(h.state.refusal).toMatchObject({ key: 'notice.wouldVanish', values: { id: lost } });
      move(['m'], 4, 0);
      expect(h.state.document!.elements).not.toBe(before);
    }
  });
});

describe('a device dragged over the place where its run has no length', () => {
  const between = () => { const { h, move, ends } = model(point('equipment', 'm', [0, 0]), point('equipment', 'n-2', [10, 0]), spatial('pipe', 'p-1', [0, 0], [10, 0], { from: 'm', to: 'n-2' })); return { h, move, ends }; };
  const drag = (h: ReturnType<typeof model>['h'], ...to: number[]) => { for (const dx of to) h.dispatch({ type: 'MOVE_ELEMENTS', ids: ['m'], dx, dy: 0, preview: 'total', wallJoins: [] }); };
  const commit = { type: 'COMMIT_PREVIEW', description: 'Move' } as const;

  it('goes on behind it, in one step', () => {
    const { h, ends } = between(), was = h.state.document!.elements, steps = h.state.history.undoStack.length;
    drag(h, 5, 9.9, 10, 10.1, 14);
    h.dispatch(commit);
    expect(ends('p-1')).toEqual([14, 0, 10, 0]);
    expect(h.state.history.undoStack).toHaveLength(steps + 1);
    h.dispatch({ type: 'UNDO' });
    expect([...h.state.document!.elements].sort()).toEqual([...was].sort());
  });

  it('let go right there it is where it was, and that is said', () => {
    const { h, ends } = between(), steps = h.state.history.undoStack.length;
    drag(h, 5, 10);
    expect(h.state.refusal).toMatchObject({ key: 'notice.wouldVanish', values: { id: 'p-1' } });
    h.dispatch(commit);
    expect([ends('p-1'), h.state.history.undoStack.length]).toEqual([[0, 0, 10, 0], steps]);
  });
});

/** Repeatable random numbers. */
function random(seed: number) {
  let s = seed;
  const next = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32; };
  return { int: (n: number) => Math.floor(next() * n), pick: <T,>(a: readonly T[]) => a[Math.floor(next() * a.length)] };
}

const WALLS = new Set(['wall', 'curtain_wall', 'room_separator']);
const isLine = (e: CanonicalElement): e is LineElement => e.geometry === 'line' || e.geometry === 'spatial_line';
const len = (e: LineElement) => Math.hypot(e.end.x - e.start.x, e.end.y - e.start.y);
const toSegment = (p: Point, w: LineElement) => {
  const l = len(w), u = { x: (w.end.x - w.start.x) / l, y: (w.end.y - w.start.y) / l };
  const t = Math.max(0, Math.min(l, (p.x - w.start.x) * u.x + (p.y - w.start.y) * u.y));
  return Math.hypot(p.x - w.start.x - u.x * t, p.y - w.start.y - u.y * t);
};
const parallelOver = (a: LineElement, b: LineElement) => {
  const cross = ((a.end.x - a.start.x) * (b.end.y - b.start.y) - (a.end.y - a.start.y) * (b.end.x - b.start.x)) / len(a) / len(b);
  if (Math.abs(cross) > 1e-3) return false;
  // A point of one away from its ends is on the other
  const between = (w: LineElement) => Array.from({ length: 99 }, (_, i) => (i + 1) / 100).filter(t => Math.min(t, 1 - t) * len(w) > 0.12)
    .map(t => ({ x: w.start.x + (w.end.x - w.start.x) * t, y: w.start.y + (w.end.y - w.start.y) * t }));
  return between(a).some(p => toSegment(p, b) < 0.01);
};
/** Whether an end of one is on the other, or what it is connected to by name moves. */
function connected(a: CanonicalElement, b: CanonicalElement): boolean {
  if (isLine(a) && isLine(b)) {
    if (!WALLS.has(a.tableName) || !WALLS.has(b.tableName) || parallelOver(a, b)) return false;
    return [a.start, a.end].some(p => toSegment(p, b) < 0.12) || [b.start, b.end].some(p => toSegment(p, a) < 0.12);
  }
  const [l, p] = isLine(a) ? [a, b] : [b as LineElement, a];
  if (!isLine(l) || p.geometry !== 'point') return false;
  if (p.tableName === 'structure_column') return l.tableName === 'beam' && [l.start, l.end].some(e => Math.max(Math.abs(e.x - p.position.x), Math.abs(e.y - p.position.y)) < 0.22);
  return l.attrs.from === p.id || l.attrs.to === p.id;
}

describe('random moves', () => {
  it('leave nothing without length and change no length of what is not connected; undo gives everything back', () => {
    for (let seed = 1; seed <= 250; seed++) {
      const r = random(seed), at = (): P => [r.int(6) * 2, r.int(6) * 2], els: CanonicalElement[] = [];
      const two = (): [P, P] => { const a = at(); let b = at(); while (b[0] === a[0] && b[1] === a[1]) b = r.int(3) ? (r.int(2) ? [a[0], r.int(6) * 2] : [r.int(6) * 2, a[1]]) : at(); return [a, b]; };
      for (let i = 0; i < 9; i++) els.push(line(r.pick([...WALLS]), `w-${i}`, ...two()));
      for (let i = 0; i < 4; i++) els.push(line('grid', `g-${i}`, ...two()));
      for (let i = 0; i < 4; i++) { const p = at(), q = at(); els.push(point('structure_column', `c-${i}`, p)); if (p[0] !== q[0] || p[1] !== q[1]) els.push(spatial('beam', `b-${i}`, p, q)); }
      const nodes = Array.from({ length: 4 }, (_, i): P => [i * 2, r.int(6) * 2]);
      nodes.forEach((p, i) => { els.push(point(i % 2 ? 'mep_node' : 'equipment', `n-${i}`, p)); if (i) els.push(spatial(r.pick(['duct', 'pipe']), `d-${i}`, nodes[i - 1], p, { from: `n-${i - 1}`, to: `n-${i}` })); });
      const { h } = model(...els), start = h.state.document!.elements;
      let steps = 0;
      for (let k = 0; k < 8; k++) {
        const was = h.state.document!.elements, ids = new Set(Array.from({ length: 1 + r.int(3) }, () => r.pick([...was.keys()])));
        const undo = h.state.history.undoStack.length, dx = r.int(11) - 5, dy = r.int(3) ? 0 : r.int(11) - 5;
        h.dispatch({ type: 'MOVE_ELEMENTS', ids: [...ids], dx, dy });
        const follows = reach(was, [...ids]); // through fittings (mep/followDevice.ts)
        steps += h.state.history.undoStack.length - undo;
        for (const [id, now] of h.state.document!.elements) {
          const old = was.get(id);
          if (!isLine(now)) continue;
          expect(len(now), `seed ${seed} step ${k}: ${id} has a length`).toBeGreaterThan(0.009);
          if (!old || !isLine(old)) continue; // (a jog's own piece)
          if (id.startsWith('d-') && follows.has(id)) continue;
          if ([...was.values()].some(o => o.id !== id && ids.has(o.id) !== ids.has(id) && connected(old, o))) continue;
          expect(len(now), `seed ${seed} step ${k}: ${id} by ${dx},${dy}`).toBeCloseTo(len(old), 6);
        }
      }
      for (let i = 0; i < steps; i++) h.dispatch({ type: 'UNDO' });
      expect([...h.state.document!.elements.values()].sort((a, b) => a.id < b.id ? -1 : 1)).toEqual([...start.values()].sort((a, b) => a.id < b.id ? -1 : 1));
    }
  }, 60000);
});

it('an imported riser, with its heights in the geometry only, has a length', () => {
  const riser = (x: number) => ({ ...line('pipe', 'pi-1', [0, 0], [x, 0]), geometry: 'spatial_line', startZ: 0, endZ: 3 }) as CanonicalElement;
  expect(vanished(riser(0.5), riser(0))).toBe(false);
  expect(vanished(riser(0.5), { ...riser(0), endZ: 0 } as CanonicalElement)).toBe(true);
});
