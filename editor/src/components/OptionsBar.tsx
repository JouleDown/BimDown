/**
 * The settings of the tool in use, one row over the tool bar: the tool, what
 * people change most while drawing, a button with the rest, and the way out.
 * What the plan has no room for goes behind that button too, so the bar has
 * one height for every tool and window. By touch all of it is in one row that
 * scrolls sideways.
 */
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { SlidersHorizontal, X } from 'lucide-react';
import { useEditorDispatch, useEditorState } from '../state/EditorContext.tsx';
import { hasStarted, leaveTool } from '../tools/drawingControl.ts';
import { useTouchInput } from '../hooks/useTouchInput.ts';
import { useDisplayUnit } from '../utils/displayUnit.ts';
import { getProjectUnits } from '../utils/units.ts';
import { Button } from './ui/button';
import { Label } from './ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger } from './ui/select';
import { ROW_GAP, fitRow, inTheWay } from './optionsRow.ts';
import { cn } from '../lib/utils.ts';

export type Place = 'row' | 'more';

export interface BarItem {
  id: string;
  /** Its name behind the "more" button, and in the tooltip. */
  label: string;
  /** What the row writes before it; nothing where the control says it itself. */
  short?: string;
  unit?: string;
  /** Says its unit in the row too. */
  unitInRow?: boolean;
  /** In the row when there is room, else behind the button. */
  row?: boolean;
  /** Not as the tool starts with. */
  changed?: boolean;
  /** Gives way where the row is tight, from `wide` to `min`, px. */
  gives?: { min: number; wide: number };
  control: (place: Place) => ReactNode;
}

/** Values in the bar: a box takes five digits. */
export const BOX = 'h-7 rounded-md border-input bg-transparent px-2 text-xs tabular-nums focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50';
export const boxClass = (place: Place, width = 'w-14') => cn(BOX, 'px-1.5 text-right', place === 'more' ? 'w-24' : width);

/** A list in the bar: in the row as wide as its longest text, so that a choice moves nothing. */
export function BarSelect({ place, value, options, onChange, testId, title, icon }: {
  place: Place; value: string; options: { value: string; label: string; icon?: ReactNode }[]; onChange: (v: string) => void; testId?: string; title?: string;
  /** Only the icons in the row. */
  icon?: boolean;
}) {
  const { t } = useTranslation();
  // A yes or no nobody set is a no
  const now = options.find(o => o.value === value) ?? (value ? undefined : options.find(o => o.value === 'false'));
  const text = icon && place === 'row' && now?.icon ? now.icon : (now?.label ?? value) || t('option.None');
  return (
    <Select value={value} onValueChange={v => { if (v) onChange(String(v)); }}>
      <SelectTrigger size="sm" data-testid={testId} title={place === 'row' ? [title, now?.label].filter(Boolean).join(': ') : now?.label} aria-label={title}
        className={cn(BOX, 'gap-1 pr-1.5', place === 'more' && 'w-full')}>
        <span className="grid min-w-0 max-w-32 justify-items-start text-left">
          <span className="col-start-1 row-start-1 max-w-full truncate">{text}</span>
          {place === 'row' && !icon && options.map(o => <span key={o.value} aria-hidden className="invisible col-start-1 row-start-1 h-0 max-w-full truncate">{o.label}</span>)}
        </span>
      </SelectTrigger>
      <SelectContent>
        {options.map(o => <SelectItem key={o.value} value={o.value}><span className="flex items-center gap-2">{o.icon}{o.label}</span></SelectItem>)}
      </SelectContent>
    </Select>
  );
}

/** One of a few, side by side, as icons or short words. */
export function BarChoice({ value, options, onChange, label }: {
  value: string; options: { value: string; label: string; icon?: ReactNode; testId?: string }[]; onChange: (v: string) => void; label: string;
}) {
  return (
    <div className="flex items-center gap-0.5" role="radiogroup" aria-label={label}>
      {options.map(o => (
        <button key={o.value} type="button" role="radio" aria-checked={value === o.value} data-testid={o.testId} data-choice={o.value} title={o.icon ? o.label : undefined}
          className={cn('flex h-7 min-w-7 cursor-pointer items-center justify-center rounded-md border-none text-xs transition-colors', !o.icon && 'px-2', value === o.value ? ON : OFF)}
          onClick={() => onChange(o.value)}>{o.icon ?? o.label}</button>
      ))}
    </div>
  );
}
const ON = 'bg-[var(--accent-dim)] text-primary', OFF = 'bg-transparent text-muted-foreground hover:bg-accent hover:text-foreground';

