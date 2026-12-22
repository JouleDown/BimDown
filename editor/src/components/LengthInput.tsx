import type { ComponentProps } from 'react';
import type { ProjectUnit } from '../types.ts';
import { convertLength } from '../utils/units.ts';
import { fromShown, shownStep, toShown, useDisplayUnit } from '../utils/displayUnit.ts';
import { NumberInput } from './NumberInput.tsx';

type Props = Omit<ComponentProps<typeof NumberInput>, 'parseImperial' | 'deferred'> & {
  /** The project's unit: `value`, `step`, `min`, `max` and what comes back are in it. */
  unit: ProjectUnit;
};

/** A number field for a length: shows and takes the display unit, gives and gets project units. */
export function LengthInput({ unit, value, onChange, onCommit, step, min, max, placeholder, ...rest }: Props) {
  const shown = useDisplayUnit(unit);
  const imperial = shown === 'ft' || shown === 'in' ? shown : undefined;
  if (shown === unit) {
    return <NumberInput {...rest} value={value} onChange={onChange} onCommit={onCommit} step={step} min={min} max={max} placeholder={placeholder} parseImperial={imperial} />;
  }
  const back = (f?: (v: string) => void) => f && ((v: string) => f(fromShown(v, unit)));
  const limit = (v?: number) => (v === undefined ? undefined : convertLength(v, unit, shown));
  return (
    <NumberInput {...rest} value={toShown(value, unit)} onChange={back(onChange)} onCommit={back(onCommit)} deferred
      step={step === undefined ? undefined : shownStep(step, unit)} min={limit(min)} max={limit(max)}
      placeholder={placeholder && toShown(placeholder, unit)} parseImperial={imperial} />
  );
}

/** A number field that is a length when it has a `unit` (the project's), a plain number without. */
export function NumberField({ unit, ...props }: Omit<Props, 'unit'> & { unit?: ProjectUnit }) {
  return unit ? <LengthInput unit={unit} {...props} /> : <NumberInput {...props} />;
}
