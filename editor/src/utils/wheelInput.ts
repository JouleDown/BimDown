/**
 * What a wheel event asks of a view, the same in 2D and 3D: a mouse wheel
 * zooms, two fingers on a trackpad pan, a pinch zooms, Shift + wheel pans
 * sideways. Zoom follows how far was scrolled. The browser doesn't say which
 * device it was, so it is told from the numbers; a setting (keyboard shortcuts
 * panel) settles it for a device that is taken for the other one.
 */
import { useSyncExternalStore } from 'react';

export type WheelMove = { zoom: number } | { dx: number; dy: number };

export const WHEEL_DEVICES = ['auto', 'mouse', 'trackpad'] as const;
export type WheelDevice = typeof WHEEL_DEVICES[number];

const KEY = 'bimdown:wheelDevice';
let device: WheelDevice = (() => {
  try {
    const v = globalThis.localStorage?.getItem(KEY) as WheelDevice | null;
    return v && WHEEL_DEVICES.includes(v) ? v : 'auto';
  } catch { return 'auto'; }
})();
const listeners = new Set<() => void>();

export function setWheelDevice(d: WheelDevice): void {
  device = d;
  try {
    if (d === 'auto') localStorage.removeItem(KEY); else localStorage.setItem(KEY, d);
  } catch { /* private mode: until the page closes */ }
  for (const l of listeners) l();
}

export const useWheelDevice = (): WheelDevice =>
  useSyncExternalStore(l => { listeners.add(l); return () => { listeners.delete(l); }; }, () => device, () => device);

/** Pixels of wheel travel that double the zoom: a mouse notch (about 100 px) is 15 %. */
const PX_PER_DOUBLING = 500;
/** A pinch sends few pixels. */
const PINCH_PX_PER_DOUBLING = 100;
/** One event doubles or halves the zoom at most. */
const MAX_DOUBLINGS = 1;
const LINE_PX = 33;
/** Scrolling goes on (and dies out) on the device it started on. */
const SAME_SCROLL_MS = 300;

/** A notched wheel: whole lines, or steps of 120 wheelDelta that aren't a trackpad's (3 per px). */
function looksLikeMouse(e: WheelEvent): boolean {
  if (e.deltaMode !== 0) return true;
  if (e.deltaX !== 0 && e.deltaY !== 0) return false;
  const d = e.deltaY || e.deltaX;
  const w = Math.abs((e as WheelEvent & { wheelDelta?: number }).wheelDelta ?? 0);
  if (w > 0) return (w % 120 === 0 && w !== Math.abs(d) * 3) || Math.abs(d) >= 100;
  return Math.abs(d) >= 50 && Number.isInteger(d);
}

export function createWheelReader(): (e: WheelEvent) => WheelMove {
  let mouse = false, last = -Infinity;
  const zoom = (dy: number, per: number) => ({ zoom: 2 ** Math.max(-MAX_DOUBLINGS, Math.min(MAX_DOUBLINGS, -dy / per)) });
  return e => {
    if (e.timeStamp - last > SAME_SCROLL_MS) mouse = looksLikeMouse(e);
    last = e.timeStamp;
    const px = e.deltaMode === 0 ? 1 : LINE_PX;
    const dx = e.deltaX * px, dy = e.deltaY * px;
    // (a trackpad pinch arrives as Ctrl + wheel, too)
    if (e.ctrlKey || e.metaKey) return zoom(dy, looksLikeMouse(e) ? PX_PER_DOUBLING : PINCH_PX_PER_DOUBLING);
    if (e.shiftKey) return { dx: dx || dy, dy: 0 };
    return (device === 'auto' ? mouse : device === 'mouse') ? zoom(dy, PX_PER_DOUBLING) : { dx, dy };
  };
}
