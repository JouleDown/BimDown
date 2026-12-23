/**
 * What fingers do on a canvas (2D plan, 3D view, sheets). One rule for every
 * tool, because a finger has no hover and covers what it points at:
 *
 *   point — a drawing tool is active: pressing previews the point, dragging
 *           moves it, lifting places it. A tap places it where the finger
 *           touched, like a click; once the finger drags, the point rides
 *           LIFT_PX above it so it stays in sight.
 *   drag  — the press landed on something that follows the finger (a selected
 *           element, a box being pulled open).
 *   pan   — anything else.
 *
 * A second finger always pans and zooms. It takes back whatever the first one
 * had started, and nothing is placed until every finger has left the screen.
 */
export interface Pt { x: number; y: number }
export type TouchPress = 'point' | 'drag' | 'pan';

/** Travel (px) that turns a tap into a drag. */
export const SLOP_PX = 10;
/** How far above a dragging finger the point is. */
export const LIFT_PX = 52;
/** A press held longer than this isn't a tap that selects. */
const TAP_MS = 500;
/** Two taps this soon after each other, and this near (px), are a double tap. */
const DOUBLE_MS = 350, DOUBLE_PX = 24;

export interface TouchHost {
  /** What a finger pressed at `p` does. */
  press(p: Pt): TouchPress;
  /** Preview the point the finger is aiming at. */
  aim(p: Pt): void;
  /** Place the aimed point (finger lifted). */
  place(p: Pt): void;
  /** Take the preview back: nothing was placed. */
  cancelAim(): void;
  dragStart(p: Pt): void;
  drag(p: Pt): void;
  dragEnd(p: Pt): void;
  /** Undo the drag in progress. */
  dragCancel(): void;
  /** A tap that isn't placing a point. */
  tap(p: Pt): void;
  /** After the second of two taps on one spot. */
  doubleTap?(p: Pt): void;
  /** Move the view by (dx, dy) px, then scale it by `zoom` around `mid`. */
  view(dx: number, dy: number, zoom: number, mid: Pt): void;
}

const mid = (a: Pt, b: Pt): Pt => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
const dist = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y);

export class TouchGesture {
  host: TouchHost;
  private fingers = new Map<number, Pt>();
  private mode: TouchPress | 'pinch' | 'done' = 'done';
  private start: Pt = { x: 0, y: 0 };
  private startedAt = 0;
  private moved = false;
  private lastTap: { p: Pt; at: number } | null = null;

  constructor(host: TouchHost) {
    this.host = host;
  }

  get active(): boolean {
    return this.fingers.size > 0;
  }

  down(id: number, p: Pt, time: number): void {
    // A finger whose lift was never reported (its target left the page) is gone by now
    if (this.fingers.has(id)) this.cancel();
    this.fingers.set(id, p);
    if (this.fingers.size === 1) {
      this.start = p;
      this.startedAt = time;
      this.moved = false;
      this.mode = this.host.press(p);
      if (this.mode === 'point') this.host.aim(p);
    } else if (this.fingers.size === 2) {
      this.takeBack();
      this.mode = 'pinch';
    }
  }

  move(id: number, p: Pt): void {
    const prev = this.fingers.get(id);
    if (!prev) return;
    if (this.mode === 'pinch') {
      const [a0, b0] = this.fingers.values();
      this.fingers.set(id, p);
      const [a1, b1] = this.fingers.values();
      const from = mid(a0, b0), to = mid(a1, b1), d0 = dist(a0, b0);
      this.host.view(to.x - from.x, to.y - from.y, d0 > 0 ? dist(a1, b1) / d0 : 1, to);
      return;
    }
    this.fingers.set(id, p);
    if (!this.moved) {
      if (dist(p, this.start) < SLOP_PX) return;
      this.moved = true;
      if (this.mode === 'drag') this.host.dragStart(this.start);
      // The view starts moving from here, without jumping by the slop
      if (this.mode === 'pan') return;
    }
    if (this.mode === 'point') this.host.aim(this.target(p));
    else if (this.mode === 'drag') this.host.drag(p);
    else if (this.mode === 'pan') this.host.view(p.x - prev.x, p.y - prev.y, 1, p);
  }

  up(id: number, p: Pt, time: number): void {
    if (!this.fingers.delete(id)) return;
    if (this.fingers.size > 0) {
      // Down to one finger: it keeps moving the view, but no longer taps or places
      this.mode = this.fingers.size === 1 ? 'pan' : 'pinch';
      this.moved = true;
      return;
    }
    const mode = this.mode;
    this.mode = 'done';
    if (mode === 'point') this.host.place(this.target(p));
    else if (mode === 'drag' && this.moved) this.host.dragEnd(p);
    else if ((mode === 'drag' || mode === 'pan') && !this.moved && time - this.startedAt < TAP_MS) {
      const last = this.lastTap, again = !!last && time - last.at < DOUBLE_MS && dist(last.p, this.start) < DOUBLE_PX;
      this.lastTap = again ? null : { p: this.start, at: time };
      this.host.tap(this.start);
      if (again) this.host.doubleTap?.(this.start);
    }
  }

  /** The browser took the touch away, or a long press opened a menu. */
  cancel(): void {
    this.takeBack();
    this.fingers.clear();
    this.mode = 'done';
  }

  /** Where the point is for a finger at `p`: under a tap, above a drag. */
  private target(p: Pt): Pt {
    return this.moved ? { x: p.x, y: p.y - LIFT_PX } : this.start;
  }

  private takeBack(): void {
    if (this.mode === 'point') this.host.cancelAim();
    else if (this.mode === 'drag' && this.moved) this.host.dragCancel();
  }
}
