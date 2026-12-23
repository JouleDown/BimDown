import { describe, expect, it } from 'vitest';
import { LIFT_PX, TouchGesture, type Pt, type TouchPress } from './touchGesture.ts';

function setup(press: TouchPress) {
  const log: string[] = [];
  const at = (name: string) => (p: Pt) => { log.push(`${name} ${p.x},${p.y}`); };
  const g = new TouchGesture({
    press: () => press,
    aim: at('aim'), place: at('place'), cancelAim: () => { log.push('cancelAim'); },
    dragStart: at('dragStart'), drag: at('drag'), dragEnd: at('dragEnd'), dragCancel: () => { log.push('dragCancel'); },
    tap: at('tap'),
    view: (dx, dy, zoom) => { log.push(`view ${dx},${dy} x${zoom}`); },
  });
  return { g, log };
}

describe('drawing with one finger', () => {
  it('a tap previews and places the point where the finger touched', () => {
    const { g, log } = setup('point');
    g.down(1, { x: 100, y: 200 }, 0);
    g.move(1, { x: 104, y: 203 }); // finger jitter
    g.up(1, { x: 104, y: 203 }, 80);
    expect(log).toEqual(['aim 100,200', 'place 100,200']);
  });

  it('a slow tap still places', () => {
    const { g, log } = setup('point');
    g.down(1, { x: 100, y: 200 }, 0);
    g.up(1, { x: 100, y: 200 }, 2000);
    expect(log.at(-1)).toBe('place 100,200');
  });

  it('dragging carries the point above the finger; lifting places it there', () => {
    const { g, log } = setup('point');
    g.down(1, { x: 100, y: 200 }, 0);
    g.move(1, { x: 150, y: 220 });
    g.up(1, { x: 160, y: 230 }, 900);
    expect(log).toEqual(['aim 100,200', `aim 150,${220 - LIFT_PX}`, `place 160,${230 - LIFT_PX}`]);
  });
});

describe('a second finger', () => {
  it('takes the preview back, moves the view and places nothing', () => {
    const { g, log } = setup('point');
    g.down(1, { x: 100, y: 100 }, 0);
    g.down(2, { x: 200, y: 100 }, 30);
    g.move(2, { x: 300, y: 100 });
    g.up(2, { x: 300, y: 100 }, 200);
    g.up(1, { x: 100, y: 100 }, 210);
    expect(log).toEqual(['aim 100,100', 'cancelAim', 'view 50,0 x2']);
  });

  it('leaves the last finger moving the view, not drawing', () => {
    const { g, log } = setup('point');
    g.down(1, { x: 100, y: 100 }, 0);
    g.down(2, { x: 200, y: 100 }, 30);
    g.up(2, { x: 200, y: 100 }, 60);
    g.move(1, { x: 105, y: 100 });
    g.up(1, { x: 105, y: 100 }, 90);
    expect(log).toEqual(['aim 100,100', 'cancelAim', 'view 5,0 x1']);
  });

  it('the next touch draws again', () => {
    const { g, log } = setup('point');
    g.down(1, { x: 0, y: 0 }, 0);
    g.down(2, { x: 9, y: 0 }, 10);
    g.up(1, { x: 0, y: 0 }, 20);
    g.up(2, { x: 9, y: 0 }, 30);
    log.length = 0;
    g.down(3, { x: 50, y: 60 }, 100);
    g.up(3, { x: 50, y: 60 }, 150);
    expect(log).toEqual(['aim 50,60', 'place 50,60']);
  });

  it('takes back an element drag', () => {
    const { g, log } = setup('drag');
    g.down(1, { x: 0, y: 0 }, 0);
    g.move(1, { x: 40, y: 0 });
    g.down(2, { x: 100, y: 0 }, 50);
    g.up(1, { x: 40, y: 0 }, 60);
    g.up(2, { x: 100, y: 0 }, 70);
    expect(log).toEqual(['dragStart 0,0', 'drag 40,0', 'dragCancel']);
  });
});

describe('without a drawing tool', () => {
  it('a drag pans and is not a tap', () => {
    const { g, log } = setup('pan');
    g.down(1, { x: 0, y: 0 }, 0);
    g.move(1, { x: 12, y: 0 });
    g.move(1, { x: 20, y: 5 });
    g.up(1, { x: 20, y: 5 }, 100);
    expect(log).toEqual(['view 8,5 x1']);
  });

  it('a short press taps, a long one does not', () => {
    const { g, log } = setup('pan');
    g.down(1, { x: 5, y: 5 }, 0);
    g.up(1, { x: 6, y: 5 }, 100);
    g.down(1, { x: 5, y: 5 }, 1000);
    g.up(1, { x: 5, y: 5 }, 1800);
    expect(log).toEqual(['tap 5,5']);
  });

  it('an element drag starts where the finger pressed; a tap on it stays a tap', () => {
    const { g, log } = setup('drag');
    g.down(1, { x: 0, y: 0 }, 0);
    g.move(1, { x: 30, y: 0 });
    g.up(1, { x: 35, y: 0 }, 400);
    g.down(1, { x: 0, y: 0 }, 1000);
    g.up(1, { x: 0, y: 0 }, 1050);
    expect(log).toEqual(['dragStart 0,0', 'drag 30,0', 'dragEnd 35,0', 'tap 0,0']);
  });
});

it('two quick taps on one spot are a double tap, a third is a new one', () => {
  const { g, log } = setup('pan');
  g.host.doubleTap = p => { log.push(`double ${p.x},${p.y}`); };
  const tap = (x: number, at: number) => { g.down(1, { x, y: 5 }, at); g.up(1, { x, y: 5 }, at + 50); };
  tap(5, 0); tap(8, 200); tap(8, 400); // three in a row
  tap(100, 500);                       // elsewhere
  tap(100, 2000);                      // too late
  expect(log).toEqual(['tap 5,5', 'tap 8,5', 'double 8,5', 'tap 8,5', 'tap 100,5', 'tap 100,5']);
});

describe('interrupted touches', () => {
  it('a cancelled touch places nothing', () => {
    const { g, log } = setup('point');
    g.down(1, { x: 10, y: 10 }, 0);
    g.cancel();
    g.up(1, { x: 10, y: 10 }, 50);
    expect(log).toEqual(['aim 10,10', 'cancelAim']);
    expect(g.active).toBe(false);
  });
});
