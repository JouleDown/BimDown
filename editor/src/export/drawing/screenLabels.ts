/**
 * Where names and numbers go on the plan on screen. They keep one size in
 * pixels whatever the zoom, stay off walls and each other, prefer to stay off
 * doors, stairs and furniture, and say less when there is less room: a room
 * drops its number first, then its area, then the whole label. The printed
 * plan has its own rules (roomLabels.ts), with the same costs.
 */
import type { Point } from '../../model/elements.ts';
import type { Box, DrawItem } from './types.ts';
import { CUT_COST, MOVE_COST, boxOf, inTwo, inside, lengthInside, obstacles, overlaps, textWidth, type Seg } from './roomLabels.ts';

export interface ScreenLabel {
  id: string;
  /** Where it goes when nothing is in the way. */
  at: Point;
  /** The name first, then what can be dropped, the last line last. */
  lines: string[];
  /** The room it has to stay in. */
  room?: Point[];
  /** A door or window: along it (half its width long), and across to the side the label starts on. */
  opening?: { centre: Point; along: Point; across: Point };
  /** Put there by hand: stays, whatever is under it. */
  fixed?: boolean;
  /** Put there by hand, in its room: gives way to walls and other labels only. */
  kept?: boolean;
}

export interface ScreenPlace { lines: string[]; at: Point; /** No free spot: `at` is where it would go. */ crowded: boolean }

/** Pixels: the name, the lines under it, from line to line, around the text. */
export const NAME_PX = 12, LINE_PX = 11, LEAD_PX = 14, PAD_PX = 3;
/** Cap height of the screen font, em. */
const CAP = 0.73;
/** A paper mm at 96 px per inch: the costs are per mm. */
const PX_PER_MM = 96 / 25.4;
const DROP_NUMBER = 12, DROP_AREA = 24, WRAP = 3, OTHER_SIDE = 6;

export const labelSize = (lines: string[], bold: boolean) => ({
  w: Math.max(...lines.map((l, i) => textWidth(l, (bold && i === 0 ? NAME_PX : LINE_PX) * CAP, bold && i === 0))),
  h: lines.length * LEAD_PX,
});

/** What a room's label can say, the most first. */
function versions(lines: string[]): { lines: string[]; cost: number }[] {
  const [name, ...rest] = lines, last = rest.at(-1);
  const out = [{ lines, cost: 0 }];
  if (rest.length > 1) out.push({ lines: [name, last!], cost: DROP_NUMBER });
  const two = inTwo(name);
  if (two && last) out.push({ lines: [...two, last], cost: DROP_NUMBER + WRAP });
  if (rest.length) out.push({ lines: [name], cost: DROP_AREA });
  if (two) out.push({ lines: two, cost: (rest.length ? DROP_AREA : 0) + WRAP });
  return out;
}

const known = new WeakMap<DrawItem[], ReturnType<typeof obstacles>>();

