import { useSyncExternalStore } from 'react';

const listeners = new Set<() => void>();
let observer: MutationObserver | null = null;

function subscribe(cb: () => void): () => void {
  listeners.add(cb);
  if (!observer) {
    observer = new MutationObserver(() => { for (const l of listeners) l(); });
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
  }
  return () => {
    listeners.delete(cb);
    if (listeners.size === 0) { observer?.disconnect(); observer = null; }
  };
}

/** The colour of a token (tokens.css) in the current theme, for what CSS can't colour: 3D and drawn textures. */
export function useToken(name: `--${string}`, fallback: string): string {
  const read = () => getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;
  return useSyncExternalStore(subscribe, read, () => fallback);
}
