import { useLayoutEffect, useState } from 'react';
import { TouchGesture, type TouchHost } from '../tools/touchGesture.ts';

/** What a view that only looks, selects and drags needs; it has no points to place. */
const NO_POINTS = { aim() {}, place() {}, cancelAim() {} };
const NO_DRAG = { dragStart() {}, drag() {}, dragEnd() {}, dragCancel() {} };

/** Runs a TouchGesture from an element's pointer events. The returned handler
 *  takes finger events and returns false for the rest (mouse, pen). */
export function useTouchGesture(part: Pick<TouchHost, 'press' | 'tap' | 'view'> & Partial<TouchHost>): (e: React.PointerEvent) => boolean {
  const host: TouchHost = { ...NO_POINTS, ...NO_DRAG, ...part };
  const [gesture] = useState(() => new TouchGesture(host));
  useLayoutEffect(() => { gesture.host = host; });
  return e => {
    if (e.pointerType !== 'touch') return false;
    const p = { x: e.clientX, y: e.clientY };
    if (e.type === 'pointerdown') {
      e.currentTarget.setPointerCapture(e.pointerId);
      gesture.down(e.pointerId, p, e.timeStamp);
    } else if (e.type === 'pointermove') gesture.move(e.pointerId, p);
    else if (e.type === 'pointerup') gesture.up(e.pointerId, p, e.timeStamp);
    else gesture.cancel();
    return true;
  };
}
