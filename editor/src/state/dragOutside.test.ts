/**
 * Someone else's change in the middle of a drag, at any step: the drag is made
 * again on what they left. Whatever it is, letting go gives what the same drag
 * would have given had their change been there first, and taking it back gives
 * exactly theirs.
 */
import { describe, expect, it } from 'vitest';
import { createHarness, saveHarness, type Harness } from '../test/authorHarness.ts';
import { memoryDataSource } from '../test/memoryDataSource.ts';
import { gaps } from '../test/mepMoves.ts';
import { STARTER_KEY_ATTR } from '../elements/equipment.tsx';
import { findWallJoins, type WallJoin } from '../geometry/wallJoins.ts';
import type { CanonicalElement, LineElement } from '../model/elements.ts';
import { createDocument } from '../model/document.ts';
import { parseLevelLayers } from '../model/globalHosts.ts';
import { loadGrids, loadLayer, loadProject } from '../utils/loader.ts';
import type { EditorAction, EditorState } from './editorTypes.ts';
import { editorReducer, initialState, settledDocument } from './editorReducer.ts';

type Files = Record<string, string>;
const all = (s: EditorState) => [...s.document!.elements.values()];
const of = (s: EditorState, table: string, n = 0) => all(s).filter(e => e.tableName === table)[n];
const run = (s: EditorState, ...actions: EditorAction[]) => actions.reduce(editorReducer, s);
/** What there is, but for the noise of adding up and the order. */
const model = (s: EditorState) => Object.fromEntries(all(s).map(e => [e.id, JSON.parse(JSON.stringify(e, (_, v: unknown) => (typeof v === 'number' ? Math.round(v * 1e6) / 1e6 + 0 : v)))]).sort(([a], [b]) => (a < b ? -1 : 1)));

/** Two walls at a corner, one with a door; two FCUs joined by a duct; two more, far away; a column. */
async function files(): Promise<Files> {
  const h = createHarness();
  h.pick('wall'); h.click(0, 10); h.click(6, 10); h.click(6, 14); h.done();
  h.pick('door'); h.click(3, 10); h.done();
  h.pick('column'); h.click(0, 20); h.done();
  for (const [x, y] of [[0, 0], [40, 0]]) {
    h.pick('equipment', { [STARTER_KEY_ATTR]: 'fcu_chw_2pipe' }); h.click(x, y); h.click(x - 9, y); h.done();
    h.pick('duct', { system_type: 'SA', size_x: '0.4', size_y: '0.25', shape: 'rect', start_z: '2.95' }); h.click(x - 0.5, y); h.click(x - 8.5, y); h.done();
  }
  return saveHarness(h);
}
async function open(f: Files): Promise<EditorState> {
  const ds = memoryDataSource(f), [project, grids] = await Promise.all([loadProject(ds), loadGrids(ds)]);
  const s = editorReducer(initialState, { type: 'SET_PROJECT', model: 'm', project, grids });
  return editorReducer(s, { type: 'INIT_DOCUMENT', document: createDocument('lv-1', parseLevelLayers(project, project.floors.get('lv-1')!.layers)) });
}
/** The files after `edit` in another window. */
async function elsewhere(f: Files, edit: (s: EditorState) => EditorAction[]): Promise<Files> {
  const h = createHarness(), s = await open(f);
  h.dispatch({ type: 'SET_PROJECT', model: 'm2', project: s.project!, grids: [] });
  h.dispatch({ type: 'INIT_DOCUMENT', document: s.document! });
  for (const a of edit(h.state)) h.dispatch(a);
  return saveHarness(h);
}
/** What arrives of it: the layers one by one, or the whole project. */
async function arrivals(was: Files, now: Files): Promise<EditorAction[]> {
  const ds = memoryDataSource(now);
  const tables = [...new Set(Object.keys({ ...was, ...now }).filter(k => k.startsWith('lv-1/') && was[k] !== now[k]).map(k => k.slice(5).replace(/\.\w+$/, '')))];
  return Promise.all(tables.map(async tableName => ({ type: 'EXTERNAL_LAYER_UPDATE', levelId: 'lv-1', tableName, layer: await loadLayer(ds, 'lv-1', tableName).catch(() => null) }) as EditorAction));
}

