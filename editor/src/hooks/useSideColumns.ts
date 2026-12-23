import { useCallback, useEffect, useLayoutEffect, useState } from 'react';
import { columnsBesidePane, dragColumn, layoutColumns, loadColumns, saveColumns, COLUMN_WIDTH, type ColumnId } from '../utils/sideColumns.ts';

/** State of the right-hand columns: which are open, how wide, and what they leave of the window. */
export function useSideColumns(ref: React.RefObject<HTMLElement | null>, { narrow, hasSelection, persistent, closable, side, pane }: {
  /** Narrow windows and tablets: one column for both. */
  narrow: boolean; hasSelection: boolean;
  /** The properties keep their place while nothing is selected. */
  persistent: boolean;
  /** Read-only has no button to open them again: a panel closed elsewhere shows there. */
  closable: boolean;
  /** The host's panel is open. */
  side: boolean;
  /** An elevation is open beside the plan. */
  pane: boolean;
}) {
  const [saved, setSaved] = useState(loadColumns);
  const [width, setWidth] = useState(() => window.innerWidth);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => { if (el.clientWidth) setWidth(el.clientWidth); };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  useEffect(() => { saveColumns(saved); }, [saved]);

  const open = { properties: (saved.propertiesOpen || !closable) && (hasSelection || persistent), side };
  const asked = { width, stacked: narrow, open, widths: saved.widths };
  const input = pane ? columnsBesidePane(asked) : asked;
  const { stacked } = input;
  const layout = layoutColumns(input);
  const setPropertiesOpen = useCallback((propertiesOpen: boolean) => setSaved(s => ({ ...s, propertiesOpen })), []);
  /** A width asked for (null: the first one). A column that is closed keeps what it had. */
  const resize = (edge: ColumnId, w: number | null) => setSaved(s => {
    // Two that share one column have the side panel's width
    const id = stacked && open.side ? 'side' : edge;
    const next = dragColumn(id, w ?? COLUMN_WIDTH[id].default, input);
    const other = id === 'side' ? 'properties' : 'side';
    return { ...s, widths: { ...next, [other]: open[other] && !stacked ? next[other] : s.widths[other] } };
  });
  return { ...layout, stacked, width, open, wanted: saved.propertiesOpen, setPropertiesOpen, resize };
}
