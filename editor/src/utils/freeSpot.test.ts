import { describe, expect, it } from 'vitest';
import { freeSpot, type Room } from './freeSpot.ts';

const rect = (left: number, top: number, right: number, bottom: number) => ({ left, top, right, bottom, width: right - left, height: bottom - top }) as DOMRectReadOnly;
const room: Room = {
  box: rect(0, 0, 1440, 900),
  covers: [{ side: 'left', rect: rect(12, 64, 220, 820) }, { side: 'right', rect: rect(1180, 64, 1428, 822) }, { side: 'bottom', rect: rect(230, 745, 1170, 820) }],
};
const W = 120, H = 22;
/** The bubble's spots round a cursor, as CursorBubble asks for them. */
const at = (x: number, y: number) => freeSpot(room, W, H, [y + 20, y - 20 - H].flatMap(y => [x + 14, x - 14 - W].map(x => ({ x, y }))));

describe('freeSpot: a label at the cursor', () => {
  it.each([
    ['in the open', 600, 400, { x: 614, y: 420 }],
    ['60 px from the column', 1120, 400, { x: 986, y: 420 }],
    ['just above the settings bar', 600, 725, { x: 614, y: 683 }],
    ['in the corner of both', 1120, 725, { x: 986, y: 683 }],
    ['at the edge of the canvas over the bars', 600, 890, { x: 614, y: 848 }],
  ])('%s', (_, x, y, spot) => { expect(at(x, y)).toEqual(spot); });

  it('beside the pointer at the height of the hint it goes below the hint', () => {
    const hint = { side: 'top', rect: rect(400, 64, 1000, 115) };
    const p = { x: 600, y: 85 };
    const s = freeSpot({ ...room, covers: [...room.covers, hint] }, W, H, [105, 43].flatMap(y => [p.x + 14, p.x - 14 - W].map(x => ({ x, y }))));
    expect(s).toEqual({ x: 614, y: 123 });
  });

  it('with no side free it moves into the free part', () => {
    const s = freeSpot(room, W, H, [{ x: 1200, y: 400 }]);
    expect(s).toEqual({ x: 1180 - 8 - W, y: 400 });
  });
});
