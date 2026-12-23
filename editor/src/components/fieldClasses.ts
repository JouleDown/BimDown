/**
 * One look for the fields of the properties panel and the panels in it (stair,
 * curtain wall, clashes): the label left, the value right, its unit after it.
 * Transparent until interaction, soft fill on hover, accent border on focus:
 * the panel stays calm at rest instead of a grid of grey boxes.
 */
export const FIELD_INPUT =
  'h-[22px] min-w-0 flex-1 rounded-md border border-transparent bg-transparent px-1.5 text-right text-2xs tabular-nums transition-colors hover:bg-[var(--bg-input)] focus-visible:border-primary focus-visible:bg-[var(--bg-input)]';
export const FIELD_SELECT = `${FIELD_INPUT} gap-0.5`;
export const FIELD_LABEL = 'w-[72px] shrink-0 truncate text-2xs text-muted-foreground';
export const FIELD_UNIT = 'w-6 shrink-0 select-none text-left text-2xs text-muted-foreground';
/** The bar over a group of fields. */
export const FIELD_GROUP = 'bg-foreground/[0.05] px-3 py-1.5 text-2xs font-semibold text-muted-foreground';
/** A small button of a panel. */
export const FIELD_BUTTON =
  'inline-flex h-7 shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap rounded-md border border-border/60 bg-transparent px-2 text-2xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:pointer-events-none disabled:opacity-40';