/** Each drag as the pointer makes it, up to `k` (of 1); `joins` as when it went down. */
const DRAGS: Record<string, { grabbed: (s: EditorState) => CanonicalElement; step: (s: EditorState, k: number, joins: WallJoin[]) => EditorAction }> = {
  'a device with a duct': { grabbed: s => of(s, 'equipment'), step: (s, k, wallJoins) => ({ type: 'MOVE_ELEMENTS', ids: [of(s, 'equipment').id], dx: 0.5 * k, dy: 2 * k, preview: 'total', wallJoins }) },
  'a wall with a door and a corner': { grabbed: s => of(s, 'wall'), step: (s, k, wallJoins) => ({ type: 'MOVE_ELEMENTS', ids: [of(s, 'wall').id], dx: 0, dy: 1.5 * k, preview: 'total', wallJoins }) },
  'the end of a wall': { grabbed: s => of(s, 'wall'), step: (s, k, wallJoins) => ({ type: 'RESIZE_ELEMENT', id: of(s, 'wall').id, changes: { end: { x: 6 + 2 * k, y: 10 } }, preview: true, wallJoins, hostedBefore: new Map([[of(s, 'door').id, of(s, 'door')]]) }) },
  'a column': { grabbed: s => of(s, 'column'), step: (s, k) => ({ type: 'MOVE_ELEMENTS', ids: [of(s, 'column').id], dx: 3 * k, dy: k, preview: 'total' }) },
  'copies of a wall': { grabbed: s => of(s, 'wall'), step: (s, k) => ({ type: 'DUPLICATE_ELEMENTS', ids: [of(s, 'wall').id], offset: { dx: 0, dy: 5 * k }, preview: 'total' }) },
};
const CHANGES: Record<string, (s: EditorState, grabbed: CanonicalElement) => EditorAction[]> = {
  'a jog of its own, with the same new ids': s => [{ type: 'MOVE_ELEMENTS', ids: [of(s, 'equipment', 2).id], dx: 0, dy: 2 }],
  'the device at the other end moved': s => [{ type: 'MOVE_ELEMENTS', ids: [of(s, 'equipment', 1).id], dx: 0.4, dy: -1 }],
  'the corner wall moved away': s => [{ type: 'MOVE_ELEMENTS', ids: [of(s, 'wall', 1).id], dx: 4, dy: 0, wallJoins: [] }],
  'the door moved': s => [{ type: 'MOVE_ELEMENTS', ids: [of(s, 'door').id], dx: -1, dy: 0 }],
  'another mark for what is dragged': (_, e) => [{ type: 'UPDATE_ATTRS', id: e.id, attrs: { number: 'AI-7' } }],
  'what is dragged moved': (_, e) => [{ type: 'MOVE_ELEMENTS', ids: [e.id], dx: 1, dy: -0.5 }],
  'what is dragged deleted': (_, e) => [{ type: 'DELETE_ELEMENTS', ids: [e.id] }],
  'a new wall': s => [{ type: 'CREATE_ELEMENT', element: { ...(of(s, 'wall') as LineElement), id: 'w-3', start: { x: 0, y: 30 }, end: { x: 5, y: 30 }, attrs: { ...of(s, 'wall').attrs, id: 'w-3' } } }],
};
const STEPS = [0.25, 0.5, 0.75, 1];

