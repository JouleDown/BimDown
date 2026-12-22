import { useEffect } from 'react';

/** Keeps `--keyboard` at the height the on-screen keyboard covers, so the bars at the bottom can stay above it. */
export function useKeyboardInset(): void {
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const root = document.documentElement;
    const update = () => {
      // Pinch zoom also shrinks the visual viewport: only a full-scale one tells the keyboard
      const covered = vv.scale > 1.01 ? 0 : Math.max(0, window.innerHeight - vv.height - vv.offsetTop);
      root.style.setProperty('--keyboard', `${covered > 80 ? Math.round(covered) : 0}px`);
    };
    vv.addEventListener('resize', update);
    vv.addEventListener('scroll', update);
    return () => {
      vv.removeEventListener('resize', update);
      vv.removeEventListener('scroll', update);
      root.style.removeProperty('--keyboard');
    };
  }, []);
}
