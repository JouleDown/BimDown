/** The slope of the selected ramp, in the warning colour where a wheelchair can't take it. */
import { useTranslation } from 'react-i18next';
import type { PropertyPanelProps } from '../elements/archetypes.ts';
import { useEditorState } from '../state/EditorContext.tsx';
import type { DrawingState } from '../state/editorTypes.ts';
import type { ProjectUnit } from '../types.ts';
import { typedFrom } from '../tools/typedPoint.ts';
import { getProjectUnits } from '../utils/units.ts';
import { rampSpan, slopeText, tooSteep } from '../geometry/rampSlope.ts';
import { cn } from '../lib/utils';
import { Label } from './ui/label';

export function RampSlope({ rise, run, className }: { rise: number; run: number; className?: string }) {
  const { t } = useTranslation();
  const steep = tooSteep(rise, run);
  return (
    <span data-testid="ramp-slope" title={t(steep ? 'ramp.tooSteep' : 'ramp.slopeHint')}
      className={cn('tabular-nums', steep && 'font-semibold text-warning', className)}>
      {slopeText(rise, run)}
    </span>
  );
}

export default function RampSlopePanel({ element }: PropertyPanelProps) {
  const { t } = useTranslation();
  if (element.geometry !== 'spatial_line') return null;
  const run = Math.hypot(element.end.x - element.start.x, element.end.y - element.start.y);
  const rise = element.endZ - element.startZ;
  return (
    <div className="px-3 pt-1">
      <div className="-mx-1 flex min-h-7 items-center gap-2 rounded-md px-1">
        <Label className="w-[72px] shrink-0 text-2xs text-muted-foreground">{t('field.Slope')}</Label>
        <RampSlope rise={rise} run={run} className="ml-auto pr-1.5 text-xs" />
      </div>
      {tooSteep(rise, run) && <p className="pb-1 text-2xs leading-snug text-warning">{t('ramp.tooSteep')}</p>}
    </div>
  );
}

/** Run and rise of the ramp being drawn; before its first point only an automatic end has a slope. */
export function RampDrawSlope() {
  const { t } = useTranslation();
  const state = useEditorState();
  const run = drawnRun(state.drawingState, getProjectUnits(state));
  const auto = !state.drawingAttrs.end_z?.trim();
  const { start, end } = rampSpan(state.drawingAttrs, run || 12);
  return (
    <span className="flex items-center gap-1.5">
      <Label className="text-2xs text-muted-foreground">{t('field.Slope')}</Label>
      {/* As wide as the longest reading, so that the bar holds still */}
      <span className="w-[92px] text-xs">{run > 0 || auto ? <RampSlope rise={end - start} run={run || 12} /> : <span className="text-muted-foreground">—</span>}</span>
    </span>
  );
}

/** Length in plan of the line being drawn, 0 before its first point. */
export function drawnRun(ds: DrawingState | null, unit: ProjectUnit): number {
  const from = ds?.points[0];
  const to = from && ds?.cursor ? typedFrom(from, ds.cursor, ds.typed, unit, true) : null;
  return from && to ? Math.hypot(to.x - from.x, to.y - from.y) : 0;
}
