import { useEffect, useRef } from 'react';
import { CANVAS_OVERLAY_ATTR, insetsFromRects, usableInsets } from './fitView.ts';

/** What lies over the canvas, on screen. */
export interface Room { box: DOMRectReadOnly; covers: { side: string; rect: DOMRectReadOnly }[] }
interface Spot { x: number; y: number }

/** From what lies over the canvas and from its edge, px. */
const MARGIN = 8;

/**
 * The first of `spots` (the top left corner, on screen) where a label `w` by
 * `h` lies clear of the panels and bars; with none, the first one moved into
 * the free part of the canvas.
 */
export function freeSpot({ box, covers }: Room, w: number, h: number, spots: Spot[]): Spot {
  const clear = ({ x, y }: Spot) => x >= box.left + MARGIN && x + w <= box.right - MARGIN && y >= box.top + MARGIN && y + h <= box.bottom - MARGIN
    && covers.every(({ rect: r }) => x + w + MARGIN <= r.left || x - MARGIN >= r.right || y + h + MARGIN <= r.top || y - MARGIN >= r.bottom);
  const free = spots.find(clear);
  if (free) return free;
  const i = insetsIn({ box, covers });
  const into = (v: number, size: number, lo: number, hi: number) => Math.max(lo + MARGIN, Math.min(v, hi - MARGIN - size));
  return { x: into(spots[0].x, w, box.left + i.left, box.right - i.right), y: into(spots[0].y, h, box.top + i.top, box.bottom - i.bottom) };
}

const insetsIn = ({ box, covers }: Room) => usableInsets(insetsFromRects(box, covers), { w: box.width, h: box.height });

/** The widest a label can be. */
export const freeWidth = (room: Room): number => {
  const i = insetsIn(room);
  return room.box.width - i.left - i.right - 2 * MARGIN;
};

/** Is this point (on screen) on the canvas, be it under a panel? */
export const onCanvas = ({ box }: Room, { x, y }: Spot): boolean => x >= box.left && x <= box.right && y >= box.top && y <= box.bottom;

/** `data-over-canvas`: a hint or an open list, to keep clear of though the view is not fitted beside it. */
const overlays = () => [...document.querySelectorAll<HTMLElement>(`[${CANVAS_OVERLAY_ATTR}]:not([aria-hidden]), [data-over-canvas], [data-bar], [data-site-actions]`)];

export function roomOf(canvas: Element): Room {
  const box = canvas.getBoundingClientRect(), middle = (box.top + box.bottom) / 2;
  // A hint is by the bars at the top, or by those at the bottom (by touch)
  const sideOf = (el: HTMLElement, rect: DOMRectReadOnly) => el.getAttribute(CANVAS_OVERLAY_ATTR) ?? (rect.bottom < middle ? 'top' : 'bottom');
  return {
    box,
    covers: overlays().map(el => { const rect = el.getBoundingClientRect(); return { side: sideOf(el, rect), rect }; }).filter(c => c.rect.width > 0 && c.rect.height > 0),
  };
}

/** Calls back when a panel or bar over the canvas opens, closes or changes size. */
export function onRoomChange(changed: () => void): () => void {
  if (typeof ResizeObserver === 'undefined') return () => {};
  const sizes = new ResizeObserver(changed);
  const watch = () => { sizes.disconnect(); for (const el of overlays()) sizes.observe(el); };
  watch();
  // The shell writes the room its columns leave into its style
  const shell = document.querySelector('[style*="--free-right"]');
  const columns = new MutationObserver(() => { watch(); changed(); });
  if (shell) columns.observe(shell, { attributes: true, attributeFilter: ['style'] });
  return () => { sizes.disconnect(); columns.disconnect(); };
}

export function useRoomChange(changed: () => void): void {
  const latest = useRef(changed);
  useEffect(() => { latest.current = changed; });
  useEffect(() => onRoomChange(() => latest.current()), []);
}
