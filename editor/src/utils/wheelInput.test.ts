import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/** deltaX, deltaY, wheelDelta: rows as Chrome gives them, 10 ms apart; each reading is a scroll of its own. */
type Row = [dx: number, dy: number, wheelDelta: number, more?: Partial<WheelEvent>];
let now = 0;
const ev = ([deltaX, deltaY, wheelDelta, more]: Row) => ({ deltaMode: 0, deltaX, deltaY, wheelDelta, ctrlKey: false, metaKey: false, shiftKey: false, timeStamp: now += 10, ...more }) as unknown as WheelEvent;

const PLAIN: Row[] = [[0, 100, -120], [0, 100, -120], [0, -100, 120]];
const PLAIN_FIREFOX: Row[] = [[0, 3, 0, { deltaMode: 1 }], [0, -3, 0, { deltaMode: 1 }]];
/** One notch in many small steps (free-spinning and high-resolution wheels). */
const SMOOTH: Row[] = [[0, 6.67, -8], [0, 13.33, -16], [0, 12.5, -15], [0, 4, -12], [0, 1, -3]];
const MAC_SWIPE: Row[] = [[0, 1, -3], [0, 4, -12], [-1, 9, -27], [-2, 22, -66], [0, 14, -42], [0, 3, -9]];
const MAC_PINCH: Row[] = [[0, -1.23, 3, { ctrlKey: true }], [0, -4.6, 13, { ctrlKey: true }]];
const WINDOWS_SWIPE: Row[] = [[0, 2.4, -3], [1.6, 18.4, -22], [2.4, 31.2, -37], [0, 8.8, -11]];
const WINDOWS_PINCH: Row[] = [[0, 3.2, -4, { ctrlKey: true }], [0, 7.5, -9, { ctrlKey: true }]];

const kept = new Map<string, string>();
let win: EventTarget;
const tell = (type: string, props: object = {}) => win.dispatchEvent(Object.assign(new Event(type), props));
/** The page opened anew: only what the device keeps is left. */
const open = async () => {
  vi.resetModules();
  win = new EventTarget();
  vi.stubGlobal('window', win);
  vi.stubGlobal('localStorage', { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => { kept.set(k, v); }, removeItem: (k: string) => { kept.delete(k); } });
  const m = await import('./wheelInput.ts');
  const read = m.createWheelReader();
  return { setWheelDevice: m.setWheelDevice, does: (rows: Row[]) => (now += 1000, rows).map(r => ('zoom' in read(ev(r)) ? 'zoom' : 'pan')), read: (r: Row) => (now += 1000, read(ev(r))) };
};
const zoomOf = (m: { zoom: number } | { dx: number; dy: number }) => ('zoom' in m ? m.zoom : NaN);
beforeEach(() => kept.clear());
afterEach(() => vi.unstubAllGlobals());

