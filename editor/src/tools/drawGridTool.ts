import { metre } from '../annotation/geometry.ts';
import { takenIds } from '../model/takenIds.ts';
import type { ToolHandler, ToolContext } from './types.ts';
import type { LineElement, Point } from '../model/elements.ts';
import { generateId } from '../model/ids.ts';
import { DATUM_AXIS_DEG, drawSnap } from './drawSnap.ts';
import { typedTarget, typePoint } from './typedPoint.ts';
import { nextGridName } from '../model/copySet.ts';

// ─── Grid labels ─────────────────────────────────────────────────────────────

/** How new grids are named: by direction (vertical axes 1, 2, 3; horizontal A, B, C), or always one sequence. */
export type GridLabelScheme = 'auto' | 'numbers' | 'letters';

export interface GridDrawOptions {
  scheme: GridLabelScheme;
  /** Auto: which axes take numbers (the others take letters). */
  numbersOn: 'vertical' | 'horizontal';
  /** Name of the next grid, typed by the user ('' = continue the sequence). */
  next: string;
}

const KEY = 'bimdown-grid-draw-options';
export const GRID_DEFAULTS: GridDrawOptions = { scheme: 'auto', numbersOn: 'vertical', next: '' };

function load(): GridDrawOptions {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) return { ...GRID_DEFAULTS, ...JSON.parse(raw), next: '' };
  } catch { /* unavailable storage */ }
  return { ...GRID_DEFAULTS };
}

let gridOptions: GridDrawOptions = load();
const listeners = new Set<() => void>();

export function getGridDrawOptions(): GridDrawOptions { return gridOptions; }

export function setGridDrawOptions(patch: Partial<GridDrawOptions>): void {
  gridOptions = { ...gridOptions, ...patch };
  try { localStorage.setItem(KEY, JSON.stringify({ ...gridOptions, next: '' })); } catch { /* unavailable storage */ }
  for (const l of listeners) l();
}

export function subscribeGridDrawOptions(cb: () => void): () => void {
  listeners.add(cb);
  return () => { listeners.delete(cb); };
}

/** The sequence a grid from `start` to `end` takes. */
export function gridSequence(start: Point, end: Point, o: GridDrawOptions = gridOptions): 'numbers' | 'letters' {
  if (o.scheme !== 'auto') return o.scheme;
  const vertical = Math.abs(end.y - start.y) >= Math.abs(end.x - start.x);
  return vertical === (o.numbersOn === 'vertical') ? 'numbers' : 'letters';
}

/** The next free name of a sequence: after the highest number (1, 2, 3…) or letter (A…Z, AA…). */
export function nextGridLabel(names: Iterable<string>, sequence: 'numbers' | 'letters', typed = ''): string {
  const used = new Set([...names].map(n => n.trim()).filter(Boolean));
  const t = typed.trim();
  if (t) return used.has(t) ? nextGridName(t, used) : t;
  if (sequence === 'numbers') {
    let top = 0;
    for (const n of used) if (/^\d+$/.test(n)) top = Math.max(top, parseInt(n, 10));
    for (let i = top + 1; ; i++) if (!used.has(String(i))) return String(i);
  }
  // Letters in drafting order (no I / O), after the highest one used
  let top = -1;
  for (const n of used) top = Math.max(top, letterIndex(n.toUpperCase()));
  for (let i = top + 1; ; i++) if (!used.has(letterLabel(i))) return letterLabel(i);
}

/** Names of the project grids (state.grids plus any in the open document). */
function usedGridNames(state: ReturnType<ToolContext['getState']>): string[] {
  const out = state.grids.map(g => g.number);
  for (const el of state.document?.elements.values() ?? []) if (el.tableName === 'grid' && el.attrs.number) out.push(el.attrs.number);
  return out;
}

/** The project's grid lines: the open document's (as they are now), else as loaded. */
function gridLines(state: ReturnType<ToolContext['getState']>): { start: Point; end: Point }[] {
  const doc = state.document;
  return doc ? [...doc.elements.values()].filter((el): el is LineElement => el.tableName === 'grid' && el.geometry === 'line')
    : state.grids.map(g => ({ start: { x: g.x1, y: g.y1 }, end: { x: g.x2, y: g.y2 } }));
}

