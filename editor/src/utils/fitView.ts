import type { ViewTransform } from '../state/editorTypes.ts';

/** A rectangle in SVG user units (the plan's y is already flipped). */
export interface Box { x: number; y: number; w: number; h: number }
export interface Size { w: number; h: number }
export interface Insets { top: number; right: number; bottom: number; left: number }

export const NO_INSETS: Insets = { top: 0, right: 0, bottom: 0, left: 0 };

/** Panels floating over the canvas mark themselves with `data-canvas-overlay="<side>"`. */
export const CANVAS_OVERLAY_ATTR = 'data-canvas-overlay';

/** An elevation beside the 3D view opened or closed: its picture moves to the middle of the room there is. */
export const ROOM_3D_EVENT = 'bimdown:room-3d';

/** Low enough to see a whole site plan from a small model's view. */
export const MIN_SCALE = 0.002;
export const MAX_SCALE = 100;

/**
 * The SVG fills the container with the default `xMidYMid meet`: the viewBox is
 * scaled by `s` and centered. The canvas transform (translate + scale, origin
 * 0 0) is applied on top of that.
 */
function viewBoxMapping(viewBox: Box, size: Size) {
  const s = Math.min(size.w / viewBox.w, size.h / viewBox.h);
  return { s, ox: (size.w - viewBox.w * s) / 2, oy: (size.h - viewBox.h * s) / 2 };
}

/** Insets that leave next to nothing on an axis (a sheet over a phone's canvas) do not count on it. */
export function usableInsets(insets: Insets, size: Size): Insets {
  let { left, right, top, bottom } = insets;
  if (size.w - left - right < Math.min(size.w * 0.35, 140)) left = right = 0;
  if (size.h - top - bottom < Math.min(size.h * 0.35, 140)) top = bottom = 0;
  return { left, right, top, bottom };
}

/** `t` at another scale (kept in range), the point `x`, `y` of the canvas staying where it is. */
export function zoomAbout(t: ViewTransform, scale: number, x: number, y: number): ViewTransform {
  const next = Math.min(Math.max(scale, MIN_SCALE), MAX_SCALE), ratio = next / t.scale;
  return { scale: next, x: x - (x - t.x) * ratio, y: y - (y - t.y) * ratio };
}

/** Pixels a real metre takes at 1:1 (a CSS pixel is 1/96 inch, whatever the screen makes of it). */
const PX_PER_M_REAL = 96 / 0.0254;
/** The plan's scale on screen: 1:n with `pxPerM` pixels to the metre. Works both ways. */
export const screenScale = (pxPerM: number): number => PX_PER_M_REAL / pxPerM;
/** As it is shown: two figures, for it is about right on any one screen. */
export const roundScale = (n: number): number => Number(n.toPrecision(2));
/** Offered in the view bar. */
export const SCREEN_SCALES = [20, 50, 100, 200, 500];

/**
 * Transform that fits `content` (SVG units) inside the part of the canvas not
 * covered by `insets`, leaving `padding` px around it.
 */
export function fitTransform(content: Box, viewBox: Box, size: Size, insets: Insets = NO_INSETS, padding = 24): ViewTransform {
  const { left, right, top, bottom } = usableInsets(insets, size);
  const availW = Math.max(size.w - left - right - padding * 2, 1);
  const availH = Math.max(size.h - top - bottom - padding * 2, 1);

  const { s, ox, oy } = viewBoxMapping(viewBox, size);
  const scale = Math.min(Math.max(
    Math.min(availW / (Math.max(content.w, 1e-6) * s), availH / (Math.max(content.h, 1e-6) * s)),
    MIN_SCALE), MAX_SCALE);

  // Content center in the SVG element's local pixels, placed at the center of the free area
  const px = ox + (content.x + content.w / 2 - viewBox.x) * s;
  const py = oy + (content.y + content.h / 2 - viewBox.y) * s;
  return {
    x: left + (size.w - left - right) / 2 - px * scale,
    y: top + (size.h - top - bottom) / 2 - py * scale,
    scale,
  };
}

/**
 * The viewBox follows the model's extent, so it changes when content is added
 * from outside (an AI agent writing files). Return the transform that keeps
 * everything on screen exactly where it was under the old viewBox, or in a
 * canvas of another size (its top left corner stays).
 */
export function keepInPlace(t: ViewTransform, from: Box, to: Box, size: Size, toSize: Size = size): ViewTransform {
  const a = viewBoxMapping(from, size);
  const b = viewBoxMapping(to, toSize);
  const scale = (t.scale * a.s) / b.s;
  return {
    x: t.x + t.scale * (a.ox - from.x * a.s) - scale * (b.ox - to.x * b.s),
    y: t.y + t.scale * (a.oy - from.y * a.s) - scale * (b.oy - to.y * b.s),
    scale,
  };
}