describe('which device it is', () => {
  it('a wheel zooms, plain, in lines, or with smooth scrolling, however long', async () => {
    const { does } = await open();
    for (const rows of [PLAIN, PLAIN_FIREFOX, SMOOTH, SMOOTH, PLAIN]) expect(does(rows)).toEqual(rows.map(() => 'zoom'));
  });

  it.each([['Mac', MAC_SWIPE], ['Windows', WINDOWS_SWIPE]])('%s trackpad: it zooms until the fingers go a little askew, and pans from there on, also after a reload', async (_, swipe) => {
    const { does } = await open(), askew = swipe.findIndex(r => r[0] && r[1]);
    expect(does(swipe)).toEqual(swipe.map((_r, i) => (i < askew ? 'zoom' : 'pan')));
    expect((await open()).does([[0, 4, -12], [0, 40, -120], [0, 100, -300]])).toEqual(['pan', 'pan', 'pan']);
  });

  it.each([['Mac', MAC_PINCH], ['Windows', WINDOWS_PINCH]])('%s trackpad: a pinch zooms, and tells', async (_, pinch) => {
    const { does } = await open();
    expect(does(pinch)).toEqual(['zoom', 'zoom']);
    expect(does([[0, 4, -12]])).toEqual(['pan']);
  });

  it('a notched wheel on a computer whose trackpad was seen: it zooms, the trackpad goes on panning', async () => {
    const { does } = await open();
    does(MAC_SWIPE);
    for (const rows of [PLAIN, PLAIN_FIREFOX, [[0, 80, -120], [0, 13.33, -16]] as Row[]]) expect(does(rows)).toEqual(rows.map(() => 'zoom'));
    expect(does([[0, 4, -12], [0, 100, -120]])).toEqual(['pan', 'pan']);
    expect((await open()).does(PLAIN)).not.toContain('pan');
  });

  it('going sideways alone tells nothing: it pans, and the wheel goes on zooming', async () => {
    const { does, read } = await open();
    expect(read([40, 0, -120])).toEqual({ dx: 40, dy: 0 });
    expect(read([0, 100, -120, { shiftKey: true }])).toEqual({ dx: 100, dy: 0 });
    expect(read([12, 3, -36, { shiftKey: true }])).toEqual({ dx: 12, dy: 0 });
    expect(does(PLAIN)).toEqual(['zoom', 'zoom', 'zoom']);
  });

  it('Ctrl + wheel is no pinch, with smooth scrolling neither', async () => {
    const { does } = await open(), ctrl = (rows: Row[]) => rows.map(([x, y, w]): Row => [x, y, w, { ctrlKey: true }]);
    tell('keydown', { ctrlKey: true });
    expect(does([...ctrl(SMOOTH), ...ctrl(PLAIN)])).not.toContain('pan');
    tell('keyup', { ctrlKey: false });
    expect(does(SMOOTH)).not.toContain('pan');
    // Pressed while another window had the keyboard: the pointer knows, else the size does
    tell('pointermove', { ctrlKey: true });
    does(ctrl(SMOOTH));
    tell('blur');
    does(ctrl(PLAIN));
    expect(does(SMOOTH)).not.toContain('pan');
  });

  it('Ctrl pressed in another window, no key seen: 50 px in one event is a wheel, less is taken for a pinch until the middle button drags', async () => {
    const { does } = await open(), ctrl = (dy: number): Row => [0, dy, -dy * 1.2, { ctrlKey: true }];
    does([ctrl(50), ctrl(-100)]);
    expect(does(SMOOTH)).not.toContain('pan');
    does([ctrl(49)]);
    expect(does(SMOOTH)).not.toContain('zoom');
    tell('pointermove', { pointerType: 'mouse', buttons: 4 });
    expect(does(SMOOTH)).not.toContain('pan');
  });

  it('Ctrl let go outside the window: a pinch is one again', async () => {
    for (const back of ['blur', 'pointermove']) {
      kept.clear();
      const { does } = await open();
      tell('keydown', { ctrlKey: true });
      tell(back, { ctrlKey: false });
      does(MAC_PINCH);
      expect(does([[0, 4, -12]])).toEqual(['pan']);
    }
  });

  it('the middle button dragged is a mouse, until a trackpad shows again', async () => {
    const { does } = await open();
    does(MAC_SWIPE);
    tell('pointermove', { pointerType: 'mouse', buttons: 4 });
    expect(does(SMOOTH)).not.toContain('pan');
    expect((await open()).does(SMOOTH)).not.toContain('pan');
    expect(does(WINDOWS_SWIPE).at(-1)).toBe('pan');
  });

  it('chosen by hand, nothing is guessed any more', async () => {
    const { does, setWheelDevice } = await open();
    setWheelDevice('mouse');
    expect(does([...MAC_SWIPE, ...MAC_PINCH, ...PLAIN])).not.toContain('pan');
    setWheelDevice('trackpad');
    tell('pointermove', { pointerType: 'mouse', buttons: 4 });
    expect(does(PLAIN)).toEqual(['pan', 'pan', 'pan']);
    setWheelDevice('auto');
    expect(does(PLAIN)).toEqual(['zoom', 'zoom', 'zoom']);
  });
});

describe('how far', () => {
  it('further for a bigger scroll, never more than twofold, a tiny one hardly at all', async () => {
    const { read } = await open(), one = zoomOf(read([0, -100, 120]));
    expect(one).toBeGreaterThan(1.1);
    expect(zoomOf(read([0, -200, 240]))).toBeCloseTo(one ** 2);
    expect(zoomOf(read([0, 100, -120]))).toBeCloseTo(1 / one);
    expect(zoomOf(read([0, -3, 0, { deltaMode: 1 }]))).toBeCloseTo(one, 1);
    expect(zoomOf(read([0, -5000, 6000]))).toBe(2);
    expect(zoomOf(read([0, 4, -12]))).toBeGreaterThan(0.99);
  });

  it('a pinch sends little and does more', async () => {
    const { read } = await open();
    expect(zoomOf(read([0, -10, 30, { ctrlKey: true }]))).toBeCloseTo(2 ** 0.1);
  });
});
