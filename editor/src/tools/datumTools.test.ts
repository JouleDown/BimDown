import { describe, it, expect } from 'vitest';
import { nextGridLabel, gridFromClicks } from './drawGridTool.ts';

const g = (...numbers: string[]) => numbers.map(number => ({ number }));

const names = (gs: { number: string }[]) => gs.map(x => x.number);

describe('datum line tools (sections, grids)', () => {
  it('names horizontal grids A, B, C… (no I / O) and vertical ones 1, 2, 3…', () => {
    expect(nextGridLabel([], 'letters')).toBe('A');
    expect(nextGridLabel([], 'numbers')).toBe('1');
    expect(nextGridLabel(names(g('1', '2', 'A')), 'letters')).toBe('B');
    expect(nextGridLabel(names(g('1', '2', 'A')), 'numbers')).toBe('3');
    expect(nextGridLabel(names(g('H')), 'letters')).toBe('J');
    expect(nextGridLabel(names(g('N')), 'letters')).toBe('P');
    expect(nextGridLabel(names(g('Z')), 'letters')).toBe('AA');
    expect(nextGridLabel(names(g('B', 'C1')), 'letters')).toBe('C');
  });

  it('puts the grid head at the second click', () => {
    expect(gridFromClicks({ x: 0, y: 0 }, { x: 20, y: 0 })).toEqual({ start: { x: 20, y: 0 }, end: { x: 0, y: 0 } });
  });

  it('puts the bubble of a grid on the side its neighbour has it, whichever way it was drawn', () => {
    const [top, bottom] = [{ x: 6, y: 20 }, { x: 6, y: 0 }];
    const others = [{ start: { x: 0, y: 20 }, end: { x: 0, y: 0 } }, { start: { x: -5, y: 0 }, end: { x: 30, y: 0 } }, { start: { x: -30, y: 0 }, end: { x: -30, y: 20 } }];
    for (const [a, b] of [[bottom, top], [top, bottom]]) expect(gridFromClicks(a!, b!, others)).toEqual({ start: top, end: bottom });
    expect(gridFromClicks({ x: 40, y: 9 }, { x: -9, y: 9 }, others).start).toEqual({ x: -9, y: 9 });
  });
});