/** Place labels over the linework `items`; `px` is a screen pixel in model units. */
export function placeScreenLabels(labels: ScreenLabel[], items: DrawItem[], px: number): Map<string, ScreenPlace> {
  let drawn = known.get(items);
  if (!drawn) known.set(items, drawn = obstacles(items));
  const { segs } = drawn, texts: Box[] = [...drawn.boxes];
  const mm = PX_PER_MM * px;
  const out = new Map<string, ScreenPlace>();
  const boxAt = (c: Point, w: number, h: number): Box => ({ minX: c.x - w / 2, maxX: c.x + w / 2, minY: c.y - h / 2, maxY: c.y + h / 2 });

  /** Infinite across a wall or another label. */
  const costAt = (b: Box, own: Seg[], others: Box[], stop: number): number => {
    for (const t of others) if (overlaps(t, b)) return Infinity;
    let cost = 0;
    for (const s of own) {
      if (cost >= stop) return cost;
      const len = lengthInside(s, b.minX, b.minY, b.maxX, b.maxY);
      if (len > 0) { if (s.w >= CUT_COST) return Infinity; cost += s.w * Math.max(1, len / mm); }
    }
    return cost;
  };

  const place = (label: ScreenLabel, options: { lines: string[]; cost: number }[], spotsFor: (w: number, h: number) => { p: Point; cost: number }[], reach: Box) => {
    const near = segs.filter(s => Math.max(s.a.x, s.b.x) >= reach.minX && Math.min(s.a.x, s.b.x) <= reach.maxX && Math.max(s.a.y, s.b.y) >= reach.minY && Math.min(s.a.y, s.b.y) <= reach.maxY && (!label.kept || s.w >= CUT_COST));
    // Doorways too: a name through one belongs to neither room
    if (label.room) near.push(...label.room.map((a, i, ring) => ({ a, b: ring[(i + 1) % ring.length], w: CUT_COST })));
    const others = texts.filter(t => overlaps(t, reach));
    let best = { cost: Infinity, lines: options[0].lines, at: label.at };
    for (const o of options) {
      const size = labelSize(o.lines, !!label.room);
      const w = (size.w + 2 * PAD_PX) * px, h = (size.h + PAD_PX) * px;
      for (const { p, cost } of spotsFor(w, h)) {
        const base = o.cost + cost;
        if (base >= best.cost) continue;
        const total = base + costAt(boxAt(p, w, h), near, others, best.cost - base);
        if (total < best.cost) best = { cost: total, lines: o.lines, at: p };
      }
    }
    const crowded = best.cost === Infinity;
    out.set(label.id, { lines: best.lines, at: best.at, crowded });
    if (!crowded) {
      const s = labelSize(best.lines, !!label.room);
      texts.push(boxAt(best.at, (s.w + 2 * PAD_PX) * px, s.h * px));
    }
  };

  for (const l of labels) if (l.fixed) {
    const s = labelSize(l.lines, !!l.room);
    out.set(l.id, { lines: l.lines, at: l.at, crowded: false });
    texts.push(boxAt(l.at, (s.w + 2 * PAD_PX) * px, s.h * px));
  }

  // The smallest rooms have the least choice
  const rooms = labels.filter(l => l.room && !l.fixed).map(l => ({ l, b: boxOf(l.room!) }));
  rooms.sort((a, b) => (a.b.maxX - a.b.minX) * (a.b.maxY - a.b.minY) - (b.b.maxX - b.b.minX) * (b.b.maxY - b.b.minY));
  for (const { l, b } of rooms) {
    const options = versions(l.lines);
    // The narrowest and lowest it gets doesn't go in: no need to look
    const w = Math.min(...options.map(o => labelSize(o.lines, true).w)) * px;
    if (w > b.maxX - b.minX || LEAD_PX * px > b.maxY - b.minY) { out.set(l.id, { lines: [l.lines[0]], at: l.at, crowded: true }); continue; }
    const n = (d: number) => Math.min(18, Math.max(2, Math.ceil(d / (5 * px))));
    const nx = n(b.maxX - b.minX), ny = n(b.maxY - b.minY);
    const spots = [{ p: l.at, cost: 0 }];
    for (let i = 1; i < nx; i++) for (let j = 1; j < ny; j++) {
      const p = { x: b.minX + ((b.maxX - b.minX) * i) / nx, y: b.minY + ((b.maxY - b.minY) * j) / ny };
      if (inside(l.room!, p)) spots.push({ p, cost: (Math.hypot(p.x - l.at.x, p.y - l.at.y) / mm) * MOVE_COST });
    }
    spots.sort((p, q) => p.cost - q.cost);
    place(l, options, () => spots, b);
  }

  for (const l of labels) {
    if (l.room || l.fixed) continue;
    const o = l.opening;
    // Seen from far: a number bigger than its door says nothing
    if (o && 2 * Math.hypot(o.along.x, o.along.y) < LEAD_PX * px) { out.set(l.id, { lines: l.lines, at: l.at, crowded: true }); continue; }
    const size = labelSize(l.lines, false), far = 3 * (size.w + size.h) * px + (o ? Math.hypot(o.along.x, o.along.y) + Math.hypot(o.across.x, o.across.y) : 0);
    const c = o?.centre ?? l.at;
    place(l, [{ lines: l.lines, cost: 0 }], (w, h) => {
      if (!o) return [{ p: c, cost: 0 }, ...[0, 90, 180, 270].map(deg => {
        const a = (deg * Math.PI) / 180;
        return { p: { x: c.x + Math.cos(a) * (w / 2 + 12 * px), y: c.y + Math.sin(a) * (h / 2 + 12 * px) }, cost: 4 };
      })];
      // Beside the wall, clear of its face
      const t = Math.hypot(o.across.x, o.across.y) || 1, u = { x: o.across.x / t, y: o.across.y / t };
      const off = t + (Math.abs(u.x) * w + Math.abs(u.y) * h) / 2 + 2 * px;
      return [1, -1].flatMap(side => [0, 0.5, -0.5, 1, -1, 1.5, -1.5].map(k => ({
        p: { x: c.x + side * u.x * off + k * o.along.x, y: c.y + side * u.y * off + k * o.along.y },
        cost: (side < 0 ? OTHER_SIDE : 0) + 4 * Math.abs(k),
      })));
    }, boxAt(c, 2 * far, 2 * far));
  }
  return out;
}
