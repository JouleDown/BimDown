import { describe, expect, it } from 'vitest';
import { MAX_SCALE, roundScale, screenScale, zoomAbout } from './fitView.ts';

describe('the plan as a scale on screen', () => {
  it('a metre at 1:100 is a real centimetre', () => {
    expect(screenScale(96 / 2.54)).toBeCloseTo(100, 9);
    expect(screenScale(screenScale(100))).toBeCloseTo(100, 9);
  });

  it('is shown with two figures', () => {
    expect([125.98, 98.4, 1234, 7.36].map(roundScale)).toEqual([130, 98, 1200, 7.4]);
  });

  it('a new scale keeps the point it is about in place', () => {
    const t = { x: 30, y: -40, scale: 2 }, next = zoomAbout(t, 5, 400, 300);
    // The drawing's point under (400, 300), before and after
    expect([(400 - next.x) / next.scale, (300 - next.y) / next.scale]).toEqual([(400 - t.x) / t.scale, (300 - t.y) / t.scale]);
    expect(zoomAbout(t, 1e9, 0, 0).scale).toBe(MAX_SCALE);
  });
});
