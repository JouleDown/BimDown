/**
 * How a door opens, as pictures of its plan symbol instead of the words the
 * file keeps (hinge at the wall's start or end, swing to its left or right).
 * They are turned as the door is on the plan.
 */
import { useTranslation } from 'react-i18next';
import type { CanonicalElement } from '../model/elements.ts';
import { cn } from '../lib/utils.ts';

export type Hinge = 'start' | 'end';
export type Swing = 'left' | 'right';

/** Which ways there are: a single leaf four, a pair two, a sliding or revolving door none. */
export function doorOpenings(operation: string | undefined): { hinge?: Hinge; swing: Swing }[] {
  if (operation === 'sliding' || operation === 'revolving') return [];
  const swings: Swing[] = ['left', 'right'];
  if (operation === 'double_swing' || operation === 'folding') return swings.map(swing => ({ swing }));
  return swings.flatMap(swing => (['start', 'end'] as const).map(hinge => ({ hinge, swing })));
}

/** Its direction on the plan in degrees, counter-clockwise. */
export function doorAngle(el: CanonicalElement | undefined): number {
  if (!el || (el.geometry !== 'line' && el.geometry !== 'spatial_line')) return 0;
  return Math.atan2(el.end.y - el.start.y, el.end.x - el.start.x) * 180 / Math.PI;
}

/** The plan symbol, about the middle of the wall. */
export function DoorGlyph({ hinge, swing, angle = 0, size = 20 }: { hinge?: Hinge; swing: Swing; angle?: number; size?: number }) {
  const leaf = (at: number, to: number) => {
    const r = Math.abs(to - at);
    return <path key={at} d={`M${at} 0V${-r}A${r} ${r} 0 0 ${to > at ? 1 : 0} ${to} 0`} />;
  };
  return (
    <svg width={size} height={size} viewBox="-10 -10 20 20" fill="none" stroke="currentColor" strokeWidth={1.3} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <g transform={`rotate(${-Math.round(angle)}) translate(0 ${swing === 'left' ? 4 : -4}) scale(1 ${swing === 'left' ? 1 : -1})`}>
        <path d="M-9.2 0H-5.5M5.5 0H9.2" strokeWidth={2.6} strokeLinecap="butt" />
        {hinge ? leaf(hinge === 'start' ? -5.5 : 5.5, hinge === 'start' ? 5.5 : -5.5) : [leaf(-5.5, 0), leaf(5.5, 0)]}
      </g>
    </svg>
  );
}

/** The ways the door can open, the one it does marked. */
export function DoorOpening({ attrs, angle, editable, onChange }: {
  attrs: Record<string, string | undefined>; angle: number; editable: boolean; onChange: (attrs: Record<string, string>) => void;
}) {
  const { t } = useTranslation();
  const ways = doorOpenings(attrs.operation);
  // (undefined: several doors that differ)
  const hinge = attrs.hinge_position === undefined ? undefined : attrs.hinge_position || 'start';
  const swing = attrs.swing_side === undefined ? undefined : attrs.swing_side || 'left';
  return (
    <div className="flex items-center gap-0.5" role="radiogroup" aria-label={t('field.Swing')} data-testid="door-opening">
      {ways.map(w => {
        const on = swing === w.swing && (!w.hinge || hinge === w.hinge);
        const label = t(`door.opening.${w.hinge ?? 'pair'}.${w.swing}`);
        return (
          <button key={label} type="button" role="radio" aria-checked={on} aria-label={label} title={label} disabled={!editable}
            data-testid={`door-opening-${w.hinge ?? 'pair'}-${w.swing}`}
            className={cn('flex size-7 cursor-pointer items-center justify-center rounded-md border-none transition-colors disabled:cursor-default pointer-coarse:size-9',
              on ? 'bg-[var(--accent-dim)] text-primary' : 'bg-transparent text-muted-foreground enabled:hover:bg-accent enabled:hover:text-foreground')}
            onClick={() => onChange({ ...(w.hinge ? { hinge_position: w.hinge } : {}), swing_side: w.swing })}>
            <DoorGlyph {...w} angle={angle} />
          </button>
        );
      })}
    </div>
  );
}