/** On or off. */
export function BarToggle({ on, onChange, label, title, testId }: { on: boolean; onChange: (on: boolean) => void; label: string; title?: string; testId?: string }) {
  return (
    <button type="button" aria-pressed={on} title={title} data-testid={testId} onClick={() => onChange(!on)}
      className={cn('flex h-7 cursor-pointer items-center rounded-md border-none px-2 text-xs transition-colors', on ? ON : OFF)}>{label}</button>
  );
}

/** A switch behind the "more" button, a word in the row. */
export const switchItem = (id: string, label: string, on: boolean, onChange: (on: boolean) => void, rest: Partial<BarItem> & { title?: string } = {}): BarItem => ({
  id, label, ...rest,
  control: place => place === 'row'
    ? <BarToggle on={on} onChange={onChange} label={label} title={rest.title} testId={id} />
    : <input type="checkbox" className="size-4 cursor-pointer accent-[var(--color-accent)]" checked={on} title={rest.title} aria-label={label} data-testid={id} onChange={e => onChange(e.target.checked)} />,
});

interface OptionsBarProps { tool: string; name?: string; icon?: ReactNode; items: BarItem[]; testId?: string; children?: ReactNode }

/** The tool's own name among what is measured. */
const TOOL = '__tool';

/** Measured afresh for another tool, language or unit; its list is closed again. */
export default function OptionsBar(props: OptionsBarProps) {
  const { i18n } = useTranslation();
  const unit = useDisplayUnit(getProjectUnits(useEditorState()));
  return <Bar key={`${props.tool} ${i18n.language} ${unit}`} {...props} />;
}

