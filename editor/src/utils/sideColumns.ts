/**
 * The columns on the right of the editor: properties at the edge, the host's
 * side panel (the AI) beside it. The canvas runs under them, so opening or
 * widening one never moves the drawing.
 */

export type ColumnId = 'properties' | 'side';

/** What a user may set, and what a column starts with. */
export const COLUMN_WIDTH: Record<ColumnId, { min: number; default: number; max: number }> = {
  properties: { min: 220, default: 240, max: 420 },
  side: { min: 280, default: 320, max: 560 },
};
/** Room between a column and what is beside it, and at the window's edge. */
export const COLUMN_GAP = 8;
export const EDGE = 12;
/** The levels and layers with their margin. */
const LEFT_PANEL = 208 + EDGE;
/** Below this the plan is no use beside two columns. */
export const MIN_CANVAS = 440;

export interface ColumnsInput {
  /** Width of the editor. */
  width: number;
  /** Narrow windows and tablets: the columns share one, the properties on top. */
  stacked: boolean;
  open: Record<ColumnId, boolean>;
  /** An elevation is open beside the plan. */
  pane?: boolean;
  /** As the user left them. */
  widths: Record<ColumnId, number>;
}

export interface ColumnsLayout {
  widths: Record<ColumnId, number>;
  /** From the right edge to the free canvas. */
  right: number;
  /** The levels and layers fold into a button. */
  foldLeft: boolean;
}

/** What one column leaves of a narrow window. */
export const MIN_BESIDE_ONE = MIN_CANVAS / 2;
/** Neither the plan nor an elevation beside it gets narrower than this while anything else can give way (the elevation's buttons need it). */
const MIN_HALF = 330;
/** The plan and an elevation, with the levels folded. */
const BOTH_HALVES = EDGE + 2 * MIN_HALF + COLUMN_GAP;

const clamp = (v: number, min: number, max: number) => Math.min(Math.max(v, min), max);

/**
 * What gives way when both columns are open and the window is small: first the
 * columns shrink towards their smallest width, then the levels and layers fold
 * into a button. Both columns stay in view, and the canvas keeps MIN_CANVAS.
 * One column (or two that share one) shrinks for the canvas too, and with an
 * elevation open they make room for both halves (layoutPane folds the levels).
 */
export function layoutColumns({ width, stacked, open, pane, widths }: ColumnsInput): ColumnsLayout {
  const w = { properties: clamp(widths.properties, COLUMN_WIDTH.properties.min, COLUMN_WIDTH.properties.max), side: clamp(widths.side, COLUMN_WIDTH.side.min, COLUMN_WIDTH.side.max) };
  const both = open.properties && open.side;
  if (stacked || !both) {
    if (!open.properties && !open.side) return { widths: w, right: EDGE, foldLeft: false };
    const id = open.side ? 'side' : 'properties';
    const left = pane ? BOTH_HALVES : LEFT_PANEL + COLUMN_GAP + MIN_BESIDE_ONE;
    const one = Math.max(COLUMN_WIDTH[id].min, Math.min(w[id], width - left - COLUMN_GAP - EDGE));
    w[id] = one;
    if (both) w.properties = one;
    return { widths: w, right: EDGE + one + COLUMN_GAP, foldLeft: false };
  }
  const edges = EDGE + 2 * COLUMN_GAP;
  // What the columns may take, first beside the levels, then beside their button
  const room = (left: number) => width - left - MIN_CANVAS - edges;
  const least = COLUMN_WIDTH.properties.min + COLUMN_WIDTH.side.min;
  const foldLeft = !pane && room(LEFT_PANEL + COLUMN_GAP) < least;
  const over = w.properties + w.side - (pane ? width - BOTH_HALVES - edges : room(foldLeft ? EDGE : LEFT_PANEL + COLUMN_GAP));
  if (over > 0) {
    const k = Math.min(1, over / Math.max(1, w.properties + w.side - least));
    w.properties = Math.floor(w.properties - (w.properties - COLUMN_WIDTH.properties.min) * k);
    w.side = Math.floor(w.side - (w.side - COLUMN_WIDTH.side.min) * k);
  }
  return { widths: w, right: edges + w.properties + w.side, foldLeft };
}

