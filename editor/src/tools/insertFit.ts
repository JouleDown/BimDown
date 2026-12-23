/**
 * Door / window placement without overlaps (Revit refuses an insert that
 * clashes with another on the same wall): a placement that only partly
 * overlaps slides to the nearest free spot; one whose centre lands on an
 * existing insert is refused. Inserts stacked one over the other (a window
 * above a door) don't clash — same rule as geometry/modelChecks.ts. An
 * embedded curtain wall occupies its stretch of the wall.
 */
import type { CanonicalElement, LineElement } from '../model/elements.ts';
import { arcLength } from '../geometry/arc.ts';
import { curtainEmbedSpan } from '../geometry/curtainEmbed.ts';
import { metre } from '../annotation/geometry.ts';

const INSERT_TABLES = new Set(['door', 'window', 'opening']);

export interface InsertSpan {
  id: string; lo: number; hi: number; sill: number; top: number;
  /** A wall that meets this one: an insert goes beside it, it is never "already here". */
  wall?: boolean;
}

/** Wall left between a door and the face of the wall it stands next to, metres: room for the frame. */
export const CORNER_STUB = 0.1;

/** Default sill / height of an insert row (as the wall's 3D voids, _lineWallShared.tsx). */
export function insertSill(table: string, attrs: Record<string, string>): { sill: number; height: number } {
  const raw = attrs.base_offset;
  const sill = raw !== undefined && raw !== '' ? parseFloat(raw) || 0 : table === 'window' ? 0.9 * metre() : 0;
  const dh = table === 'window' ? 1.2 * metre() : 2.1 * metre();
  return { sill, height: parseFloat(attrs.height ?? '') || dh };
}

function wallLength(w: LineElement): number {
  return w.arc ? arcLength(w.start, w.end, w.arc) : Math.hypot(w.end.x - w.start.x, w.end.y - w.start.y);
}

/** Spans along `wall` taken by its doors / windows / openings (distance from the wall start), but for `except`. */
export function occupiedSpans(wall: LineElement, elements: ReadonlyMap<string, CanonicalElement>, except?: string | ReadonlySet<string>): InsertSpan[] {
  const skip = (id: string) => (typeof except === 'string' ? id === except : !!except?.has(id));
  const out: InsertSpan[] = [];
  const len = wallLength(wall);
  const ux = len > 0 ? (wall.end.x - wall.start.x) / len : 0, uy = len > 0 ? (wall.end.y - wall.start.y) / len : 0;
  for (const el of elements.values()) {
    if (skip(el.id) || !INSERT_TABLES.has(el.tableName)) continue;
    if ((el.hostId || el.attrs.host_id) !== wall.id) continue;
    let lo: number, hi: number;
    if (!wall.arc && (el.geometry === 'line' || el.geometry === 'spatial_line')) {
      const ln = el as LineElement;
      const a = (ln.start.x - wall.start.x) * ux + (ln.start.y - wall.start.y) * uy;
      const b = (ln.end.x - wall.start.x) * ux + (ln.end.y - wall.start.y) * uy;
      lo = Math.min(a, b); hi = Math.max(a, b);
    } else {
      const p = parseFloat(el.attrs.position ?? ''), w = parseFloat(el.attrs.width ?? '');
      if (!Number.isFinite(p) || !Number.isFinite(w)) continue;
      lo = p - w / 2; hi = p + w / 2;
    }
    const { sill, height } = insertSill(el.tableName, el.attrs);
    out.push({ id: el.id, lo, hi, sill, top: sill + height });
  }
  // A curtain wall embedded in the wall takes its stretch too (geometry/curtainEmbed.ts)
  for (const el of elements.values()) {
    if (el.tableName !== 'curtain_wall' || el.geometry !== 'line') continue;
    const span = curtainEmbedSpan(wall, wall.strokeWidth, el as LineElement, 0.005 * metre());
    if (span) out.push({ id: el.id, lo: span.lo, hi: span.hi, sill: parseFloat(el.attrs.base_offset ?? '') || 0, top: Infinity });
  }
  return out.sort((a, b) => a.lo - b.lo);
}

export type InsertFit = { ok: true; position: number; moved: boolean } | { ok: false; blockedBy: string };

function clashes(spans: InsertSpan[], want: number, width: number, length: number, sill: number, height: number, tol: number) {
  const half = width / 2, margin = Math.min(half, length / 2);
  const clash = spans.filter(s => Math.min(s.top, sill + height) - Math.max(s.sill, sill) > tol);
  const hits = (p: number) => clash.filter(s => Math.min(s.hi, p + half) - Math.max(s.lo, p - half) > tol);
  return { clash, hits, p0: Math.max(margin, Math.min(length - margin, want)) };
}

