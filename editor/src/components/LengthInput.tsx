import type { ComponentProps } from 'react';
import type { ProjectUnit } from '../types.ts';
import { convertLength } from '../utils/units.ts';
import { shownStep, storedLength, toShown, useDisplayUnit, type LengthKind } from '../utils/displayUnit.ts';
import { readLengthField, type LengthLimit } from '../utils/lengthText.ts';
import { NumberInput, type FieldReading } from './NumberInput.tsx';

type Props = Omit<ComponentProps<typeof NumberInput>, 'read' | 'integer' | 'positive'> & {
  /** The project's unit: `value`, `min`, `max`, `limit` and what comes back are in it; `step` is in metres. */
  unit: ProjectUnit;
  /** What the field takes; `min` and `max` only stop the wheel. */
  limit?: LengthLimit;
  kind?: LengthKind;
};

/** A number field for a length: shows the display unit, takes any (`200mm`, `0.2 m`, `5'-6"`), gives and gets project units. */
export function LengthInput({ unit, limit, kind, value, step, min, max, placeholder, ...rest }: Props) {
  const shown = useDisplayUnit(unit, kind);
  const inShown = (v?: number) => (v === undefined ? undefined : convertLength(v, unit, shown));
  const read = (text: string, exact: boolean): FieldReading => {
    const r = readLengthField(text, unit, limit, kind, exact);
    if ('error' in r) return r;
    const stored = storedLength(r.value, unit);
    return { value: stored, shown: toShown(stored, unit, kind), note: r.note };
  };
  return (
    <NumberInput {...rest} value={toShown(value, unit, kind)} read={read}
      step={step === undefined ? undefined : shownStep(step, unit, kind)} min={inShown(min)} max={inShown(max)}
      placeholder={placeholder && toShown(placeholder, unit, kind)} />
  );
}

/** A number field that is a length when it has a `unit` (the project's), a plain number without. */
export function NumberField({ unit, limit, kind, integer, ...props }: Omit<Props, 'unit'> & { unit?: ProjectUnit; integer?: boolean }) {
  return unit ? <LengthInput unit={unit} limit={limit} kind={kind} {...props} />
    : <NumberInput integer={integer} positive={limit?.positive} {...props} />;
}
