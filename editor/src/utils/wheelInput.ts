/**
 * What a wheel event asks of a view, the same in 2D and 3D: a mouse wheel
 * zooms, two fingers on a trackpad pan, a pinch zooms, Shift + wheel pans
 * sideways. Zoom follows how far was scrolled.
 */
export type WheelMove = { zoom: number } | { dx: number; dy: number };

/** Pixels of wheel travel that double the zoom: a mouse notch (about 100 px) is 15 %. */
const PX_PER_DOUBLING = 500;
/** A pinch sends few pixels. */
const PINCH_PX_PER_DOUBLING = 100;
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
  return e => {
    if (e.timeStamp - last > SAME_SCROLL_MS) mouse = looksLikeMouse(e);
    last = e.timeStamp;
    const px = e.deltaMode === 0 ? 1 : LINE_PX;
    const dx = e.deltaX * px, dy = e.deltaY * px;
    // (a trackpad pinch arrives as Ctrl + wheel, too)
    if (e.ctrlKey || e.metaKey) return { zoom: 2 ** (-dy / (looksLikeMouse(e) ? PX_PER_DOUBLING : PINCH_PX_PER_DOUBLING)) };
    if (e.shiftKey) return { dx: dx || dy, dy: 0 };
    return mouse ? { zoom: 2 ** (-dy / PX_PER_DOUBLING) } : { dx, dy };
  };
}
