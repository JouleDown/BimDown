/**
 * Where room labels go on a printed plan. A label starts at the room's seed
 * point; when linework is in the way (walls, doors, stairs, other labels) it
 * moves inside the room, wraps its name or shrinks a little, whichever costs
 * least. A room too full for any label (a narrow stair) is labelled beside the
 * building with a leader; shut in on all sides, it shows only its number, and
 * failing that the label stays on the linework over a white mask.
 */
import type { Point } from '../../model/elements.ts';
import type { Box, DrawItem } from './types.ts';
import { finiteItem } from './types.ts';

export interface RoomLabel {
  /** Seed point. */
  anchor: Point;
  /** Boundary (wall centrelines), null when the room has none. */
  boundary: Point[] | null;
  name: string;
  number: string;
  area: string;
  halftone: boolean;
}

export interface LabelLine { text: string; h: number; bold?: boolean; at: Point; w: number }
export interface PlacedLabel { lines: LabelLine[]; box: Box; leader: [Point, Point] | null; mask: boolean }

export interface Seg { a: Point; b: Point; w: number }
interface Layout { lines: { text: string; h: number; bold?: boolean }[]; w: number; h: number; gap: number; cost: number }

/** Linework a label must stay clear of; the rest (furniture, grids, services) is only better avoided. */
const HARD = /^(A-WALL|S-WALL|A-GLAZ|A-COLS|S-COLS|A-DOOR|A-FLOR-STRS|S-GRID-IDEN|A-FLOR-OPEN|G-ANNO)/;
/** Cost per paper mm of line under a label. */
export const HARD_COST = 40, SOFT_COST = 1.5;
/** Worst of all: a label across a wall reads as belonging to both sides. */
export const CUT = /^(A-WALL|S-WALL|A-GLAZ|A-COLS|S-COLS)/, CUT_COST = 3 * HARD_COST;
/** Cost per paper mm of moving away from the seed. */
export const MOVE_COST = 0.6;
/** Directions tried for a label beside the building (degrees). */
const BESIDE = [0, 180, 15, -15, 165, 195, 30, -30, 150, 210, 45, -45, 135, 225, 90, 270];
const SCALES = [1, 0.85, 0.72, 0.64];

