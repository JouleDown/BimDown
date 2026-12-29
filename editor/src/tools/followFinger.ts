import type { Pt } from './touchGesture.ts';

interface Follows {
  move(id: number, p: Pt): void;
  up(id: number, p: Pt, time: number): void;
  cancel(): void;
}

/** The fingers followed, each with what lets go of it. */
const followed = new Map<number, () => void>();

/**
 * Follows a finger pressed on `el` until it lifts or the browser takes it away.
 * Only those two end it. Safari also says a finger left (pointerout without a
 * `relatedTarget`, which React reads as gone from the page) when the capture
 * goes from what it pressed to `el`, so neither that nor a lost capture counts.
 */
export function followFinger(el: Element, e: PointerEvent, on: Follows): void {
  const id = e.pointerId;
  followed.get(id)?.();
  // What the finger pressed may be redrawn while it moves; without the capture it goes on as well as it can
  try { el.setPointerCapture(id); } catch { /* the browser no longer has this finger */ }
  const at = (m: PointerEvent): Pt => ({ x: m.clientX, y: m.clientY });
  const move = (m: PointerEvent) => { if (m.pointerId === id) on.move(id, at(m)); };
  const end = (m: PointerEvent) => {
    if (m.pointerId !== id) return;
    stop();
    if (m.type === 'pointerup') on.up(id, at(m), m.timeStamp);
    else on.cancel();
  };
  const stop = () => {
    followed.delete(id);
    window.removeEventListener('pointermove', move, true);
    window.removeEventListener('pointerup', end, true);
    window.removeEventListener('pointercancel', end, true);
  };
  followed.set(id, stop);
  // Before anything on the page can stop them
  window.addEventListener('pointermove', move, true);
  window.addEventListener('pointerup', end, true);
  window.addEventListener('pointercancel', end, true);
}

/** While `active`, a finger on `el` doesn't also scroll or zoom the page (Safari can miss `touch-action: none` over an SVG). */
export function keepPageStill(el: HTMLElement, active: () => boolean): () => void {
  const onMove = (e: TouchEvent) => { if (active() && e.cancelable) e.preventDefault(); };
  el.addEventListener('touchmove', onMove, { passive: false });
  return () => el.removeEventListener('touchmove', onMove);
}