describe.each(Object.keys(DRAGS))('dragging %s', name => {
  const { grabbed, step } = DRAGS[name];
  it.each(Object.keys(CHANGES))('while someone else brings: %s', async change => {
    const mine = await files(), start = await open(mine), e = grabbed(start), joins = findWallJoins(start.document!.elements, [e.id]);
    const theirs = await elsewhere(mine, s => CHANGES[change](s, grabbed(s))), came = await arrivals(mine, theirs);
    expect(came.length).toBeGreaterThan(0);
    const ds = memoryDataSource(theirs), reload: EditorAction = { type: 'SET_PROJECT', model: 'm', project: await loadProject(ds), grids: [] };
    const commit: EditorAction = { type: 'COMMIT_PREVIEW', description: 'Drag' };
    const at = (k: number) => step(start, k, joins);

    for (const [how, news] of [['layers', came], ['layers, the other way round', [...came].reverse()], ['the project', [reload]]] as const) {
      const base = run(start, ...news), gone = !base.document!.elements.has(e.id);
      // The same drag on it, from the start
      const last = at(1), fresh = 'wallJoins' in last && last.wallJoins ? { ...last, wallJoins: findWallJoins(base.document!.elements, [e.id]) } : last;
      const want = run(base, 'hostedBefore' in fresh ? { ...fresh, hostedBefore: undefined } : fresh, commit);
      for (let n = 0; n <= STEPS.length; n++) {
        const what = `${how}, after ${n} steps`;
        // All at once, or some of it a step later
        for (const spread of n < STEPS.length ? [false, true] : [false]) {
          const [first, later] = spread ? [news.slice(0, 1), news.slice(1)] : [news, []];
          const dragged = run(start, ...STEPS.slice(0, n).map(at), ...first, ...STEPS.slice(n, n + 1).map(at), ...later, ...STEPS.slice(n + 1).map(at));
          // (before the first step nothing knows yet that a drag begins: as when the pointer goes down after it)
          if (n > 0) {
            expect(model(run(dragged, { type: 'CANCEL_PREVIEW' })), `${what}, cancelled`).toEqual(model(base));
            expect(model(run(dragged, commit)), what).toEqual(model(want));
          }
          const done = run(dragged, commit);
          expect([done.preview ?? null, done.drag ?? null]).toEqual([null, null]);
          expect(done.history.undoStack.length, what).toBe(gone ? 0 : 1);
          if (n > 0) expect(model(run(done, { type: 'UNDO' })), `${what}, undone`).toEqual(model(base));
          if (n > 0) expect(model(run(done, { type: 'UNDO' }, { type: 'REDO' })), `${what}, redone`).toEqual(model(done));
          expect(dragged.lastMutation, 'nothing to save before it is let go').toEqual(start.lastMutation);
          const [before, after] = [base, done].map(s => gaps(s.document!.elements));
          for (const [end, d] of after) expect(d, `${what}: ${end}`).toBeLessThan((before.get(end) ?? 0) + 1e-3);
        }
      }
    }
  });
});

it('a drag that went on in steps of its own is made again whole', async () => {
  const s = await open(await files()), id = of(s, 'column').id, x = (t: EditorState) => (of(t, 'column') as { position: { x: number } } & CanonicalElement).position.x;
  const step: EditorAction = { type: 'MOVE_ELEMENTS', ids: [id], dx: 1, dy: 0, preview: true };
  expect(x(run(s, step, step, { type: 'UPDATE_GRIDS', grids: [], external: true }, step)) - x(s)).toBeCloseTo(3, 9);
});

it('a drag that is over leaves nothing for the next one', async () => {
  const s = await open(await files()), id = of(s, 'wall').id, end = (t: EditorState) => (of(t, 'wall') as LineElement).end;
  const news: EditorAction = { type: 'UPDATE_GRIDS', grids: [], external: true };
  const first = run(s, { type: 'RESIZE_ELEMENT', id, changes: { end: { x: 9, y: 10 } }, preview: true }, news, { type: 'COMMIT_PREVIEW', description: 'Drag' });
  const second = run(first, { type: 'RESIZE_ELEMENT', id, changes: { start: { x: -1, y: 10 } }, preview: true }, { type: 'CANCEL_PREVIEW' }, { type: 'RESIZE_ELEMENT', id, changes: { start: { x: 1, y: 10 } }, preview: true }, news);
  expect([end(first).x, end(second).x, (of(second, 'wall') as LineElement).start.x]).toEqual([9, 9, 1]);
  expect(second.drag!.action).toMatchObject({ changes: { start: { x: 1, y: 10 } } });
});