/** Grid letters in drafting order: I and O are skipped (they read as 1 and 0). */
const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ';

function letterLabel(i: number): string {
  let s = '';
  let n = i + 1;
  while (n > 0) {
    const r = (n - 1) % LETTERS.length;
    s = LETTERS[r] + s;
    n = Math.floor((n - 1) / LETTERS.length);
  }
  return s;
}

function letterIndex(label: string): number {
  if (!/^[A-Z]+$/.test(label)) return -1;
  let n = 0;
  for (const c of label) {
    const k = LETTERS.indexOf(c);
    if (k < 0) return -1;
    n = n * LETTERS.length + k + 1;
  }
  return n - 1;
}

const pick = (ctx: ToolContext, e: React.PointerEvent) =>
  drawSnap(ctx, e, { anchor: ctx.getState().drawingState?.points[0], axisWithin: DATUM_AXIS_DEG });

/** The grid line drawn from `first` to `second` click. Its bubble (drawn at the
 *  line's start) goes on the side the nearest parallel grid has it, however it
 *  was drawn; for the first one, at the second click, where Revit puts the head. */
export function gridFromClicks(first: Point, second: Point, others: Iterable<{ start: Point; end: Point }> = []): { start: Point; end: Point } {
  const len = Math.hypot(second.x - first.x, second.y - first.y) || 1;
  const u = { x: (second.x - first.x) / len, y: (second.y - first.y) / len };
  let near = Infinity, ahead = 1;
  for (const g of others) {
    const vx = g.start.x - g.end.x, vy = g.start.y - g.end.y, along = (vx * u.x + vy * u.y) / (Math.hypot(vx, vy) || 1);
    const off = Math.abs((g.start.x - first.x) * u.y - (g.start.y - first.y) * u.x);
    if (Math.abs(along) > PARALLEL && off < near) { near = off; ahead = along; }
  }
  return ahead > 0 ? { start: second, end: first } : { start: first, end: second };
}
/** cos 10°: a fan of slightly turned grids still counts as one direction. */
const PARALLEL = Math.cos(Math.PI / 18);

function place(ctx: ToolContext, pt: Point) {
  const state = ctx.getState();
  const points = state.drawingState?.points || [];

  if (points.length === 0) {
    ctx.dispatch({
      type: 'SET_DRAWING_STATE',
      state: { points: [pt], cursor: pt },
    });
  } else {
    const first = points[0];
    if (Math.hypot(pt.x - first.x, pt.y - first.y) < 1e-3 * metre()) return;

    const existingIds = takenIds(state);
    const id = generateId('grid', existingIds);

    // Next name of the axis's sequence (or the one typed in the options bar)
    const name = nextGridLabel(usedGridNames(state), gridSequence(first, pt), gridOptions.next);
    if (gridOptions.next) setGridDrawOptions({ next: '' });

    const element: LineElement = {
      id,
      tableName: 'grid',
      discipline: 'reference',
      geometry: 'line',
      ...gridFromClicks(first, pt, gridLines(state)),
      strokeWidth: 0.06 * metre(),
      attrs: { number: name },
    };

    ctx.dispatch({ type: 'CREATE_ELEMENT', element });
    ctx.dispatch({ type: 'SET_DRAWING_STATE', state: { points: [], cursor: null } });
    ctx.setSnap(null);
  }
}

export const drawGridTool: ToolHandler = {
  cursor: 'crosshair',

  onPointerDown(ctx: ToolContext, e: React.PointerEvent) {
    if (e.button !== 0) return;
    const snap = pick(ctx, e);
    if (!snap) return;
    ctx.setSnap(snap);
    place(ctx, typedTarget(ctx, snap.point));
  },

  onPointerMove(ctx: ToolContext, e: React.PointerEvent) {
    const snap = pick(ctx, e);
    if (!snap) return;
    const state = ctx.getState();
    if (state.drawingState && state.drawingState.points.length > 0) {
      ctx.dispatch({
        type: 'SET_DRAWING_STATE',
        state: { ...state.drawingState, cursor: snap.point },
      });
    }
    ctx.setSnap(snap);
  },

  onKeyDown: (ctx, e) => typePoint(ctx, e, p => place(ctx, p)),
};
