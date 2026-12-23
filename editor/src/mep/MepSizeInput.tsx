/**
 * Size field for MEP runs (duct width / height / diameter, pipe DN, conduit,
 * cable tray): shows mm (DN / de for pipes, inches in imperial projects),
 * accepts "65", "DN65", "de110", "Ø250", "1-1/2\"", and offers the standard
 * series in a pick list. The stored value stays in project units.
 */
import { convertLength } from '../utils/units.ts';
import { fromShown, lengthDigits, toShown, useDisplayUnit } from '../utils/displayUnit.ts';
import { useRef, useState } from 'react';
import { useDraft } from '../hooks/useDraft.ts';
import { showNotice } from '../state/modifyUi.ts';
import { useTranslation } from 'react-i18next';
import { Input } from '../components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger } from '../components/ui/select';
import type { ProjectUnit } from '../types.ts';
import { formatMepSize, isNamedSize, readSize, sizeDisplayUnit, sizeFromDisplay, sizeOptions, toMetres, type SizeKey } from './sizes.ts';
import { cn } from '../lib/utils.ts';

/** MEP line tables whose size_x / size_y use this field. */
export const MEP_SIZE_TABLES = new Set(['duct', 'pipe', 'conduit', 'cable_tray']);

export function isMepSizeField(table: string | undefined, key: string): key is SizeKey {
  return !!table && MEP_SIZE_TABLES.has(table) && (key === 'size_x' || key === 'size_y');
}

/** Text shown in the field for a stored value. */
export function sizeFieldText(table: string, key: SizeKey, attrs: Record<string, string>, value: string, unit: ProjectUnit): string {
  const v = parseFloat(value);
  if (!(v > 0)) return value;
  const shape = attrs.shape || (table === 'duct' || table === 'cable_tray' ? 'rect' : 'round');
  const disp = sizeDisplayUnit(unit);
  const size = lengthDigits(convertLength(v, unit, disp), disp);
  if (table === 'pipe' && key === 'size_x') {
    // DN65 is 65 mm; another size keeps its number (a tag may still call it by the nearest name)
    const mm = toMetres(v, unit) * 1000, name = formatMepSize('pipe', 'round', mm / 1000, 0, { material: attrs.material, unit });
    return isNamedSize(name, mm) ? name : `Ø${size}${disp === 'in' ? '"' : ''}`;
  }
  if (shape === 'round' && key === 'size_x' && table === 'duct') return `Ø${size}`;
  return size;
}

interface MepSizeInputProps {
  table: string;
  sizeKey: SizeKey;
  /** The row (or drawing attrs): shape and material pick the series. */
  attrs: Record<string, string>;
  value: string;
  onChange: (v: string) => void;
  unit: ProjectUnit;
  className?: string;
  placeholder?: string;
  /** Without the unit behind it. */
  bare?: boolean;
}

/** Shown in mm or inches after the display unit; the value stays in the project's. */
export function MepSizeInput({ value, onChange, unit, ...rest }: MepSizeInputProps) {
  const shown = useDisplayUnit(unit);
  return <SizeInput {...rest} unit={shown} value={toShown(value, unit)} onChange={v => onChange(fromShown(v, unit))} />;
}

function SizeInput({ table, sizeKey, attrs, value, onChange, unit, className, placeholder, bare }: MepSizeInputProps) {
  const { t } = useTranslation();
  const shown = sizeFieldText(table, sizeKey, attrs, value, unit);
  const shape = attrs.shape || (table === 'duct' || table === 'cable_tray' ? 'rect' : 'round');
  const options = sizeOptions(table, sizeKey, shape, attrs.material, unit);
  const ref = useRef<HTMLInputElement>(null);
  const [refused, setRefused] = useState(false);
  const { draft, setDraft, onKeyDown, onFocus, onBlur } = useDraft(ref, (text, how) => {
    if (text.trim() === shown || text.trim() === '') return true;
    const read = readSize(text, unit, table);
    if ('error' in read) {
      setRefused(how === 'enter');
      showNotice(read.error === 'input.notSize' && sizeDisplayUnit(unit) === 'in' ? 'input.notSizeInches' : read.error, { min: read.limit, max: read.limit });
      return false;
    }
    if (read.note) showNotice('input.readAs', read.note);
    setRefused(false);
    const v = String(sizeFromDisplay(read.value, unit));
    if (v !== value) onChange(v);
    return true;
  });
  const suffix = table === 'pipe' && sizeKey === 'size_x' ? '' : sizeDisplayUnit(unit);
  const current = parseFloat(value);
  const selected = options.find(o => Math.abs(o.value - current) <= Math.max(1e-6, Math.abs(current) * 1e-3));
  return (
    <div className="flex items-center gap-0.5" data-testid={`mep-size-${sizeKey}`}>
      <Input
        ref={ref}
        className={cn(className, 'text-right', refused && 'border-destructive text-destructive ring-1 ring-destructive/40')}
        type="text"
        value={draft ?? shown}
        placeholder={placeholder}
        aria-invalid={refused || undefined}
        onFocus={onFocus}
        onChange={e => { setRefused(false); setDraft(e.target.value); }}
        onBlur={() => { onBlur(); setRefused(false); }}
        onKeyDown={onKeyDown}
        title={t('mep.size.tip')}
      />
      {suffix && !bare && <span className="select-none text-2xs text-muted-foreground">{suffix}</span>}
      <Select value={selected ? String(selected.value) : ''} onValueChange={v => { if (v) onChange(String(v)); }}>
        <SelectTrigger size="sm" className="h-7 w-6 justify-center border-none bg-transparent px-0 [&_svg]:size-3" aria-label={t('mep.size.pick')} title={t('mep.size.pick')}>
          <span className="sr-only">{t('mep.size.pick')}</span>
        </SelectTrigger>
        <SelectContent>
          {options.map(o => (
            <SelectItem key={o.value} value={String(o.value)}>{o.label}</SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}
