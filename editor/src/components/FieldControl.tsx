import { useTranslation } from 'react-i18next';
import type { CsvRow, Level, ProjectUnit, SystemDef } from '../types.ts';
import { isCount, type PropertyField } from '../elements/_propertyFields.ts';
import { isMepSizeField, MepSizeInput } from '../mep/MepSizeInput.tsx';
import { systemFitsTable } from '../model/mepTopology.ts';
import { levelLabel, systemLabel } from '../model/displayNames.ts';
import { fieldLimit } from '../model/fieldLimits.ts';
import type { CanonicalElement } from '../model/elements.ts';
import type { EditorState } from '../state/editorTypes.ts';
import type { LengthLimit } from '../utils/lengthText.ts';
import { shownUnitLabel, unitsPerMetreOf } from '../utils/units.ts';
import { NON_NEGATIVE_FIELDS, POSITIVE_FIELDS } from '../geometry/modelChecks.ts';
import { FIELD_INPUT, FIELD_SELECT, FIELD_UNIT } from './fieldClasses.ts';
import { NumberField } from './LengthInput.tsx';
import { topFirst } from '../model/levelOrder.ts';
import { TextInput, TextLinesInput } from './TextInput.tsx';
import { noteToTyped, typedToNote } from './TextNoteInput.tsx';
import { Select, SelectContent, SelectItem, SelectTrigger } from './ui/select';

/** Without these an element has no size: an emptied box takes its value back. */
const NEEDED_FIELDS = new Set(['thickness', 'width', 'height', 'size_x', 'position', 'step_count']);

/**
 * A field with the choices only the project knows: its levels, the systems that
 * fit the tables (with none it stays a text box), what goes with the other values.
 */
export function withOptions(f: PropertyField, { levels, mepSystems, tables, csv, language, t }: {
  levels: Level[]; mepSystems?: SystemDef[]; tables: string[]; csv: CsvRow; language: string; t: ReturnType<typeof useTranslation>['t'];
}): PropertyField {
  if (f.key === 'top_level_id' || f.key === 'base_level_id') return { ...f, options: topFirst(levels).map(l => ({ value: l.id, label: levelLabel(t, l) })) };
  if (f.key === 'system_type') {
    const options = (mepSystems ?? []).filter(s => tables.every(tb => systemFitsTable(s, tb))).map(s => ({ value: s.system_type, label: systemLabel(s) }));
    if (options.length > 0) return { ...f, options };
  }
  return f.optionsFor ? { ...f, options: f.optionsFor(csv, language) } : f;
}

/** A field takes what every one of the elements can (a door: its own wall). */
export function limitOfField(f: PropertyField, tables: string[], elements: CanonicalElement[], state: Pick<EditorState, 'document' | 'project'>, unit: ProjectUnit): LengthLimit | undefined {
  if (f.type !== 'number') return undefined;
  if (f.unit !== 'm') return POSITIVE_FIELDS.has(f.key) ? { positive: true } : undefined;
  return fieldLimit(f.key, tables, elements, state, unit);
}

/** The box or list a field is edited in: in the properties panel, and in a cell of a schedule. */
export function FieldControl({ field: f, label, value, mixed, onChange, projectUnit, table, rowAttrs, limit, implied, clearable, inputClass = FIELD_INPUT, selectClass = FIELD_SELECT, bare, defaultOpen, onOpenChange }: {
  field: PropertyField;
  label: string;
  value: string;
  /** Several elements that disagree on this field. */
  mixed?: boolean;
  onChange: (value: string) => void;
  projectUnit: ProjectUnit;
  /** Table and values of the (first) element, for MEP size fields. */
  table?: string;
  rowAttrs?: Record<string, string>;
  /** What a number field takes. */
  limit?: LengthLimit;
  /** What it is while empty, shown greyed. */
  implied?: string;
  /** Its type has the value: emptied, it is the type's again. */
  clearable?: boolean;
  inputClass?: string;
  selectClass?: string;
  /** Without the unit after the box (a column's heading has it). */
  bare?: boolean;
  /** A list that comes up open. */
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  const mixedLabel = t('prop.mixed');
  // Length fields are tagged with `unit: 'm'`; the box shows the display unit and gives the project's
  const unit = f.unit === 'm' ? shownUnitLabel(projectUnit, f.kind) : f.unit;
  // system_type labels are user-defined project names, not i18n keys
  const labelOf = (s: string) => (f.key === 'system_type' ? s : t(`option.${s}`, { defaultValue: s }));

  if (f.type === 'select' && f.options) {
    // A yes or no nobody set is a no
    const picked = f.options.find(o => o.value === (value || (mixed ? '' : 'false'))) ?? f.options.find(o => o.value === value);
    return (
      <Select value={value} defaultOpen={defaultOpen} onOpenChange={onOpenChange} onValueChange={v => { if (v) onChange(v); }}>
        <SelectTrigger className={selectClass} aria-label={label}>
          <span className="truncate">{mixed ? <span className="text-muted-foreground">{mixedLabel}</span> : picked ? labelOf(picked.label) : value || <span className="text-muted-foreground">{t('option.None')}</span>}</span>
        </SelectTrigger>
        <SelectContent>
          {!picked && value && <SelectItem value={value}>{value}</SelectItem>}
          {f.options.map(o => <SelectItem key={o.value} value={o.value}>{labelOf(o.label)}</SelectItem>)}
        </SelectContent>
      </Select>
    );
  }
  if (isMepSizeField(table, f.key) && !mixed) {
    return <MepSizeInput table={table!} sizeKey={f.key} attrs={rowAttrs ?? {}} value={value} unit={projectUnit} onChange={onChange} className={inputClass} />;
  }
  if (f.type === 'number') {
    return (
      <>
        <NumberField unit={f.unit === 'm' ? projectUnit : undefined}
          kind={f.kind}
          className={inputClass}
          // An unset offset is 0 (base / top / height offsets), shown as such
          value={value === '' && !mixed && /_offset$/.test(f.key) ? '0' : value}
          onCommit={onChange}
          allowEmpty={clearable || !NEEDED_FIELDS.has(f.key)}
          limit={limit}
          integer={isCount(f)}
          testId={`prop-${f.key}`}
          placeholder={mixed ? mixedLabel : implied}
          step={f.step}
          min={f.unit === 'm' && f.min !== undefined ? f.min * unitsPerMetreOf(projectUnit) : f.min ?? (NON_NEGATIVE_FIELDS.has(f.key) ? 0 : undefined)}
          max={f.max}
        />
        {!bare && <span className={FIELD_UNIT}>{unit ?? ''}</span>}
      </>
    );
  }
  if (table === 'text_note' && f.key === 'text' && !mixed) {
    return <TextLinesInput className={inputClass} aria-label={label} value={noteToTyped(value)} onCommit={v => onChange(typedToNote(v))} data-testid={`prop-${f.key}`} />;
  }
  return <TextInput className={inputClass} value={value} placeholder={mixed ? mixedLabel : undefined} onCommit={onChange} data-testid={`prop-${f.key}`} />;
}