it.each([
  ['a run on a device', (s: EditorState) => of(s, 'equipment'), { dx: -4, dy: 0 }, (s: EditorState): EditorAction => ({ type: 'MOVE_ELEMENTS', ids: [of(s, 'equipment', 1).id], dx: 4, dy: 0 })],
  ['a wall at a corner', (s: EditorState) => of(s, 'wall'), { dx: 0, dy: 2 }, (s: EditorState): EditorAction => ({ type: 'RESIZE_ELEMENT', id: of(s, 'wall', 1).id, changes: { end: { x: 6, y: 12 } } })],
] as const)('%s that would have no length after their change: refused as any move, nothing is left half moved, and it can go on', async (_, grabbed, by, change) => {
  const mine = await files(), start = await open(mine), id = grabbed(start).id, wallJoins = findWallJoins(start.document!.elements, [id]);
  const came = await arrivals(mine, await elsewhere(mine, s => [change(s)])), base = run(start, ...came);
  const step = (k: number): EditorAction => ({ type: 'MOVE_ELEMENTS', ids: [id], dx: by.dx * k, dy: by.dy * k, preview: 'total', wallJoins }), commit: EditorAction = { type: 'COMMIT_PREVIEW', description: 'Drag' };
  const dragged = run(start, step(0.5), step(1), ...came);
  expect(dragged.refusal?.key).toBe('notice.wouldVanish');
  expect(model(dragged)).toEqual(model(base));
  const done = run(dragged, commit);
  expect([model(done), done.history.undoStack.length, done.preview ?? null]).toEqual([model(base), 0, null]);
  const on = run(dragged, step(0.5), commit);
  expect(on.history.undoStack).toHaveLength(1);
  expect(model(on)).toEqual(model(run(base, { ...step(0.5), wallJoins: findWallJoins(base.document!.elements, [id]) } as EditorAction, commit)));
  expect(model(on)).not.toEqual(model(base));
});

it('a step a resize can not take leaves it at the last one, also after their change', async () => {
  const s = await open(await files()), id = of(s, 'wall').id, wallJoins = findWallJoins(s.document!.elements, [id]), news: EditorAction = { type: 'UPDATE_GRIDS', grids: [], external: true };
  const to = (y: number): EditorAction => ({ type: 'RESIZE_ELEMENT', id, changes: { end: { x: 6, y } }, preview: true, wallJoins });
  for (const steps of [[to(12), to(14)], [to(12), news, to(14)], [to(12), to(14), news]]) {
    const t = run(s, ...steps);
    expect(t.refusal?.key).toBe('notice.wouldVanish');
    expect((of(t, 'wall') as LineElement).end.y).toBe(12);
    expect((of(run(t, { type: 'COMMIT_PREVIEW', description: 'Drag' }, { type: 'UNDO' }), 'wall') as LineElement).end.y).toBe(10);
  }
});

/** Repeatable random numbers. */
function random(seed: number) {
  let s = seed * 7919 + 13;
  return (n: number) => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return Math.floor((s / 2 ** 32) * n); };
}

