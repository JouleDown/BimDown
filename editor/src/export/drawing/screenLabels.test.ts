import { describe, expect, it } from 'vitest';
import type { DrawItem } from './types.ts';
import { labelSize, placeScreenLabels, type ScreenLabel } from './screenLabels.ts';

const box = (x0: number, y0: number, x1: number, y1: number) => [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];
const line = (layer: string, x0: number, y0: number, x1: number, y1: number): DrawItem => ({ kind: 'path', layer, pts: [{ x: x0, y: y0 }, { x: x1, y: y1 }], closed: false });
const room = (over: Partial<ScreenLabel> = {}): ScreenLabel => ({ id: 'sp-1', at: { x: 2, y: 2 }, lines: ['Guest bedroom', '108', '16.74 m²'], room: box(0, 0, 4, 4), ...over });
/** The label's box on the plan. */
const area = (l: ScreenLabel, p: { lines: string[]; at: { x: number; y: number } }, px: number) => {
  const s = labelSize(p.lines, !!l.room);
  return { x0: p.at.x - (s.w * px) / 2, x1: p.at.x + (s.w * px) / 2, y0: p.at.y - (s.h * px) / 2, y1: p.at.y + (s.h * px) / 2 };
};

describe('labels on the plan on screen', () => {
  it('a free label stays where it is and says everything', () => {
    expect(placeScreenLabels([room()], [], 0.01).get('sp-1')).toEqual({ lines: ['Guest bedroom', '108', '16.74 m²'], at: { x: 2, y: 2 }, crowded: false });
  });

  it('says less in a smaller room: first without the number, then the name alone, then nothing', () => {
    // A room 8 m wide and 2 m high: the lines run out of height
    const at = (px: number) => placeScreenLabels([room({ room: box(0, 0, 8, 2), at: { x: 4, y: 1 } })], [], px).get('sp-1')!;
    expect(at(0.04).lines).toEqual(['Guest bedroom', '108', '16.74 m²']);
    expect(at(0.055).lines).toEqual(['Guest bedroom', '16.74 m²']);
    expect(at(0.07).lines).toEqual(['Guest bedroom']);
    expect(at(0.3).crowded).toBe(true);
  });

  it('moves off a wall that runs through its own spot, and stays in the room', () => {
    const l = room({ lines: ['Bath'] }), px = 0.02;
    const p = placeScreenLabels([l], [line('A-WALL', 2, 0, 2, 4)], px).get('sp-1')!;
    const b = area(l, p, px);
    expect(p.crowded).toBe(false);
    expect(b.x1 < 2 || b.x0 > 2).toBe(true);
    expect(b.x0 > 0 && b.x1 < 4).toBe(true);
  });

  it('a label put in the room by hand gives way to walls, not to furniture', () => {
    const kept = room({ lines: ['Bath'], kept: true });
    expect(placeScreenLabels([kept], [line('A-FURN', 0, 2, 4, 2)], 0.02).get('sp-1')!.at).toEqual({ x: 2, y: 2 });
    expect(placeScreenLabels([kept], [line('A-WALL', 0, 2, 4, 2)], 0.02).get('sp-1')!.at).not.toEqual({ x: 2, y: 2 });
  });

  it('a door number goes to the side of the wall without the swing, off the room name', () => {
    const door: ScreenLabel = { id: 'tg-1', at: { x: 2, y: 4.3 }, lines: ['D101'], opening: { centre: { x: 2, y: 4 }, along: { x: 0.45, y: 0 }, across: { x: 0, y: 0.1 } } };
    const leaf = line('A-DOOR', 1.55, 4.1, 1.55, 5);
    const swing: DrawItem = { kind: 'arc', layer: 'A-DOOR', center: { x: 1.55, y: 4.1 }, radius: 0.9, start: 0, end: Math.PI / 2 };
    expect(placeScreenLabels([door], [], 0.02).get('tg-1')!.at.y).toBeGreaterThan(4);
    expect(placeScreenLabels([door], [leaf, swing], 0.03).get('tg-1')!.at.y).toBeLessThan(4);
    const l = room({ at: { x: 2, y: 3.7 }, lines: ['Hall'] });
    const both = placeScreenLabels([door, l], [leaf, swing], 0.02), a = area(door, both.get('tg-1')!, 0.02), b = area(l, both.get('sp-1')!, 0.02);
    expect(a.x1 < b.x0 || b.x1 < a.x0 || a.y1 < b.y0 || b.y1 < a.y0).toBe(true);
  });

  it('a door number bigger than its door is left out', () => {
    const door: ScreenLabel = { id: 'tg-1', at: { x: 2, y: 4.3 }, lines: ['D101'], opening: { centre: { x: 2, y: 4 }, along: { x: 0.45, y: 0 }, across: { x: 0, y: 0.1 } } };
    expect(placeScreenLabels([door], [], 0.1).get('tg-1')!.crowded).toBe(true);
  });
});
