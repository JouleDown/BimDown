import type { ReactNode } from 'react';
import { ChevronRight } from 'lucide-react';
import { cn } from '../lib/utils';

/** A button in the title row of a panel. */
export const HEAD_BUTTON = 'flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-md border-none bg-transparent text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:opacity-40';

/** The title row of a panel in the left column: a click on the title folds the panel away and opens it again. */
export default function PanelHead({ title, folded, onToggle, children }: { title: string; folded: boolean; onToggle: () => void; children?: ReactNode }) {
  return (
    <div className={cn('group/head flex shrink-0 items-center gap-0.5 pl-1.5 pr-2.5 pt-1.5', folded ? 'pb-1.5' : 'pb-0')}>
      <button type="button" aria-expanded={!folded} onClick={onToggle}
        className="flex h-7 min-w-0 flex-1 cursor-pointer items-center gap-0.5 rounded-md border-none bg-transparent p-0 text-left text-2xs font-semibold text-muted-foreground hover:text-foreground">
        {/* Seen on the way there, and while the panel is folded: at rest the titles line up as before */}
        <ChevronRight size={10} aria-hidden className={cn('shrink-0 transition-transform', !folded && 'rotate-90 opacity-0 group-hover/head:opacity-100 pointer-coarse:opacity-100')} />
        <span className="truncate">{title}</span>
      </button>
      {children}
    </div>
  );
}