it('whatever comes in whatever order: no preview without its drag, and the model is what they left with the finished drags on it', async () => {
  const first = await open(await files()), commit: EditorAction = { type: 'COMMIT_PREVIEW', description: 'Drag' };
  const seen = { committed: 0, whileBusy: 0, outside: 0 };
  for (let seed = 0; seed < 60; seed++) {
    const r = random(seed);
    // `calm`: the same without anything shown on the way
    let s = first, calm = first, drag: { id: string; step: (k: number, joins: WallJoin[]) => EditorAction; joins: WallJoin[]; last: EditorAction | null } | null = null;
    const log: string[] = [];
    for (let n = 0; n < 30; n++) {
      const what = r(10), elements = calm.document!.elements;
      if (what < 4) {
        if (!drag) {
          const movable = [...elements.values()].filter(e => ['wall', 'equipment', 'column'].includes(e.tableName));
          if (movable.length === 0) break;
          const e = movable[r(movable.length)], joins = findWallJoins(elements, [e.id]), [dx, dy] = [r(7) - 3, r(5) + 1], hostedBefore = new Map([...elements].filter(([, o]) => o.hostId === e.id)), end = (e as LineElement).end;
          const resize = e.tableName === 'wall' && r(3) === 0;
          drag = { id: e.id, joins, last: null, step: (k, wallJoins) => (resize
            ? { type: 'RESIZE_ELEMENT', id: e.id, changes: { end: { x: end.x + dx * k, y: end.y + dy * k } }, preview: true, wallJoins, ...(wallJoins === joins ? { hostedBefore } : {}) }
            : { type: 'MOVE_ELEMENTS', ids: [e.id], dx: dx * k, dy: dy * k, preview: 'total', wallJoins }) };
        }
        const k = (r(4) + 1) / 2;
        drag.last = drag.step(k, []);
        s = run(s, drag.step(k, drag.joins));
        log.push(`drag ${drag.id} ${k}`);
      } else if (what < 6) {
        const all = [...elements.values()].filter(e => ['wall', 'equipment', 'column', 'door'].includes(e.tableName));
        if (all.length === 0) break;
        // (often what is being dragged)
        const e = (r(2) && drag && elements.get(drag.id)) || all[r(all.length)], how = r(5);
        const edit: EditorAction = how === 0 ? { type: 'DELETE_ELEMENTS', ids: [e.id] } : how < 3 ? { type: 'UPDATE_ATTRS', id: e.id, attrs: { number: `AI-${n}` } } : { type: 'MOVE_ELEMENTS', ids: [e.id], dx: r(5) - 2, dy: r(5) - 2 };
        const was = await saveHarness({ state: calm } as Harness), came = await arrivals(was, await elsewhere(was, () => [edit]));
        s = run(s, ...came); calm = run(calm, ...came);
        seen.outside++;
        log.push(`outside ${edit.type} ${e.id}`);
      } else if (what === 6) {
        const a: EditorAction = s.hostBusy ? { type: 'HOST_STEP', id: 'r-1', undone: true } : { type: 'HOST_BUSY' };
        s = run(s, a); calm = run(calm, a);
        log.push(a.type);
      } else if (what === 7) {
        s = run(s, { type: 'CANCEL_PREVIEW' }); drag = null;
        log.push('cancel');
      } else if (what === 8) {
        s = run(s, commit);
        if (drag?.last && calm.hostBusy) seen.whileBusy++;
        else if (drag?.last && calm.document!.elements.has(drag.id)) {
          const steps = calm.history.undoStack.length;
          calm = run(calm, { ...drag.last, wallJoins: findWallJoins(calm.document!.elements, [drag.id]) } as EditorAction, commit);
          seen.committed += calm.history.undoStack.length - steps;
        }
        drag = null;
        log.push('let go');
      } else {
        s = run(s, { type: 'UNDO' }); calm = run(calm, { type: 'UNDO' }); drag = null;
        log.push('undo');
      }
      const now = `seed ${seed}: ${log.join(', ')}`;
      if (s.preview) expect(s.drag, now).toBeTruthy();
      if (s.hostBusy && !s.drag) expect(s.preview ?? null, now).toBeNull();
      expect(model({ ...s, document: settledDocument(s) }), now).toEqual(model(calm));
      if (!drag) expect(model(s), now).toEqual(model(calm));
      expect(s.history.undoStack.length, now).toBe(calm.history.undoStack.length);
      expect(s.hostBusy ?? false, now).toBe(calm.hostBusy ?? false);
    }
  }
  expect(Math.min(seen.committed, seen.whileBusy, seen.outside)).toBeGreaterThan(20);
}, 60_000);