/** Text width by glyph class, in cap heights (Helvetica and the CJK font); labels here are fitted between walls. */
export const textWidth = (text: string, h: number, bold?: boolean) => {
  let w = 0;
  for (const ch of text) {
    w += ch.charCodeAt(0) > 0x2e80 ? 1.38 : /[mMW%@]/.test(ch) ? 1.25 : /[iljtfrI1 .,:;'|()/-]/.test(ch) ? 0.45 : /[A-Z]/.test(ch) ? 0.97 : 0.78;
  }
  return w * h * (bold ? 1.1 : 1);
};

/** Length of segment a→b inside the box. */
export function lengthInside(s: Seg, x0: number, y0: number, x1: number, y1: number): number {
  const dx = s.b.x - s.a.x, dy = s.b.y - s.a.y;
  let t0 = 0, t1 = 1;
  for (const [p, q] of [[-dx, s.a.x - x0], [dx, x1 - s.a.x], [-dy, s.a.y - y0], [dy, y1 - s.a.y]]) {
    if (p === 0) { if (q < 0) return 0; continue; }
    const r = q / p;
    if (p < 0) t0 = Math.max(t0, r); else t1 = Math.min(t1, r);
    if (t0 > t1) return 0;
  }
  return (t1 - t0) * Math.hypot(dx, dy);
}

export const overlaps = (a: Box, b: Box) => a.minX < b.maxX && b.minX < a.maxX && a.minY < b.maxY && b.minY < a.maxY;

export function inside(v: Point[], p: Point): boolean {
  let c = false;
  for (let i = 0, j = v.length - 1; i < v.length; j = i++) {
    if ((v[i].y > p.y) !== (v[j].y > p.y) && p.x < ((v[j].x - v[i].x) * (p.y - v[i].y)) / (v[j].y - v[i].y) + v[i].x) c = !c;
  }
  return c;
}

const ring = (pts: Point[], closed: boolean, w: number): Seg[] => {
  const out: Seg[] = [];
  for (let i = 0; i + 1 < pts.length; i++) out.push({ a: pts[i], b: pts[i + 1], w });
  if (closed && pts.length > 2) out.push({ a: pts[pts.length - 1], b: pts[0], w });
  return out;
};

export function boxOf(pts: Point[]): Box {
  const b = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
  for (const p of pts) {
    b.minX = Math.min(b.minX, p.x); b.maxX = Math.max(b.maxX, p.x);
    b.minY = Math.min(b.minY, p.y); b.maxY = Math.max(b.maxY, p.y);
  }
  return b;
}

/** Everything drawn so far as segments (lines, arcs, circles) and boxes (texts). */
export function obstacles(items: DrawItem[]): { segs: Seg[]; boxes: Box[] } {
  const segs: Seg[] = [], boxes: Box[] = [];
  for (const it of items) {
    if (it.dxfOnly || !finiteItem(it)) continue;
    const w = CUT.test(it.layer) ? CUT_COST : HARD.test(it.layer) ? HARD_COST : SOFT_COST;
    if (it.kind === 'path') {
      if (!it.noStroke) segs.push(...ring(it.pts, it.closed, w));
    } else if (it.kind === 'text') {
      const hw = (textWidth(it.text, it.height, it.bold) / 2), hh = it.height / 2;
      const c = Math.abs(Math.cos(it.rotation ?? 0)), s = Math.abs(Math.sin(it.rotation ?? 0));
      const w2 = hw * c + hh * s, h2 = hw * s + hh * c;
      const cx = it.at.x + (it.align === 'left' ? hw : it.align === 'right' ? -hw : 0);
      boxes.push({ minX: cx - w2, maxX: cx + w2, minY: it.at.y - h2, maxY: it.at.y + h2 });
    } else {
      const from = it.kind === 'arc' ? it.start : 0;
      let sweep = it.kind === 'arc' ? it.end - it.start : Math.PI * 2;
      while (sweep <= 0) sweep += Math.PI * 2;
      const n = Math.max(2, Math.ceil(sweep / (Math.PI / 8)));
      const pts = Array.from({ length: n + 1 }, (_, i) => {
        const t = from + (sweep * i) / n;
        return { x: it.center.x + it.radius * Math.cos(t), y: it.center.y + it.radius * Math.sin(t) };
      });
      segs.push(...ring(pts, false, w));
    }
  }
  return { segs, boxes };
}

/** A name broken over two lines where the longer one is shortest; null for a single word. */
export function inTwo(name: string): [string, string] | null {
  const words = name.split(/\s+/);
  let best = Infinity, out: [string, string] | null = null;
  for (let i = 1; i < words.length; i++) {
    const two: [string, string] = [words.slice(0, i).join(' '), words.slice(i).join(' ')];
    const w = Math.max(...two.map(t => textWidth(t, 1)));
    if (w < best) { best = w; out = two; }
  }
  return out;
}

/** The label at a size, with its name on one line or two. */
function layout(room: RoomLabel, pm: number, k: number, wrap: boolean): Layout | null {
  const lines: Layout['lines'] = [];
  if (room.name) {
    let parts = [room.name];
    if (wrap) {
      const two = inTwo(room.name);
      if (!two) return null;
      parts = two;
    }
    for (const text of parts) lines.push({ text, h: 2.5 * pm * k, bold: true });
  }
  if (room.number) lines.push({ text: room.number, h: 2.0 * pm * k });
  if (room.area) lines.push({ text: room.area, h: 1.8 * pm * k });
  if (!lines.length) return null;
  const gap = 1.1 * pm * k;
  return {
    lines, gap,
    w: Math.max(...lines.map(l => textWidth(l.text, l.h, l.bold))),
    h: lines.reduce((s, l) => s + l.h, 0) + gap * (lines.length - 1),
    cost: (1 - k) * 45 + (wrap ? 8 : 0),
  };
}

function put(l: Layout, c: Point): { lines: LabelLine[]; box: Box } {
  let y = c.y + l.h / 2;
  const lines = l.lines.map(line => {
    const at = { x: c.x, y: y - line.h / 2 };
    y -= line.h + l.gap;
    return { ...line, at, w: textWidth(line.text, line.h, line.bold) };
  });
  return { lines, box: { minX: c.x - l.w / 2, maxX: c.x + l.w / 2, minY: c.y - l.h / 2, maxY: c.y + l.h / 2 } };
}

/**
 * Place every room label on a plan whose other items are `items`. `limit` is
 * how far labels with a leader may reach. Rooms are placed smallest first:
 * they have the least choice.
 */
export function placeRoomLabels(rooms: RoomLabel[], items: DrawItem[], pm: number, limit: Box | null): (PlacedLabel & { room: RoomLabel })[] {
  const { segs, boxes } = obstacles(items);
  const areaOf = (r: RoomLabel) => {
    if (!r.boundary) return 0;
    const b = boxOf(r.boundary);
    return (b.maxX - b.minX) * (b.maxY - b.minY);
  };
  const out: (PlacedLabel & { room: RoomLabel })[] = [];
  const pad = 0.8 * pm;

  const costAt = (l: Layout, c: Point, own: Seg[], texts: Box[], stop: number): number => {
    const x0 = c.x - l.w / 2 - pad, x1 = c.x + l.w / 2 + pad, y0 = c.y - l.h / 2 - pad, y1 = c.y + l.h / 2 + pad;
    const box = { minX: x0, minY: y0, maxX: x1, maxY: y1 };
    let cost = 0;
    for (const b of texts) if (overlaps(b, box)) cost += 10 * HARD_COST;
    for (const s of own) {
      if (cost >= stop) return cost;
      const len = lengthInside(s, x0, y0, x1, y1);
      // A line that only just enters is as bad as one across: at least 1 mm
      if (len > 0) cost += s.w * Math.max(1, len / pm);
    }
    return cost;
  };

  for (const room of [...rooms].sort((a, b) => areaOf(a) - areaOf(b))) {
    const layouts = SCALES.flatMap(k => [layout(room, pm, k, false), layout(room, pm, k, true)]).filter(l => l !== null);
    if (!layouts.length) continue;
    const placed = (r: { lines: LabelLine[]; box: Box }, leader: [Point, Point] | null, mask: boolean) => {
      out.push({ ...r, leader, mask, room });
      boxes.push(r.box);
    };
    if (!room.boundary) { placed(put(layouts[0], room.anchor), null, false); continue; }

    const b = boxOf(room.boundary);
    const near = (s: Seg) => Math.max(s.a.x, s.b.x) >= b.minX && Math.min(s.a.x, s.b.x) <= b.maxX && Math.max(s.a.y, s.b.y) >= b.minY && Math.min(s.a.y, s.b.y) <= b.maxY;
    const own = [...segs.filter(near), ...ring(room.boundary, true, CUT_COST)];
    const texts = boxes.filter(t => overlaps(t, b));
    // Candidate centres: the seed first, then a grid over the room, nearest first
    const n = (d: number) => Math.min(24, Math.max(2, Math.ceil(d / (1.2 * pm))));
    const nx = n(b.maxX - b.minX), ny = n(b.maxY - b.minY);
    const centres: { p: Point; move: number }[] = [{ p: room.anchor, move: 0 }];
    for (let i = 1; i < nx; i++) for (let j = 1; j < ny; j++) {
      const p = { x: b.minX + ((b.maxX - b.minX) * i) / nx, y: b.minY + ((b.maxY - b.minY) * j) / ny };
      if (inside(room.boundary, p)) centres.push({ p, move: (Math.hypot(p.x - room.anchor.x, p.y - room.anchor.y) / pm) * MOVE_COST });
    }
    centres.sort((p, q) => p.move - q.move);
    const cheapest = (of: Layout[]) => {
      let best = { cost: Infinity, l: of[0], p: room.anchor };
      for (const l of of) {
        for (const { p, move } of centres) {
          const base = l.cost + move;
          if (base >= best.cost) break;
          const cost = base + costAt(l, p, own, texts, best.cost - base);
          if (cost < best.cost) best = { cost, l, p };
        }
      }
      return best;
    };
    const best = cheapest(layouts);
    if (best.cost < HARD_COST) { placed(put(best.l, best.p), null, false); continue; }

    // No free spot in the room: beside the building, with a leader to the seed
    const others = rooms.filter(r => r.boundary);
    const free = (l: Layout, c: Point) => {
      const box = { minX: c.x - l.w / 2 - pad, maxX: c.x + l.w / 2 + pad, minY: c.y - l.h / 2 - pad, maxY: c.y + l.h / 2 + pad };
      if (limit && (box.minX < limit.minX || box.maxX > limit.maxX || box.minY < limit.minY || box.maxY > limit.maxY)) return false;
      const corners = [{ x: box.minX, y: box.minY }, { x: box.maxX, y: box.minY }, { x: box.maxX, y: box.maxY }, { x: box.minX, y: box.maxY }, c];
      if (others.some(r => corners.some(p => inside(r.boundary!, p)))) return false;
      return costAt(l, c, segs, boxes, HARD_COST) < HARD_COST;
    };
    let beside: { l: Layout; p: Point } | null = null;
    for (const l of layouts.filter(l => l.lines[0].h < 2.5 * pm)) {
      // Level with the room first: the leader then runs flat
      for (let d = 4; d <= 40 && !beside; d += 1.5) for (const deg of BESIDE) {
        const t = (deg * Math.PI) / 180;
        const p = { x: room.anchor.x + Math.cos(t) * d * pm, y: room.anchor.y + Math.sin(t) * d * pm };
        if (free(l, p)) { beside = { l, p }; break; }
      }
      if (beside) break;
    }
    if (beside) {
      const { l, p } = beside;
      const r = put(l, p);
      const dx = p.x - room.anchor.x, dy = p.y - room.anchor.y;
      // From the label's near edge (0.8 mm off) to the seed
      const hw = l.w / 2 + 0.8 * pm, hh = l.h / 2 + 0.8 * pm;
      const t = Math.min(Math.abs(dx) > 1e-9 ? hw / Math.abs(dx) : Infinity, Math.abs(dy) > 1e-9 ? hh / Math.abs(dy) : Infinity, 1);
      placed(r, [{ x: p.x - dx * t, y: p.y - dy * t }, room.anchor], false);
      continue;
    }
    // Shut in on all sides: the number alone, which the room schedule explains
    const number = room.name && room.number ? cheapest(SCALES.map(k => layout({ ...room, name: '', area: '' }, pm, k, false)!)) : null;
    if (number && number.cost < HARD_COST) placed(put(number.l, number.p), null, false);
    else placed(put(best.l, best.p), null, true);
  }
  return out;
}
