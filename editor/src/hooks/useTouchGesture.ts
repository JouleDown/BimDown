import { useEffect, useLayoutEffect, useState } from 'react';
import { TouchGesture, type TouchHost } from '../tools/touchGesture.ts';
import { followFinger, keepPageStill } from '../tools/followFinger.ts';

/** What a view that only looks, selects and drags needs; it has no points to place. */
const NO_POINTS = { aim() {}, place() {}, cancelAim() {} };
const NO_DRAG = { dragStart() {}, drag() {}, dragEnd() {}, dragCancel() {} };

/** Runs a TouchGesture from an element's pointer events. The returned handler
 *  takes finger events and returns false for the rest (mouse, pen). `ref`: that element. */
export function useTouchGesture(ref: React.RefObject<HTMLElement | null>, part: Pick<TouchHost, 'press' | 'tap' | 'view'> & Partial<TouchHost>): (e: React.PointerEvent) => boolean {
  const host: TouchHost = { ...NO_POINTS, ...NO_DRAG, ...part };
  const [gesture] = useState(() => new TouchGesture(host));
  useLayoutEffect(() => { gesture.host = host; });
  useEffect(() => (ref.current ? keepPageStill(ref.current, () => gesture.active) : undefined), [ref, gesture]);
  return e => {
    if (e.pointerType !== 'touch') return false;
    if (e.type === 'pointerdown') {
      gesture.down(e.pointerId, { x: e.clientX, y: e.clientY }, e.timeStamp);
      followFinger(e.currentTarget, e.nativeEvent, gesture);
    }
    return true;
  };
}