it('nothing old comes back after a drag while the host was busy', async () => {
  const s = await open(await files()), id = of(s, 'wall').id, mine = await files();
  const came = await arrivals(mine, await elsewhere(mine, t => [{ type: 'UPDATE_ATTRS', id: of(t, 'wall').id, attrs: { number: 'UNDONE' } }]));
  const step = (dy: number): EditorAction => ({ type: 'MOVE_ELEMENTS', ids: [id], dx: 0, dy, preview: 'total', wallJoins: [] }), busy: EditorAction = { type: 'HOST_BUSY' }, done: EditorAction = { type: 'HOST_STEP', id: 'r-1', undone: true };
  const commit: EditorAction = { type: 'COMMIT_PREVIEW', description: 'Drag' }, cancel: EditorAction = { type: 'CANCEL_PREVIEW' }, news: EditorAction = { type: 'UPDATE_GRIDS', grids: [], external: true };
  const other: EditorAction = { type: 'MOVE_ELEMENTS', ids: [of(s, 'column').id], dx: 1, dy: 0, preview: 'total' };
  const want = model(run(s, ...came, other, commit));
  for (const flow of [[busy, step(1), news, step(2), commit, ...came, done], [step(1), busy, commit, ...came, done], [step(1), busy, cancel, ...came, done], [step(1), busy, ...came, cancel, done]])
    expect(model(run(s, ...flow, other, commit))).toEqual(want);
  // Held until the host is done, it goes on
  expect(model(run(s, step(1), busy, ...came, done, commit))).toEqual(model(run(s, ...came, { ...step(1), wallJoins: findWallJoins(s.document!.elements, [id]) } as EditorAction, commit)));
  // Read only: nothing shows, before or after a change from outside
  const locked = run({ ...s, readonly: true }, step(1), ...came);
  expect([locked.preview ?? null, model(locked)]).toEqual([null, model(run(s, ...came))]);
});

it('a pulled end dropped on another run: one step, and undo gives back all the pull changed', async () => {
  const h = createHarness();
  const duct = (...pts: [number, number][]) => { h.pick('duct', { system_type: 'SA', size_x: '0.4', size_y: '0.25', shape: 'rect', start_z: '2.95' }); for (const [x, y] of pts) h.click(x, y); h.done(); };
  duct([0, 0], [5, 0], [5, 5]); duct([0, 8], [12, 8]);
  const s = h.state, elements = s.document!.elements, [pulled, , body] = all(s).filter(e => e.tableName === 'duct') as LineElement[];
  const steps = s.history.undoStack.length;
  const dragged = run(s, ...[2, 5, 8].map((y): EditorAction => ({ type: 'RESIZE_ELEMENT', id: pulled.id, changes: { end: { x: 5, y } }, preview: true })));
  const split = { ...body, end: { x: 5, y: 8 } };
  const done = run(dragged, { type: 'APPLY_PATCH', description: 'Insert T-junction', before: new Map([[pulled.id, pulled], [body.id, body]]), patches: new Map([[body.id, split], [pulled.id, dragged.document!.elements.get(pulled.id)!]]) });
  expect(done.history.undoStack).toHaveLength(steps + 1);
  // The joint and the next duct went with it here (a pull that keeps its joint, as in 3D)
  expect([...dragged.document!.elements.values()].filter(e => elements.get(e.id) !== e).length).toBeGreaterThan(2);
  const undone = run(done, { type: 'UNDO' });
  expect(model(undone)).toEqual(model(s));
  expect(model(run(undone, { type: 'REDO' }))).toEqual(model(done));
});