/** Window event asking the plan to move until `{ minX, minY, maxX, maxY }` shows; it keeps its zoom. */
export const REVEAL_EVENT = 'bimdown:reveal';

/**
 * The view moved, at the same zoom, so that `content` (SVG units) is in the
 * middle of the free part of the canvas; null when it already shows there: all
 * of it, or its middle when it is larger than the canvas.
 */
export function revealTransform(content: Box, t: ViewTransform, viewBox: Box, size: Size, insets: Insets = NO_INSETS): ViewTransform | null {
  const { s, ox, oy } = viewBoxMapping(viewBox, size);
  const k = t.scale * s;
  const x = t.x + t.scale * ox + (content.x - viewBox.x) * k, y = t.y + t.scale * oy + (content.y - viewBox.y) * k;
  const shows = (from: number, len: number, lo: number, hi: number) =>
    (len <= hi - lo ? from >= lo - 1 && from + len <= hi + 1 : from + len / 2 >= lo && from + len / 2 <= hi);
  const right = size.w - insets.right, bottom = size.h - insets.bottom;
  if (shows(x, content.w * k, insets.left, right) && shows(y, content.h * k, insets.top, bottom)) return null;
  return {
    ...t,
    x: t.x + (insets.left + right) / 2 - (x + content.w * k / 2),
    y: t.y + (insets.top + bottom) / 2 - (y + content.h * k / 2),
  };
}

/** Does any of `content` (SVG units) show on the canvas? */
export function boxInView(content: Box, t: ViewTransform, viewBox: Box, size: Size): boolean {
  const { s, ox, oy } = viewBoxMapping(viewBox, size);
  const x = t.x + t.scale * (ox + (content.x - viewBox.x) * s), y = t.y + t.scale * (oy + (content.y - viewBox.y) * s);
  return x < size.w && y < size.h && x + content.w * s * t.scale > 0 && y + content.h * s * t.scale > 0;
}

/** Smallest box around both. */
export function unionBox(a: Box | null, b: Box | null): Box | null {
  if (!a || !b) return a ?? b;
  const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y);
  return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y };
}

export function sameBox(a: Box, b: Box): boolean {
  return a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h;
}

/**
 * When to fit the plan automatically:
 *  - the plan is shown for the first time (project open);
 *  - the floor is switched, unless the new one is empty (a level just added) or
 *    the user has zoomed or drawn and it is in view: then it keeps the view, so
 *    the floors line up;
 *  - an empty level gets its first content (e.g. the AI builds into a blank
 *    project) — only if the user hasn't panned/zoomed or edited since.
 * Never otherwise, so the view doesn't jump under the user.
 */
export function shouldAutoFit(
  prev: { level: string | null; hadContent: boolean },
  next: { level: string; hasContent: boolean; userMoved: boolean; userEdited: boolean; projectEdited: boolean; inView: () => boolean },
): boolean {
  if (prev.level === null) return true;
  if (next.level !== prev.level) return next.hasContent && !((next.userMoved || next.projectEdited) && next.inView());
  return next.hasContent && !prev.hadContent && !next.userMoved && !next.userEdited;
}

/** How far panels on each side reach into the container. */
export function insetsFromRects(container: DOMRectReadOnly, overlays: { side: string; rect: DOMRectReadOnly }[]): Insets {
  const out = { ...NO_INSETS };
  for (const { side, rect } of overlays) {
    if (rect.width === 0 || rect.height === 0) continue;
    if (rect.right <= container.left || rect.left >= container.right || rect.bottom <= container.top || rect.top >= container.bottom) continue;
    if (side === 'left') out.left = Math.max(out.left, rect.right - container.left);
    else if (side === 'right') out.right = Math.max(out.right, container.right - rect.left);
    else if (side === 'top') out.top = Math.max(out.top, rect.bottom - container.top);
    else if (side === 'bottom') out.bottom = Math.max(out.bottom, container.bottom - rect.top);
  }
  return out;
}

/** Insets from the overlay panels currently in the page. */
export function measureOverlayInsets(container: HTMLElement): Insets {
  const overlays = Array.from(document.querySelectorAll<HTMLElement>(`[${CANVAS_OVERLAY_ATTR}]`), el => ({
    side: el.getAttribute(CANVAS_OVERLAY_ATTR) ?? '',
    rect: el.getBoundingClientRect(),
  }));
  return insetsFromRects(container.getBoundingClientRect(), overlays);
}
