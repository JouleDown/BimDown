import { displayUnitOf } from '../utils/displayUnit.ts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useCoreEditorState } from '../state/EditorContext.tsx';
import { Input } from '../components/ui/input';
import { Button } from '../components/ui/button';
import { Field, FormDialog } from '../components/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger } from '../components/ui/select';
import type { ProjectUnit } from '../types.ts';
import { convertLength, getProjectUnits, parseLength, unitsPerMetreOf } from '../utils/units.ts';
import { defaultDrawingUnit, formatDrawingSize, isPlausibleSize, suggestUnit } from './calibration.ts';
import { useUnderlaySnapshot, useUnderlayStore } from './UnderlayContext.tsx';
import type { UnderlayMode } from './store.ts';
import { useTouchText } from '../hooks/useTouchText.ts';

function hintKey(mode: UnderlayMode): string {
  switch (mode.kind) {
    case 'calibrate': return mode.points.length === 0 ? 'underlay.hint.calibrate1' : 'underlay.hint.calibrate2';
    case 'move': return mode.base ? 'underlay.hint.move2' : 'underlay.hint.move1';
    case 'rotate': return !mode.center ? 'underlay.hint.rotate1' : !mode.ref ? 'underlay.hint.rotate2' : 'underlay.hint.rotate3';
  }
}

/** Step prompt while an underlay interaction runs (same slot as DrawingHints). */
export function UnderlayHint() {
  const t = useTouchText();
  const { mode } = useUnderlaySnapshot();
  if (!mode) return null;
  return (
    <div data-dock="text" data-over-canvas className="beside-fold pointer-events-none absolute top-16 mid-free z-20 -translate-x-1/2 animate-in fade-in slide-in-from-top-1 duration-200">
      <div className="glass-panel rounded-xl border border-border px-3 py-1.5 shadow-[var(--shadow-panel)]">
        <span className="select-none text-2xs text-muted-foreground" data-testid="underlay-hint">
          {t(hintKey(mode))}<span className="pointer-coarse:hidden"> · {t('underlay.hint.esc')}</span>
        </span>
      </div>
    </div>
  );
}

/** Asks for the real distance between the two calibration picks. */
export function CalibrateDialog() {
  const store = useUnderlayStore();
  const { calibration } = useUnderlaySnapshot();
  if (!store || !calibration) return null;
  const measured = Math.hypot(calibration.p2.x - calibration.p1.x, calibration.p2.y - calibration.p1.y);
  // Keyed: every new pair of picks starts from a fresh form.
  return <CalibrateForm key={`${calibration.p1.x},${calibration.p1.y},${calibration.p2.x},${calibration.p2.y}`} measured={measured} />;
}

const UNITS: ProjectUnit[] = ['mm', 'm', 'ft', 'in'];

function CalibrateForm({ measured }: { measured: number }) {
  const { t } = useTranslation();
  const store = useUnderlayStore()!;
  const projectUnit = getProjectUnits(useCoreEditorState());
  const [unit, setUnit] = useState(() => defaultDrawingUnit(displayUnitOf(projectUnit)));
  /** What the user typed; until then the field shows the length as drawn. */
  const [typed, setTyped] = useState<string | null>(null);
  /** The result looked wrong and the user hasn't confirmed it yet. */
  const [warned, setWarned] = useState(false);

  const value = typed ?? String(Number(convertLength(measured, projectUnit, unit).toPrecision(6)));
  const length = parseLength(value, unit);
  const distance = length && convertLength(length.value, length.unit, projectUnit);
  const size = distance === null ? null : store.calibratedSize(distance);
  const sizeM = size === null ? null : size / unitsPerMetreOf(projectUnit);
  const suggested = length && sizeM !== null ? suggestUnit(length.unit, sizeM) : null;

  const type = (text: string) => {
    setTyped(text);
    setWarned(false);
    // "12000mm" sets the unit too
    const next = parseLength(text, unit);
    if (next) setUnit(next.unit);
  };
  const pickUnit = (next: ProjectUnit) => {
    // The number stays as read from the drawing; a unit typed after it goes
    if (typed !== null && length) setTyped(String(length.value));
    setUnit(next);
    setWarned(false);
  };
  const submit = () => {
    if (distance !== null) {
      if (sizeM !== null && !isPlausibleSize(sizeM)) setWarned(true);
      else store.applyCalibration(distance);
    }
    // The store takes the dialog away
    return false;
  };

  return (
    <FormDialog title={t('underlay.dialog.title')} hint={t('underlay.dialog.hint')} okLabel={t('underlay.dialog.apply')} okDisabled={distance === null || warned}
      onSubmit={submit} onClose={() => store.cancelCalibration()} testId="underlay-calibrate-dialog">
      <Field group label={<label htmlFor="underlay-distance">{t('underlay.dialog.distance')}</label>}>
        <div className="flex gap-2">
          <Input id="underlay-distance" value={value} onChange={e => type(e.target.value)} inputMode="decimal" autoComplete="off" data-testid="underlay-calibrate-distance" />
          <Select value={unit} onValueChange={u => { if (u) pickUnit(u as ProjectUnit); }}>
            <SelectTrigger className="shrink-0" aria-label={t('underlay.dialog.unit')} data-testid="underlay-calibrate-unit"><span>{t(`unit.${unit}`)}</span></SelectTrigger>
            <SelectContent>{UNITS.map(u => <SelectItem key={u} value={u}>{t(`unit.${u}`)}</SelectItem>)}</SelectContent>
          </Select>
        </div>
      </Field>
      <div className="mt-2 text-2xs text-muted-foreground" data-testid="underlay-calibrate-result">
        {sizeM === null
          ? t('underlay.dialog.invalid')
          : t('underlay.dialog.result', { size: formatDrawingSize(sizeM, displayUnitOf(projectUnit)) })}
      </div>
      {warned && length && distance !== null && sizeM !== null && (
        <div className="mt-3 rounded-md border border-warning/40 bg-warning/10 p-2.5" role="alert" data-testid="underlay-calibrate-warning">
          <div className="mb-2">{t(sizeM > 1 ? 'underlay.dialog.tooLarge' : 'underlay.dialog.tooSmall', { size: formatDrawingSize(sizeM, displayUnitOf(projectUnit)) })}</div>
          <div className="flex flex-wrap gap-2">
            {suggested && (
              <Button type="button" size="sm" onClick={() => store.applyCalibration(convertLength(length.value, suggested, projectUnit))} data-testid="underlay-calibrate-suggested">
                {t('underlay.dialog.useUnit', { length: `${length.value} ${t(`unit.${suggested}`)}` })}
              </Button>
            )}
            <Button type="button" size="sm" variant="outline" onClick={() => store.applyCalibration(distance)} data-testid="underlay-calibrate-keep">
              {t('underlay.dialog.keep', { length: `${length.value} ${t(`unit.${length.unit}`)}` })}
            </Button>
          </div>
        </div>
      )}
    </FormDialog>
  );
}
