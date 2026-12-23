import { describe, expect, it } from 'vitest';
import { rampSpan, slopeText, tooSteep } from './rampSlope.ts';

describe('ramp slope', () => {
  it('a drawn ramp rises 1:12 until an end elevation is typed', () => {
    expect(rampSpan({ start_z: '0', end_z: '' }, 6)).toEqual({ start: 0, end: 0.5 });
    expect(rampSpan({ start_z: '0.3', end_z: '' }, 6)).toEqual({ start: 0.3, end: 0.8 });
    expect(rampSpan({ start_z: '0', end_z: '3' }, 6)).toEqual({ start: 0, end: 3 });
  });
  it('reads as ratio and percent, too steep from 1:12 on', () => {
    expect([slopeText(3, 6), slopeText(0.5, 6), slopeText(0, 6)]).toEqual(['1:2 · 50.0%', '1:12 · 8.3%', '0%']);
    expect([tooSteep(0.5, 6), tooSteep(0.51, 6), tooSteep(-3, 6)]).toEqual([false, true, true]);
  });
});