const paneRoom = (width: number, right: number, foldLeft: boolean) => width - right - (foldLeft ? EDGE : LEFT_PANEL + COLUMN_GAP) - COLUMN_GAP;

/** The share a dragged width comes to. */
export const paneShareOf = (width: number, columns: Pick<ColumnsLayout, 'right' | 'foldLeft'>, asked: number): number =>
  asked / Math.max(1, paneRoom(width, columns.right, layoutPane(width, columns, 0.5).foldLeft));

/**
 * An elevation or section beside the plan: `share` of what the panels leave.
 * With no room for both, the levels and layers fold into their button; then the two columns share one (columnsBesidePane).
 */
export function layoutPane(width: number, columns: Pick<ColumnsLayout, 'right' | 'foldLeft'>, share: number): { width: number; foldLeft: boolean } {
  const room = (foldLeft: boolean) => paneRoom(width, columns.right, foldLeft);
  const foldLeft = columns.foldLeft || room(false) < 2 * MIN_HALF;
  const all = room(foldLeft);
  return { width: Math.round(clamp(all * share, Math.min(MIN_HALF, all - 160), Math.max(all - MIN_HALF, Math.min(MIN_HALF, all - 160)))), foldLeft };
}

/** The columns while an elevation is open: side by side as long as it and the plan have their room. */
export function columnsBesidePane(input: ColumnsInput): ColumnsInput {
  const beside = { ...input, pane: true };
  return paneRoom(input.width, layoutColumns(beside).right, true) < 2 * MIN_HALF ? { ...beside, stacked: true } : beside;
}

/**
 * The widths after a column is dragged: it stops where the canvas would lose
 * its room; beside another column, that one gives way first.
 */
export function dragColumn(id: ColumnId, asked: number, input: ColumnsInput): Record<ColumnId, number> {
  const { min, max } = COLUMN_WIDTH[id];
  const now = layoutColumns(input);
  const other: ColumnId = id === 'side' ? 'properties' : 'side';
  const beside = !input.stacked && input.open.properties && input.open.side;
  const free = input.width - now.right - (input.pane ? BOTH_HALVES : (now.foldLeft ? EDGE : LEFT_PANEL + COLUMN_GAP) + (beside ? MIN_CANVAS : MIN_BESIDE_ONE));
  const room = now.widths[id] + Math.max(0, free);
  const spare = beside ? now.widths[other] - COLUMN_WIDTH[other].min : 0;
  const w = clamp(Math.round(asked), min, Math.min(max, room + spare));
  return { ...now.widths, [id]: w, [other]: now.widths[other] - Math.max(0, w - room) };
}

const KEY = 'bimdown:columns';
export interface SavedColumns { widths: Record<ColumnId, number>; propertiesOpen: boolean }

export function loadColumns(): SavedColumns {
  let raw: { properties?: unknown; side?: unknown; propertiesOpen?: unknown } = {};
  try { raw = JSON.parse(localStorage.getItem(KEY) ?? '{}') ?? {}; } catch { /* private window or a broken value */ }
  const width = (id: ColumnId) => { const v = Number(raw[id]); return v > 0 ? clamp(v, COLUMN_WIDTH[id].min, COLUMN_WIDTH[id].max) : COLUMN_WIDTH[id].default; };
  return { widths: { properties: width('properties'), side: width('side') }, propertiesOpen: raw.propertiesOpen !== false };
}

export function saveColumns({ widths, propertiesOpen }: SavedColumns): void {
  try { localStorage.setItem(KEY, JSON.stringify({ ...widths, propertiesOpen })); } catch { /* private window */ }
}