/** The stretches of `wall` inside the walls that meet or cross it, `stub` wider on both sides. */
export function meetingSpans(wall: LineElement, elements: ReadonlyMap<string, CanonicalElement>, stub = 0): InsertSpan[] {
  const len = wallLength(wall), out: InsertSpan[] = [];
  if (wall.arc || len <= 0) return out;
  const ux = (wall.end.x - wall.start.x) / len, uy = (wall.end.y - wall.start.y) / len;
  const near = wall.strokeWidth / 2 + 0.005 * metre();
  for (const el of elements.values()) {
    if (el.id === wall.id || !MEETING_TABLES.has(el.tableName) || el.geometry !== 'line' || el.arc) continue;
    const o = el as LineElement;
    const rel = (p: { x: number; y: number }) => ({ s: (p.x - wall.start.x) * ux + (p.y - wall.start.y) * uy, d: (p.y - wall.start.y) * ux - (p.x - wall.start.x) * uy });
    const a = rel(o.start), b = rel(o.end);
    const l = Math.hypot(b.s - a.s, b.d - a.d);
    if (l < 1e-6 || Math.abs(b.d - a.d) < 0.1 * l) continue; // parallel
    if (Math.min(a.d, b.d) > near || Math.max(a.d, b.d) < -near) continue; // doesn't reach this wall
    const at = a.s + (b.s - a.s) * (-a.d / (b.d - a.d));
    const half = o.strokeWidth / 2 * l / Math.abs(b.d - a.d);
    if (at + half < 0 || at - half > len) continue;
    out.push({ id: el.id, lo: at - half - stub, hi: at + half + stub, sill: -Infinity, top: Infinity, wall: true });
  }
  return out;
}

/**
 * The first of these an insert fits with: `stub` clear of the walls that meet
 * its own, else right at their faces, else (a wall shorter than the door)
 * wherever it is wanted. `from`: where one that is moved stands. A wall it is
 * already closer to than the stub is not in its way, and none pushes it back.
 */
export function besideWalls<T>(wall: LineElement, elements: ReadonlyMap<string, CanonicalElement>, spans: InsertSpan[], stub: number, fit: (spans: InsertSpan[]) => T | null, from?: { lo: number; hi: number }): T | null {
  const near = 1e-3 * metre();
  const inWay = !from ? null : new Map(meetingSpans(wall, elements, stub).filter(m => m.hi <= from.lo + near || m.lo >= from.hi - near).map(m => [m.id, m.hi <= from.lo + near]));
  for (const s of stub > 0 ? [stub, 0] : [0]) {
    const met = meetingSpans(wall, elements, s).flatMap(m => {
      const before = inWay?.get(m.id);
      return !from || !inWay ? [m] : before === undefined ? [] : [before ? { ...m, hi: Math.min(m.hi, from.lo) } : { ...m, lo: Math.max(m.lo, from.hi) }];
    });
    if (met.length === 0) break;
    const found = fit([...spans, ...met]);
    if (found !== null) return found;
  }
  return fit(spans);
}

/** The free spot nearest to `want`, however far; null when the wall is full. */
export function nearestFree(spans: InsertSpan[], want: number, width: number, length: number, sill: number, height: number, tol: number): number | null {
  const half = width / 2;
  const { clash, p0, hits } = clashes(spans, want, width, length, sill, height, tol);
  if (hits(p0).length === 0) return p0;
  let best: number | null = null;
  for (const s of clash) {
    for (const p of [s.lo - half, s.hi + half]) {
      if (p - half < -tol || p + half > length + tol || hits(p).length > 0) continue;
      if (best === null || Math.abs(p - want) < Math.abs(best - want)) best = p;
    }
  }
  return best;
}

/** What people call an element: its mark, else its id. */
export const markOf = (el: CanonicalElement | undefined, id: string) => el?.attrs.number || id;

/**
 * Where an insert of `width` (sill / height for the stacking test) wanted at
 * `want` along a wall of `length` fits among `spans`. `tol` = overlap allowed.
 */
export function fitInsert(spans: InsertSpan[], want: number, width: number, length: number, sill: number, height: number, tol: number): InsertFit {
  const { clash, p0, hits } = clashes(spans, want, width, length, sill, height, tol);
  if (hits(p0).length === 0) return { ok: true, position: p0, moved: false };
  // Clicked on an existing insert: refuse rather than stack a second one there
  const under = clash.find(s => !s.wall && want >= s.lo - tol && want <= s.hi + tol);
  if (under) return { ok: false, blockedBy: under.id };
  // Partly overlapping: the nearest spot either side that is free, within one width
  const best = nearestFree(spans, want, width, length, sill, height, tol);
  const reach = Math.max(width, ...hits(p0).filter(s => s.wall).map(s => (s.hi - s.lo + width) / 2 + tol));
  if (best !== null && Math.abs(best - want) <= reach) return { ok: true, position: best, moved: true };
  return { ok: false, blockedBy: hits(p0)[0].id };
}

export interface ClearSpan { before: number; after: number }

/**
 * Clear wall on either side of an insert at `lo` … `hi` along `wall`: to the
 * next door / window, the face of a wall meeting it, or the wall's end.
 */
export function clearBeside(wall: LineElement, elements: ReadonlyMap<string, CanonicalElement>, lo: number, hi: number, exceptId?: string): ClearSpan {
  const len = wallLength(wall);
  const spans: { lo: number; hi: number }[] = occupiedSpans(wall, elements, exceptId);
  spans.push(...meetingSpans(wall, elements));
  const mid = (lo + hi) / 2;
  let from = 0, to = len;
  for (const s of spans) {
    if ((s.lo + s.hi) / 2 <= mid) from = Math.max(from, s.hi); else to = Math.min(to, s.lo);
  }
  return { before: Math.max(0, lo - from), after: Math.max(0, to - hi) };
}

const MEETING_TABLES = new Set(['wall', 'structure_wall', 'curtain_wall']);