function Bar({ name, icon, items, testId, children }: OptionsBarProps) {
  const { t } = useTranslation();
  const state = useEditorState();
  const dispatch = useEditorDispatch();
  const touch = useTouchInput();
  const bar = useRef<HTMLDivElement>(null), probe = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [widths, setWidths] = useState<Record<string, number>>({});
  const [free, setFree] = useState(0);

  const wanted = items.filter(i => i.row), rest = items.filter(i => !i.row);
  // Everything is in the row until its widths are known (before the first paint)
  const known = free > 0 && [...wanted.map(i => i.id), TOOL].every(id => id in widths);
  const fit = touch || !known ? { count: wanted.length, name: true } : fitRow({
    widths: wanted.map(i => i.gives?.min ?? widths[i.id]), free, hasMore: rest.length > 0, more: 28,
    // The name only where nothing gives way for it
    name: widths[TOOL] + wanted.reduce((sum, i) => sum + (i.gives ? i.gives.wide - i.gives.min : 0), 0),
    // Padding and border, the icon, the way out
    fixed: 14 + (icon ? 20 + ROW_GAP : 0) + 28,
  });
  const inRow = touch ? [...wanted, ...rest] : wanted.slice(0, fit.count);
  const inMore = touch ? [] : [...wanted.slice(fit.count).filter(i => i.id !== 'snap'), ...rest, ...wanted.slice(fit.count).filter(i => i.id === 'snap')];

  useLayoutEffect(() => {
    const next: Record<string, number> = {};
    for (const el of bar.current!.querySelectorAll<HTMLElement>('[data-bar-item]')) {
      const id = el.dataset.barItem!;
      // (one that gives way is only as wide as there is room: its widths are given)
      if (el.offsetWidth !== widths[id] && !(id in widths && items.find(i => i.id === id)?.gives)) next[id] = el.offsetWidth;
    }
    if (Object.keys(next).length) setWidths(w => ({ ...w, ...next }));
  });

  useLayoutEffect(() => {
    // Asked each time: a window made wider takes the bar out of the dock
    const measure = () => setFree((bar.current!.closest('.dock') ?? probe.current!).clientWidth);
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const seen = new ResizeObserver(measure);
    seen.observe(probe.current!);
    seen.observe(bar.current!.parentElement!);
    return () => seen.disconnect();
  }, []);

  useStepsBack(bar, hasStarted(state));

  /** A click leaves the keyboard with the plan: Enter and Space are not for the button. */
  const giveBack = (e: React.MouseEvent) => {
    const el = document.activeElement;
    if (e.detail > 0 && el instanceof HTMLElement && bar.current!.contains(el) && el.matches('button:not([data-slot=select-trigger]), input[type=checkbox]')) el.blur();
  };
  const more = t('drawing.more');
  return (
    <>
      <div ref={probe} aria-hidden className="pointer-events-none invisible absolute mid-free h-0" style={{ width: '100%' }} />
      <div ref={bar} data-testid={testId} data-dock data-touch={touch || undefined} data-canvas-overlay="bottom" onPointerDown={e => e.stopPropagation()} onClick={giveBack}
        className="options-bar absolute bottom-[80px] mid-free z-30 flex h-10 -translate-x-1/2 items-center gap-1 whitespace-nowrap glass-panel rounded-xl border border-border px-1.5 shadow-[var(--shadow-panel)]">
        {icon && <span className="flex size-5 shrink-0 items-center justify-center text-foreground" title={name}>{icon}</span>}
        {name && fit.name && <span data-bar-item={TOOL} className="shrink-0 text-2xs font-semibold text-foreground select-none">{name}</span>}
        {!name && <span data-bar-item={TOOL} hidden />}
        {inRow.map(i => (
          <div key={i.id} data-bar-item={i.id} title={i.unit ? `${i.label} (${i.unit})` : i.label} style={i.gives && !touch ? { minWidth: i.gives.min } : undefined}
            className={cn('flex items-center gap-1', i.gives && !touch ? 'shrink' : 'shrink-0')}>
            {i.short && <Label className="text-2xs text-muted-foreground">{i.short}</Label>}
            {i.control('row')}
            {i.unit && i.unitInRow && <span className="text-2xs text-muted-foreground select-none">{i.unit}</span>}
          </div>
        ))}
        {inMore.length > 0 && (
          <Button variant="ghost" size="icon-xs" data-testid="options-more" aria-expanded={open} aria-label={more}
            title={inMore.some(i => i.changed) ? `${more} · ${t('drawing.moreChanged')}` : more}
            className={cn('relative size-7 shrink-0', open ? 'bg-accent text-foreground' : 'text-muted-foreground')} onClick={() => setOpen(o => !o)}>
            <SlidersHorizontal className="size-3.5" />
            {inMore.some(i => i.changed) && <span data-testid="options-changed" className="absolute top-0.5 right-0.5 size-1.5 rounded-full bg-primary" />}
          </Button>
        )}
        <Button variant="ghost" size="icon-xs" className="size-7 shrink-0 text-muted-foreground pointer-coarse:hidden" onClick={() => leaveTool(dispatch)}
          title={`${t('touch.cancel')} (Esc)`} aria-label={t('touch.cancel')} data-testid="options-leave"><X className="size-3.5" /></Button>
        {open && inMore.length > 0 && (
          // Not a popover: it stays while drawing goes on, and the keys stay with the plan
          <div data-testid="options-list" data-over-canvas role="group" aria-label={more}
            className="absolute right-0 bottom-full mb-1.5 flex max-h-[min(26rem,calc(100dvh-220px))] w-72 max-w-[calc(100vw-24px)] flex-col gap-1 overflow-y-auto glass-panel rounded-xl border border-border p-2 shadow-[var(--shadow-panel)]">
            {inMore.map(i => (
              <div key={i.id} className="flex min-h-7 items-center gap-2">
                <Label className="w-24 shrink-0 text-2xs text-muted-foreground"><span className="truncate" title={i.label}>{i.label}</span></Label>
                <div className="flex min-w-0 flex-1 items-center gap-1">{i.control('more')}{i.unit && <span className="shrink-0 text-2xs text-muted-foreground select-none">{i.unit}</span>}</div>
                <span className={cn('size-1.5 shrink-0 rounded-full', i.changed && 'bg-primary')} title={i.changed ? t('drawing.moreChanged') : undefined} />
              </div>
            ))}
          </div>
        )}
        {children}
      </div>
    </>
  );
}

/** Over the plan and close to the bar, or drawing under it: the bar fades, so that what lies there shows. On the bar it is all there. */
function useStepsBack(bar: React.RefObject<HTMLDivElement | null>, drawing: boolean) {
  const from = useRef<{ x: number; y: number } | null>(null);
  useEffect(() => { if (!drawing) from.current = null; }, [drawing]);
  useEffect(() => {
    const onPlan = (e: Event) => !!(e.target as Element | null)?.closest?.('.canvas');
    const move = (e: PointerEvent) => {
      const el = bar.current;
      if (!el || e.pointerType === 'touch') return;
      const at = { x: e.clientX, y: e.clientY };
      const back = onPlan(e) && [el, ...el.querySelectorAll('[data-testid=options-list]')].some(b => inTheWay(b.getBoundingClientRect(), at, from.current));
      el.toggleAttribute('data-back', back);
    };
    const press = (e: PointerEvent) => { if (e.button === 0 && onPlan(e)) from.current = { x: e.clientX, y: e.clientY }; };
    // The plan moved under the pointer: where the line starts on screen is not known any more
    const wheel = () => { from.current = null; };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerdown', press, true);
    window.addEventListener('wheel', wheel, { passive: true });
    return () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerdown', press, true); window.removeEventListener('wheel', wheel); };
  }, [bar]);
}
