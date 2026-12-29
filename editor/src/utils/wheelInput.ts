/**
 * What a wheel event asks of a view, the same in 2D and 3D: a mouse wheel
 * zooms, two fingers on a trackpad pan, a pinch zooms, Shift + wheel pans
 * sideways. Zoom follows how far was scrolled. The browser doesn't say which
 * device it was: it is a mouse until something only a trackpad does was seen,
 * which is remembered. A setting (keyboard shortcuts panel) ends the guessing.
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

/** What was seen of the device on this computer. */
const LEARNED = 'bimdown:wheelLearned';
let learned: 'mouse' | 'trackpad' = (() => {
  try { return globalThis.localStorage?.getItem(LEARNED) === 'trackpad' ? 'trackpad' : 'mouse'; } catch { return 'mouse'; }
})();
function learn(d: typeof learned): void {
  if (learned === d) return;
  learned = d;
  try { localStorage.setItem(LEARNED, d); } catch { /* until the page closes */ }
}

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

/** A notched wheel: whole lines, or steps of 120 wheelDelta that aren't a trackpad's (3 per px). */
function looksLikeMouse(e: WheelEvent): boolean {
  if (e.deltaMode !== 0) return true;
  const d = e.deltaY || e.deltaX;
  const w = Math.abs((e as WheelEvent & { wheelDelta?: number }).wheelDelta ?? 0);
  if (w > 0) return (w % 120 === 0 && w !== Math.abs(d) * 3) || Math.abs(d) >= 100;
  return Math.abs(d) >= 50 && Number.isInteger(d);
}

/** A pinch comes as Ctrl + wheel with no Ctrl held down. (Held since before this window had the keyboard: the steps tell.) */
const isPinch = (e: WheelEvent) => e.ctrlKey && !ctrlHeld && !looksLikeMouse(e);

/** Only a trackpad does this. Not going sideways alone: thumb wheels do, and Shift + wheel on a Mac. */
const onlyTrackpad = (e: WheelEvent) => isPinch(e) || (e.deltaMode === 0 && !e.shiftKey && e.deltaX !== 0 && e.deltaY !== 0);

let ctrlHeld = false, watching = false;
/** Whether Ctrl is down, and the middle button dragged: that is a mouse. */
function watch() {
  if (watching || typeof window === 'undefined') return;
  watching = true;
  const keys = (e: KeyboardEvent | PointerEvent) => { ctrlHeld = e.ctrlKey; };
  // (the pointer knows of a key pressed or let go while another window had the keyboard)
  for (const type of ['keydown', 'keyup', 'pointermove', 'pointerdown'] as const) window.addEventListener(type, keys, true);
  window.addEventListener('blur', () => { ctrlHeld = false; });
  window.addEventListener('pointermove', e => { if (e.pointerType === 'mouse' && e.buttons & 4) learn('mouse'); }, true);
}

/** A mouse until something only a trackpad does was seen, and then that until the middle button drags. */
export function createWheelReader(): (e: WheelEvent) => WheelMove {
  watch();
  const zoom = (dy: number, per: number) => ({ zoom: 2 ** Math.max(-MAX_DOUBLINGS, Math.min(MAX_DOUBLINGS, -dy / per)) });
  return e => {
    if (device === 'auto' && onlyTrackpad(e)) learn('trackpad');
    const px = e.deltaMode === 0 ? 1 : LINE_PX;
    const dx = e.deltaX * px, dy = e.deltaY * px;
    if (e.ctrlKey || e.metaKey) return zoom(dy, isPinch(e) ? PINCH_PX_PER_DOUBLING : PX_PER_DOUBLING);
    if (e.shiftKey) return { dx: dx || dy, dy: 0 };
    return (device === 'auto' ? learned : device) === 'trackpad' || !dy ? { dx, dy } : zoom(dy, PX_PER_DOUBLING);
  };
}
