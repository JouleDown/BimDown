import { useCallback, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { cn } from '../lib/utils';

/**
 * The part of the bottom toolbar that scrolls when the window is too narrow
 * for every tool. An arrow at an edge means there is more that way. Below md
 * the whole toolbar scrolls instead (FloatingToolbar) and this box is not laid out.
 */
export default function ToolScroller({ children }: { children: ReactNode }) {
  const { t } = useTranslation();
  const ref = useRef<HTMLDivElement>(null);
  const [more, setMore] = useState({ left: false, right: false });

  const measure = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    const left = el.scrollLeft > 1;
    const right = el.scrollLeft + el.clientWidth < el.scrollWidth - 1;
    setMore(prev => (prev.left === left && prev.right === right ? prev : { left, right }));
  }, []);

  // After every render too: the tools change with the discipline and view
  useLayoutEffect(measure);
  useLayoutEffect(() => {
    const ro = new ResizeObserver(measure);
    if (ref.current) ro.observe(ref.current);
    return () => ro.disconnect();
  }, [measure]);

  const arrow = (side: 'left' | 'right') => more[side] && (
    <button
      type="button"
      className={cn(
        'absolute inset-y-0 z-10 flex w-9 cursor-pointer items-center border-none text-foreground max-md:hidden',
        side === 'left'
          ? 'left-0 justify-start bg-linear-to-r from-[var(--glass-bg)] from-55% to-transparent'
          : 'right-0 justify-end bg-linear-to-l from-[var(--glass-bg)] from-55% to-transparent',
      )}
      onClick={() => ref.current?.scrollBy({ left: (side === 'left' ? -0.7 : 0.7) * ref.current.clientWidth, behavior: 'smooth' })}
      aria-label={t(side === 'left' ? 'toolbar.moreLeft' : 'toolbar.moreRight')}
      title={t(side === 'left' ? 'toolbar.moreLeft' : 'toolbar.moreRight')}
      data-testid={`toolbar-more-${side}`}
    >
      <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
        <path d={side === 'left' ? 'M10 3L5 8l5 5' : 'M6 3l5 5-5 5'} />
      </svg>
    </button>
  );

  return (
    <div className="relative min-w-0 max-md:contents">
      {arrow('left')}
      <div ref={ref} onScroll={measure} className="flex items-center gap-0.5 overflow-x-auto [scrollbar-width:none] [&>*]:shrink-0 max-md:contents">
        {children}
      </div>
      {arrow('right')}
    </div>
  );
}
