import { useSyncExternalStore } from 'react';

/**
 * Whether the user works by finger right now: the kind of the last pointer
 * that pressed, or the device's main pointer before any press (and for a pen,
 * which comes with a touch screen but no keyboard). Hybrid laptops switch
 * between the two as the user does. Layout uses `pointer: coarse` in CSS.
 */
let last = '';
const listeners = new Set<() => void>();

if (typeof window !== 'undefined') {
  window.addEventListener('pointerdown', e => {
    if (e.pointerType === last) return;
    last = e.pointerType;
    for (const l of listeners) l();
  }, true);
}

export function isTouchInput(): boolean {
  if (last === 'touch') return true;
  if (last === 'mouse' || typeof window === 'undefined') return false;
  return window.matchMedia?.('(pointer: coarse)').matches ?? false;
}

function subscribe(fn: () => void) {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

export function useTouchInput(): boolean {
  return useSyncExternalStore(subscribe, isTouchInput, () => false);
}
