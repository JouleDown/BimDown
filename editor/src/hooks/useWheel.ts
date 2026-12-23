import { useEffect, useRef } from 'react';
import { createWheelReader, type WheelMove } from '../utils/wheelInput.ts';

/** Wheel, trackpad and pinch over a view (utils/wheelInput.ts); `x`, `y`: the pointer inside it. `ready`: `ref` has its element. */
export function useWheel(ref: React.RefObject<HTMLElement | null>, onMove: (move: WheelMove, x: number, y: number) => void, ready = true) {
  const latest = useRef(onMove);
  useEffect(() => { latest.current = onMove; });
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const read = createWheelReader();
    // Not passive: the page would scroll, or zoom with a pinch
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = el.getBoundingClientRect();
      latest.current(read(e), e.clientX - r.left, e.clientY - r.top);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [ref, ready]);
}

/** `cam` after a wheel move, zoomed around the pointer between `min` and `max`. */
export function moveCamera<C extends { x: number; y: number; zoom: number }>(cam: C, move: WheelMove, x: number, y: number, min: number, max: number): C {
  if (!('zoom' in move)) return { ...cam, x: cam.x - move.dx, y: cam.y - move.dy };
  const zoom = Math.max(min, Math.min(max, cam.zoom * move.zoom)), f = zoom / cam.zoom;
  return { ...cam, zoom, x: x - (x - cam.x) * f, y: y - (y - cam.y) * f };
}
