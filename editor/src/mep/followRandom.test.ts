/** Random moves of devices on small networks: nothing comes loose, no data is lost, nothing out of reach changes, and a device that is back has its runs back. (On the example buildings: web/src/templates/device-moves.test.ts.) */
import { describe, expect, it } from 'vitest';
import { createHarness } from '../test/authorHarness.ts';
import { badMove, sameLayout } from '../test/mepMoves.ts';
import { STARTER_KEY_ATTR } from '../elements/equipment.tsx';
import type { CanonicalElement, SpatialLineElement } from '../model/elements.ts';

type H = ReturnType<typeof createHarness>;
type P = [number, number];
const duct = (h: H, system: string, z: string, ...points: P[]) => { h.pick('duct', { system_type: system, size_x: '0.4', size_y: '0.25', shape: 'rect', start_z: z }); for (const [x, y] of points) h.click(x, y); h.done(); };
const fcu = (h: H, ...at: P[]) => { h.pick('equipment', { [STARTER_KEY_ATTR]: 'fcu_chw_2pipe' }); for (const [x, y] of at) h.click(x, y); h.done(); };
const grille = (h: H, x: number, y: number) => { h.pick('terminal', { [STARTER_KEY_ATTR]: 'grille_return' }); h.click(x, y); h.done(); };

const NETWORKS: Record<string, (h: H) => void> = {
  'one duct between two devices': h => { fcu(h, [0, 0], [-9, 0]); duct(h, 'SA', '2.95', [-0.5, 0], [-8.5, 0]); },
  'a branch with a bend': h => { duct(h, 'SA', '2.95', [-10, 6], [4, 6]); fcu(h, [0, 0]); duct(h, 'SA', '2.95', [-0.5, 0], [-4, 0], [-4, 6]); },
  'a reducer near the device': h => { duct(h, 'SA', '2.95', [-10, 6], [4, 6]); fcu(h, [0, 0]); duct(h, 'SA', '2.95', [-0.5, 0], [-1.3, 0], [-4, 0], [-4, 6]); h.dispatch({ type: 'UPDATE_ATTRS', id: ducts(h).find(d => d.attrs.from?.includes(':'))!.id, attrs: { size_x: '0.8' } }); },
  'a grille under a main': h => { duct(h, 'RA', '3.2', [-6, 0], [6, 0]); grille(h, 0, 0); duct(h, 'RA', '3.2', [0, 0], [0, 0]); },
  'a grille near the bend of a main': h => { duct(h, 'RA', '3.2', [-6, 0], [6, 0], [6, 5]); grille(h, 4, 0); duct(h, 'RA', '3.2', [4, 0], [4, 0]); },
  'a grille on a branch': h => { duct(h, 'RA', '3.2', [-6, 6], [6, 6]); grille(h, 0, 0); duct(h, 'RA', '3.2', [0, 0], [0, 6]); },
  'three devices on one main': h => { duct(h, 'SA', '2.95', [0, 12], [0, 0]); fcu(h, [5, 3], [5, 5], [5, 8]); for (const y of [3, 5, 8]) duct(h, 'SA', '2.95', [4.5, y], [0, y]); },
};

