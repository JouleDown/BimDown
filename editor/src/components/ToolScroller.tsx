import { useCallback, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { cn } from '../lib/utils';

/**
 * A row of buttons that scrolls when the window is too narrow for all of them
 * (the tools of the bottom toolbar, the schedule tabs). An arrow at an
 * edge means there is more that way.
 */
export default function ToolScroller({ children, className }: { children: ReactNode; className?: string }) {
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

  // A tool started from the keyboard may be scrolled away: bring the pressed button in, clear of the arrows
  const pressed = useRef<Element | null>(null);
  useLayoutEffect(() => {
    const el = ref.current, on = el?.querySelector('[aria-pressed="true"]') ?? null;
    if (on === pressed.current) return;
    pressed.current = on;
    if (!el || !on) return;
    const box = el.getBoundingClientRect(), b = on.getBoundingClientRect(), edge = 36;
    const by = b.left < box.left + edge ? b.left - box.left - edge : b.right > box.right - edge ? b.right - box.right + edge : 0;
    if (by) el.scrollBy({ left: by, behavior: 'smooth' });
  });

  const arrow = (side: 'left' | 'right') => more[side] && (
    <button
      type="button"
      className={cn(
        'absolute inset-y-0 z-10 flex w-9 cursor-pointer items-center border-none text-foreground phone:w-6',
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
    <div className={cn('relative min-w-0', className)}>
      {arrow('left')}
      <div ref={ref} onScroll={measure} className="flex items-center gap-0.5 overflow-x-auto overscroll-x-contain [scrollbar-width:none] [&>*]:shrink-0">
        {children}
      </div>
      {arrow('right')}
    </div>
  );
}
