import { displayUnitOf } from '../utils/displayUnit.ts';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { createPortal } from 'react-dom';
import { useCoreEditorState } from '../state/EditorContext.tsx';
import { Input } from '../components/ui/input';
import { cn } from '../lib/utils';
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
    <div data-dock="text" className="pointer-events-none absolute top-16 left-1/2 z-20 -translate-x-1/2 animate-in fade-in slide-in-from-top-1 duration-200">
      <div className="glass-panel rounded-lg border border-border px-3 py-1.5 shadow-[var(--shadow-panel)]">
        <span className="select-none text-[11px] text-muted-foreground" data-testid="underlay-hint">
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
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const id = setTimeout(() => inputRef.current?.select(), 0);
    return () => clearTimeout(id);
  }, []);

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
    if (distance === null) return;
    if (sizeM !== null && !isPlausibleSize(sizeM)) setWarned(true);
    else store.applyCalibration(distance);
  };

  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 pb-[var(--keyboard,0px)]" onClick={() => store.cancelCalibration()}>
      <form
        className="max-h-full w-80 overflow-y-auto rounded-lg border border-border bg-card p-4 shadow-xl"
        onClick={e => e.stopPropagation()}
        onKeyDown={e => { if (e.key === 'Escape') store.cancelCalibration(); }}
        onSubmit={e => { e.preventDefault(); submit(); }}
        data-testid="underlay-calibrate-dialog"
      >
        <div className="mb-1 text-[12px] font-semibold text-foreground">{t('underlay.dialog.title')}</div>
        <div className="mb-3 text-[11px] text-muted-foreground">{t('underlay.dialog.hint')}</div>
        <label htmlFor="underlay-distance" className="mb-1 block text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
          {t('underlay.dialog.distance')}
        </label>
        <div className="flex gap-1.5">
          <Input
            id="underlay-distance"
            ref={inputRef}
            className="h-7 text-[12px]"
            value={value}
            onChange={e => type(e.target.value)}
            inputMode="decimal"
            autoFocus
            autoComplete="off"
            data-testid="underlay-calibrate-distance"
          />
          <select
            className="h-7 shrink-0 cursor-pointer rounded-lg border border-input bg-card px-1.5 text-[12px] text-foreground"
            value={unit}
            onChange={e => pickUnit(e.target.value as ProjectUnit)}
            aria-label={t('underlay.dialog.unit')}
            data-testid="underlay-calibrate-unit"
          >
            {UNITS.map(u => <option key={u} value={u}>{t(`unit.${u}`)}</option>)}
          </select>
        </div>
        <div className="mb-4 mt-1.5 text-[11px] text-muted-foreground" data-testid="underlay-calibrate-result">
          {sizeM === null
            ? t('underlay.dialog.invalid')
            : t('underlay.dialog.result', { size: formatDrawingSize(sizeM, displayUnitOf(projectUnit)) })}
        </div>
        {warned && length && distance !== null && sizeM !== null && (
          <div className="mb-4 rounded-md border border-amber-500/40 bg-amber-500/10 p-2.5 text-[11px] text-foreground" role="alert" data-testid="underlay-calibrate-warning">
            <div className="mb-2">{t(sizeM > 1 ? 'underlay.dialog.tooLarge' : 'underlay.dialog.tooSmall', { size: formatDrawingSize(sizeM, displayUnitOf(projectUnit)) })}</div>
            <div className="flex flex-wrap gap-1.5">
              {suggested && (
                <button
                  type="button"
                  className="cursor-pointer rounded border-none bg-[var(--color-accent)] px-2 py-1 text-[11px] font-medium text-white hover:opacity-90"
                  onClick={() => store.applyCalibration(convertLength(length.value, suggested, projectUnit))}
                  data-testid="underlay-calibrate-suggested"
                >
                  {t('underlay.dialog.useUnit', { length: `${length.value} ${t(`unit.${suggested}`)}` })}
                </button>
              )}
              <button
                type="button"
                className="cursor-pointer rounded border border-border bg-transparent px-2 py-1 text-[11px] font-medium text-foreground hover:bg-accent"
                onClick={() => store.applyCalibration(distance)}
                data-testid="underlay-calibrate-keep"
              >
                {t('underlay.dialog.keep', { length: `${length.value} ${t(`unit.${length.unit}`)}` })}
              </button>
            </div>
          </div>
        )}
        <div className="flex justify-end gap-2">
          <button
            type="button"
            className="cursor-pointer rounded border border-border bg-transparent px-3 py-1.5 text-[11px] font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
            onClick={() => store.cancelCalibration()}
          >
            {t('dialog.cancel')}
          </button>
          <button
            type="submit"
            disabled={distance === null || warned}
            className={cn(
              'cursor-pointer rounded border-none bg-[var(--color-accent)] px-3 py-1.5 text-[11px] font-medium text-white transition-colors hover:opacity-90',
              (distance === null || warned) && 'cursor-default opacity-40',
            )}
          >
            {t('underlay.dialog.apply')}
          </button>
        </div>
      </form>
    </div>,
    document.body,
  );
}