function random(seed: number) {
  let s = seed * 7919 + 17;
  const next = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
  next(); next();
  return next;
}
const els = (h: H) => [...h.state.document!.elements.values()];
const ducts = (h: H) => els(h).filter(e => e.tableName === 'duct') as SpatialLineElement[];
const devices = (h: H) => els(h).filter(e => e.tableName === 'equipment' || e.tableName === 'terminal').map(e => e.id);
const snapshot = (h: H) => new Map(els(h).map(e => [e.id, JSON.stringify(e)]).sort() as [string, string][]);
const now = (h: H) => h.state.document!.elements;
/** One move, and what is wrong with it. */
const move = (h: H, ids: string[], [dx, dy]: P) => { const was = now(h); h.dispatch({ type: 'MOVE_ELEMENTS', ids, dx, dy }); return badMove(was, now(h), ids); };
/** Some runs have a mark, insulation or material of their own. */
const DATA: Record<string, string>[] = [{ number: 'D-7' }, { insulation_thickness: '0.05' }, { material: 'copper' }];
const dress = (h: H, r: () => number) => { for (const d of ducts(h)) if (r() < 0.3) h.dispatch({ type: 'UPDATE_ATTRS', id: d.id, attrs: DATA[Math.floor(r() * 3)] }); };
/** Where the ducts run, whatever they are called. */
const layout = (h: H) => ducts(h).map(d => [[d.start.x, d.start.y, d.startZ], [d.end.x, d.end.y, d.endZ]].map(p => p.map(v => (Math.round(v * 1e3) / 1e3 || 0).toFixed(3)).join()).sort().join(' to ')).sort();
/** (No round numbers: a port right on the line of a main has no sound run to it.) */
const step = (r: () => number, by: number): P => { const v = (): number => Math.round((r() - 0.5) * by * 10) / 10 + 0.013; const k = Math.floor(r() * 3); return [k === 1 ? 0 : v(), k === 0 ? 0 : v()]; };

describe.each(Object.entries(NETWORKS))('random moves: %s', (_, build) => {
  it('away and back the same way, in one move or in several, past other devices too: everything is as it was', () => {
    for (let seed = 0; seed < 80; seed++) {
      const r = random(seed), h = createHarness();
      build(h);
      if (seed % 4 > 1) dress(h, r);
      const was = now(h), all = devices(h), ids = seed % 3 ? [all[0]] : all.filter((_, i) => i === 0 || r() < 0.5), to = step(r, 24);
      const cuts = [0, ...(seed % 2 ? [r(), r(), r()].map(v => Math.round(v * 100) / 100).sort() : []), 1], parts = cuts.slice(1).map((v, i) => v - cuts[i]);
      for (const f of [...parts, ...[...parts].reverse().map(v => -v)]) expect(move(h, ids, [to[0] * f, to[1] * f]), `seed ${seed}, ${f} of ${to}`).toEqual([]);
      expect(sameLayout(was, now(h)), `seed ${seed}, ${to} in ${parts}`).toBeNull();
    }
  });

  it('one or several devices anywhere: sound, one step each, undone and redone exactly', () => {
    for (let seed = 0; seed < 12; seed++) {
      const r = random(seed + 500), h = createHarness();
      build(h);
      dress(h, r);
      const all = devices(h), states = [snapshot(h)];
      for (let i = 0; i < 12; i++) {
        const ids = all.filter(() => r() < 0.5), steps = h.state.history.undoStack.length;
        expect(move(h, ids.length > 0 ? ids : [all[0]], step(r, 5)), `seed ${seed}, move ${i}`).toEqual([]);
        if (h.state.history.undoStack.length === steps) continue;
        expect(h.state.history.undoStack.length).toBe(steps + 1);
        states.push(snapshot(h));
      }
      for (let i = states.length - 2; i >= 0; i--) { h.dispatch({ type: 'UNDO' }); expect(snapshot(h)).toEqual(states[i]); }
      for (let i = 1; i < states.length; i++) { h.dispatch({ type: 'REDO' }); expect(snapshot(h)).toEqual(states[i]); }
    }
  });

  it('the order of the elements in the file makes no difference', () => {
    for (let seed = 0; seed < 12; seed++) {
      const r = random(seed + 900), a = createHarness(), b = createHarness();
      build(a); build(b);
      const flipped = new Map<string, CanonicalElement>([...b.state.document!.elements].reverse());
      b.dispatch({ type: 'INIT_DOCUMENT', document: { ...b.state.document!, elements: flipped } });
      const all = devices(a), ids = seed % 3 ? all : [all[0]], by = step(r, 6);
      move(a, ids, by); move(b, ids, by);
      expect(layout(b), `seed ${seed}, ${by}`).toEqual(layout(a));
    }
  });
});
