import { describe, expect, it } from 'vitest';
import { createWheelReader, setWheelDevice } from './wheelInput.ts';

const ev = (o: Partial<WheelEvent> & { wheelDelta?: number }) =>
  ({ deltaMode: 0, deltaX: 0, deltaY: 0, ctrlKey: false, metaKey: false, shiftKey: false, timeStamp: 0, ...o }) as WheelEvent;
const zoomOf = (m: ReturnType<ReturnType<typeof createWheelReader>>) => ('zoom' in m ? m.zoom : NaN);

describe('wheel input', () => {
  it('a mouse notch zooms, further for a bigger scroll', () => {
    const read = createWheelReader();
    const one = zoomOf(read(ev({ deltaY: -100, wheelDelta: 120 })));
    expect(one).toBeGreaterThan(1.1);
    expect(zoomOf(read(ev({ deltaY: -200, wheelDelta: 240 })))).toBeCloseTo(one ** 2);
    expect(zoomOf(read(ev({ deltaY: 100, wheelDelta: -120 })))).toBeCloseTo(1 / one);
    expect(zoomOf(read(ev({ deltaY: -3, deltaMode: 1 })))).toBeCloseTo(one, 1);
  });
  it('two fingers pan, also when a swipe runs straight or fast', () => {
    const read = createWheelReader();
    expect(read(ev({ deltaY: 4, wheelDelta: -12 }))).toEqual({ dx: 0, dy: 4 });
    expect(read(ev({ deltaY: 40, wheelDelta: -120, timeStamp: 20 }))).toEqual({ dx: 0, dy: 40 });
    expect(read(ev({ deltaY: 140, wheelDelta: -420, timeStamp: 40 }))).toEqual({ dx: 0, dy: 140 });
    expect(read(ev({ deltaX: 9, deltaY: 2, wheelDelta: -27, timeStamp: 60 }))).toEqual({ dx: 9, dy: 2 });
  });
  it('a pinch zooms and Shift + wheel pans sideways', () => {
    const read = createWheelReader();
    expect(zoomOf(read(ev({ deltaY: -10, ctrlKey: true, wheelDelta: 30 })))).toBeCloseTo(2 ** 0.1);
    expect(read(ev({ deltaY: 100, shiftKey: true, wheelDelta: -120 }))).toEqual({ dx: 100, dy: 0 });
  });
  it('one event never zooms more than twofold, a tiny one hardly at all', () => {
    const read = createWheelReader();
    expect(zoomOf(read(ev({ deltaY: -5000, wheelDelta: 6000 })))).toBe(2);
    setWheelDevice('mouse');
    expect(zoomOf(read(ev({ deltaY: 4, wheelDelta: -12, timeStamp: 1000 })))).toBeGreaterThan(0.99);
    setWheelDevice('auto');
  });
  it('the setting overrules the guess', () => {
    const read = createWheelReader();
    setWheelDevice('trackpad');
    expect(read(ev({ deltaY: 100, wheelDelta: -120 }))).toEqual({ dx: 0, dy: 100 });
    setWheelDevice('auto');
    expect(read(ev({ deltaY: 100, wheelDelta: -120 }))).toHaveProperty('zoom');
  });
});
