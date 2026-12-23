import { useSyncExternalStore } from 'react';

const KEY = 'bimdown:folded';
let saved: Record<string, boolean> | null = null;
const listeners = new Set<() => void>();
const subscribe = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };

function load(): Record<string, boolean> {
  if (!saved) try { saved = JSON.parse(localStorage.getItem(KEY) ?? '{}') ?? {}; } catch { saved = {}; }
  return saved!;
}

/** Whether a panel of the left column shows only its title: as it was left, else `byItself`. */
export function useFolded(id: string, byItself = false): [boolean, () => void] {
  const folded = useSyncExternalStore(subscribe, () => load()[id]) ?? byItself;
  return [folded, () => {
    saved = { ...load(), [id]: !folded };
    try { localStorage.setItem(KEY, JSON.stringify(saved)); } catch { /* private window */ }
    for (const fn of listeners) fn();
  }];
}
