import { VERTICAL, spanHeight } from '../schedule/quantities.ts';
import { Label } from './ui/label';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { Level, CsvRow } from '../types.ts';
import { LAYER_STYLES } from '../types.ts';
import { useEditorDispatch, useEditorState } from '../state/EditorContext.tsx';
import { getElementModule } from '../elements/registry.ts';
import { PROPERTY_FIELD_DEFS, PROPERTY_GROUPS, isCount, type PropertyField } from '../elements/_propertyFields.ts';
import { MepSizeInput, isMepSizeField } from '../mep/MepSizeInput.tsx';
import { systemFitsTable } from '../model/mepTopology.ts';
import { textNoteSize } from '../annotation/model.ts';
import { paper } from '../annotation/geometry.ts';
import { getProjectUnits, shownUnitLabel, unitsPerMetreOf } from '../utils/units.ts';
import type { ProjectUnit } from '../types.ts';
import { Select, SelectTrigger, SelectContent, SelectItem } from './ui/select';
import { Collapsible, CollapsibleTrigger, CollapsibleContent } from './ui/collapsible';
import { Button } from './ui/button';
import { Icon } from './Icons.tsx';
import { ChevronRight, Pencil, RotateCcw, X } from 'lucide-react';
import { LevelSelect } from './LevelSelect.tsx';
import { NumberField } from './LengthInput.tsx';
import { TextInput, TextLinesInput } from './TextInput.tsx';
import { noteToTyped, typedToNote } from './TextNoteInput.tsx';
import { toShown } from '../utils/displayUnit.ts';
import type { LengthLimit } from '../utils/lengthText.ts';
import { fieldLimit } from '../model/fieldLimits.ts';
import { ScrollArea } from './ui/scroll-area';
import { usePhoneLayout } from '../hooks/usePhoneLayout.ts';
import { cn } from '../lib/utils';
import LineLengthRow from './LineLengthRow.tsx';
import { TypeSelect } from './TypeSelect.tsx';
import EditTypeDialog from './EditTypeDialog.tsx';
import { findType, isTypedTable, typeParamState, typeValues } from '../model/types/catalog.ts';
import { rememberDrawingType } from '../model/types/drawingType.ts';
import QuantitiesSection from './QuantitiesSection.tsx';
import { GLOBAL_SPAN_FIELDS, globalBaseLevel } from '../state/globalElements.ts';
import { isGlobalId } from '../model/globalHosts.ts';
import { selectedElsewhere } from '../state/selectionOps.ts';
import ModulePropertyPanel from './ModulePropertyPanel.tsx';
import { levelLabel, systemLabel, placeName, typedText, groupLabel } from '../model/displayNames.ts';
import { idOnLevel, toElementId } from '../model/ids.ts';
import { curtainGridValues } from '../elements/curtainWallLayout.ts';
import { ElementWarnings } from './WarningsPanel.tsx';
import { NON_NEGATIVE_FIELDS, POSITIVE_FIELDS } from '../geometry/modelChecks.ts';

// Shared input styling so number / text / select / level controls read as one
// system: transparent until interaction, soft fill on hover, accent border on
// focus. Keeps the panel calm at rest instead of a grid of grey boxes.
const FIELD_INPUT =
  'h-[22px] min-w-0 flex-1 rounded-md border border-transparent bg-transparent px-1.5 text-right text-2xs tabular-nums transition-colors hover:bg-[var(--bg-input)] focus-visible:border-primary focus-visible:bg-[var(--bg-input)]';
const FIELD_SELECT = `${FIELD_INPUT} gap-0.5`;

interface RightPanelProps {
  selectedData: Map<string, { tableName: string; discipline: string; csv: CsvRow }>;
  levels: Level[];
  readonly?: boolean;
  /** Closes the panel; the selection stays. */
  onClose?: () => void;
}

export default function RightPanel({ selectedData, levels, readonly, onClose }: RightPanelProps) {
  const { t } = useTranslation();

  return (
    <div data-testid="properties-card" className="glass-panel flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl border border-[var(--panel-border)] shadow-[var(--shadow-panel)] compact:flex-initial phone:absolute phone:inset-x-3 phone:bottom-3 phone:z-50 phone:max-h-1/2">
      {selectedData.size > 0
        ? <PropertiesContent selectedData={selectedData} levels={levels} readonly={readonly} onClose={onClose} />
        : <NothingSelected onClose={onClose} />}
      {/* A phone's sheet: where the thumb is */}
      {onClose && <Button data-testid="properties-done" className="absolute bottom-3 right-3 z-10 hidden h-10 px-5 shadow-md phone:flex" onClick={onClose}>{t('panel.done')}</Button>}
    </div>
  );
}

function PanelClose({ onClick, className }: { onClick: () => void; className?: string }) {
  const { t } = useTranslation();
  return (
    <Button variant="ghost" size="icon-xs" className={cn('size-7 text-muted-foreground pointer-coarse:size-11', className)}
      onClick={onClick} aria-label={t('panel.close')} data-testid="properties-close"><X size={14} aria-hidden /></Button>
  );
}

/** Nothing selected: what the level holds, so the column has its use and its place. */
function NothingSelected({ onClose }: { onClose?: () => void }) {
  const { t } = useTranslation();
  const state = useEditorState();
  const level = state.project?.levels.find(l => l.id === state.currentLevel);
  const counts = useMemo(() => {
    const n = new Map<string, number>();
    for (const el of state.document?.elements.values() ?? []) if (LAYER_STYLES[el.tableName]) n.set(el.tableName, (n.get(el.tableName) ?? 0) + 1);
    return [...n].sort((a, b) => (LAYER_STYLES[a[0]]?.order ?? 99) - (LAYER_STYLES[b[0]]?.order ?? 99));
  }, [state.document]);
  return (
    <>
      <div className="relative flex h-[43px] shrink-0 items-center border-b border-border/50 px-3 pr-9">
        <span className="min-w-0 flex-1 truncate text-sm font-semibold text-foreground">{level ? levelLabel(t, level) : t('panel.properties')}</span>
        {onClose && <PanelClose className="absolute right-1.5 top-1.5 pointer-coarse:right-0 pointer-coarse:top-0" onClick={onClose} />}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-3 py-2 text-xs">
        <p className="mb-2 text-muted-foreground">{t('panel.nothingSelected')}</p>
        {counts.map(([table, n]) => (
          <div key={table} className="flex justify-between py-0.5"><span className="text-muted-foreground">{t(`display.${LAYER_STYLES[table]!.displayName}`)}</span><span className="tabular-nums">{n}</span></div>
        ))}
      </div>
    </>
  );
}

// ─── Properties Content ──────────────────────────────────────────────────────

const MEP_RUN_TABLES = new Set(['duct', 'pipe', 'conduit', 'cable_tray']);

function PropertiesContent({ selectedData, levels, readonly, onClose }: { onClose?: () => void; selectedData: Map<string, { tableName: string; discipline: string; csv: CsvRow }>; levels: Level[]; readonly?: boolean }) {
  const { t, i18n } = useTranslation();
  const dispatch = useEditorDispatch();
  const state = useEditorState();
  const projectUnit = getProjectUnits(state);
  const phone = usePhoneLayout();
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [typeDialogOpen, setTypeDialogOpen] = useState(false);

  const [firstId, firstData] = selectedData.entries().next().value!;
  const isSingleSelection = selectedData.size === 1;
  const elsewhere = selectedElsewhere(state);
  const tables = new Set([...selectedData.values()].map(d => d.tableName));
  const mixedTables = tables.size > 1;
  const style = mixedTables ? undefined : LAYER_STYLES[firstData.tableName];
  // Multi-selection: a field shows its value when every element agrees,
  // otherwise blank ("Mixed"); editing sets it on all of them (one undo step).
  // A wall or column has a height, though its file names a top level and an offset
  const spans = [...tables].every(tb => VERTICAL.has(tb));
  const rows = [...selectedData].map(([sid, d]) => {
    const base = spans ? (isGlobalId(sid) ? globalBaseLevel(d.csv, levels) : levels.find(l => l.id === state.document?.levelId)) : undefined;
    return base ? withSpanHeight(d.csv, base, levels) : d.csv;
  });
  const csv: CsvRow = isSingleSelection ? rows[0] : commonValues(rows);
  // Each element is edited on its own level; those of global/ stand on several.
  const ofBuilding = [...selectedData.keys()].filter(isGlobalId).length;
  const editableSelection = ofBuilding === 0;
  // (of those only the base and the top)
  const editable = (key: string) => editableSelection || (ofBuilding === selectedData.size && elsewhere === 0 && GLOBAL_SPAN_FIELDS.has(key));

  /** Names the app or an example gave, in the UI language; typing the shown one again keeps the stored one. */
  const shownName = (name = '') => (firstData.tableName === 'model_group' ? groupLabel(t, name) : placeName(name));

  const handleChange = (key: string, value: string) => {
    if (key === 'name' && csv.name) value = typedText(value, shownName(csv.name), csv.name);
    if (isSingleSelection) dispatch({ type: 'UPDATE_ATTRS', id: firstId, attrs: { [key]: value } });
    else dispatch({ type: 'UPDATE_ATTRS_MANY', ids: [...selectedData.keys()], attrs: { [key]: value } });
  };

  // Element type (Revit "Type: …"): shown when every selected element is of
  // one typed table; switching applies to the whole selection.
  const types = state.project?.types;
  const sameTable = [...selectedData.values()].every(d => d.tableName === firstData.tableName);
  const showType = sameTable && isTypedTable(firstData.tableName) && !!getElementModule(firstData.tableName);
  const selectedTypeIds = new Set([...selectedData.values()].map(d => d.csv.type_id ?? ''));
  const typeId = selectedTypeIds.size === 1 ? [...selectedTypeIds][0] : '';
  const elementType = findType(types, typeId);

  // A curtain wall's rows, columns and spacing as they stand, whichever of its fields rules them
  const curtain = isSingleSelection && firstData.tableName === 'curtain_wall' ? state.document?.elements.get(idOnLevel(firstId, state.document.levelId)) : undefined;
  const shownCsv: CsvRow = curtain ? { ...csv, ...curtainGridValues(curtain, levels, state.currentLevel) } : csv;

  const fields = (() => {
    const mod = getElementModule(firstData.tableName);
    if (!mod) return [];
    // Mixed tables: only the fields every selected type has.
    const shared = (key: string) => [...tables].every(tb => getElementModule(tb)?.propertyFields.some(f => f.key === key));
    const levelOptions = levels.map(l => ({ value: l.id, label: levelLabel(t, l) }));
    // Inject dynamic options at render time. Level + MEP system definitions
    // live in project state, not in the static element module. For MEP line
    // tables (duct / pipe / etc.) filter to the disciplines that make sense
    // for that table. When no matching systems exist we leave the field as a
    // plain text input rather than showing an empty dropdown.
    const systemOptions = (state.project?.mepSystems ?? [])
      .filter(s => [...tables].every(tb => systemFitsTable(s, tb)))
      .map(s => ({ value: s.system_type, label: systemLabel(s) }));
    // MEP runs: their ends carry the heights (no empty Base Offset); a round section has no Size Y
    const mepRun = [...tables].every(tb => MEP_RUN_TABLES.has(tb));
    const hideMep = (key: string) => mepRun && ((key === 'base_offset' && !(csv.base_offset ?? '').trim())
      || (key === 'size_y' && [...selectedData.values()].every(d => (d.csv.shape || (d.tableName === 'pipe' || d.tableName === 'conduit' ? 'round' : 'rect')) === 'round')));
    const own = mod.propertyFields.flatMap(f => (f.key === 'top_level_id' && editable('base_level_id') && !editableSelection ? [PROPERTY_FIELD_DEFS.base_level_id, f] : [f]));
    if (spans) {
      const top = own.find(f => f.key === 'top_level_id');
      const at = (f: PropertyField): PropertyField[] => (f.key === 'top_level_id' ? []
        : f.key === 'base_offset' ? [f, PROPERTY_FIELD_DEFS.height]
          : f.key === 'top_offset' && top ? [{ ...top, group: 'geometry' }, f] : [f]);
      own.splice(0, own.length, ...own.flatMap(at));
    }
    // The slopes of one roof are in its edge table (RoofEdgesPanel), a slab's arrow in SlabSlopePanel; their raw text is for the file
    const inTable = (key: string) => key === 'slope_arrow' || firstData.tableName === 'roof' && (key === 'edge_slopes' || (key === 'profile' && csv.roof_type !== 'extrusion') || (key === 'slope' && isSingleSelection));
    return own.filter(f => !inTable(f.key)).filter(f => f.key === 'height' && spans || (!mixedTables || shared(f.key)) && !hideMep(f.key)).map(f => {
      if (f.key === 'top_level_id' || f.key === 'base_level_id') return { ...f, options: levelOptions };
      if (f.key === 'system_type' && systemOptions.length > 0) return { ...f, options: systemOptions };
      if (f.optionsFor) return { ...f, options: f.optionsFor(csv, i18n.language) };
      return f;
    });
  })();

  /** A field takes what every selected element can (a door: its own wall). */
  const limitOf = (f: PropertyField): LengthLimit | undefined => {
    if (f.type !== 'number') return undefined;
    if (f.unit !== 'm') return POSITIVE_FIELDS.has(f.key) ? { positive: true } : undefined;
    const elements = [...selectedData.keys()].flatMap(sid => state.document?.elements.get(idOnLevel(sid, state.document.levelId)) ?? []);
    return fieldLimit(f.key, [...tables], elements, state, projectUnit);
  };

  const grouped: { labelKey: string; fields: PropertyField[] }[] = [];
  const fieldsByGroup = new Map<string, PropertyField[]>();
  for (const f of fields) {
    const list = fieldsByGroup.get(f.group) ?? [];
    list.push(f);
    fieldsByGroup.set(f.group, list);
  }
  // A phone shows half a panel: the sizes come first there
  const groups = phone ? [...PROPERTY_GROUPS].sort((a, b) => Number(b.key === 'geometry') - Number(a.key === 'geometry')) : PROPERTY_GROUPS;
  for (const g of groups) {
    const gFields = fieldsByGroup.get(g.key);
    if (gFields && gFields.length > 0) {
      grouped.push({ labelKey: g.labelKey, fields: gFields });
    }
  }

  const toggleGroup = (label: string) => {
    setCollapsed(prev => {
      const next = new Set(prev);
      if (next.has(label)) next.delete(label);
      else next.add(label);
      return next;
    });
  };

  return (
    <>
      {/* Header */}
      <div className="relative shrink-0 border-b border-border/50 px-3 pb-2 pt-2.5">
        <div className="flex items-center gap-2 pr-6">
          <span
            className="flex size-7 shrink-0 items-center justify-center rounded-md"
            style={{
              color: style?.color,
              backgroundColor: style?.color ? `color-mix(in srgb, ${style.color} 14%, transparent)` : undefined,
            }}
          >
            <Icon name={mixedTables ? 'default' : firstData.tableName} width={15} height={15} />
          </span>
          <span className="min-w-0 flex-1 truncate text-sm font-semibold tracking-tight">
            {mixedTables ? t('prop.multipleTypes')
              : isSingleSelection ? t(`layer.${firstData.tableName}`, { defaultValue: style ? t(`display.${style.displayName}`) : firstData.tableName })
              : `${style ? t(`display.${style.displayName}`) : firstData.tableName} (${selectedData.size})`}
          </span>
          {isSingleSelection && (
            // The mark people use; the file id only as a fallback (full id on hover)
            <span className="shrink-0 rounded-sm bg-[var(--bg-input)] px-1.5 py-0.5 text-2xs text-muted-foreground tabular-nums" title={firstId} data-testid="selection-mark">
              {csv.number || shownName(csv.name) || toElementId(firstId)}
            </span>
          )}
        </div>
        <PanelClose className="absolute right-1.5 top-1.5 pointer-coarse:right-0 pointer-coarse:top-0" onClick={onClose ?? (() => dispatch({ type: 'CLEAR_SELECTION' }))} />
        {!editableSelection && !readonly && (
          <div className="mt-1 text-2xs text-muted-foreground" data-testid="prop-global">{t('notice.globalElement')}</div>
        )}
        {(selectedData.size > 1 || elsewhere > 0) && (
          <div className="mt-1 text-2xs text-muted-foreground" data-testid="prop-selected-count">
            {elsewhere > 0
              ? t('prop.elementsSelectedLevels', { count: selectedData.size + elsewhere, elsewhere })
              : t('prop.elementsSelected', { count: selectedData.size })}
          </div>
        )}
      </div>

      {showType && (
        <div className="flex shrink-0 items-center gap-1 border-b border-border/50 px-3 py-1.5" data-testid="prop-type-row">
          <Label className="w-[34px] shrink-0 text-2xs text-muted-foreground">{t('type.label')}</Label>
          <TypeSelect
            instanceTable={firstData.tableName}
            value={typeId}
            mixed={selectedTypeIds.size > 1}
            onChange={id => {
              dispatch({ type: 'SET_ELEMENT_TYPE', ids: [...selectedData.keys()], typeId: id });
              // Revit: the next placement of this category starts with the type last used
              rememberDrawingType(firstData.tableName, id);
            }}
            triggerClassName={cn(FIELD_SELECT, 'text-left')}
            disabled={readonly || !editableSelection}
          />
          {!readonly && (
            <Button variant="ghost" size="icon-xs" className="size-5 shrink-0 text-muted-foreground"
              title={t(elementType ? 'type.edit' : 'type.editNone')} aria-label={t('type.edit')} data-testid="edit-type"
              // Without a type there is none to edit: opening another would change its walls
              disabled={!elementType}
              onClick={() => setTypeDialogOpen(true)}>
              <Pencil className="size-3" />
            </Button>
          )}
        </div>
      )}
      {showType && (
        <EditTypeDialog
          open={typeDialogOpen}
          instanceTable={firstData.tableName}
          typeId={typeId}
          onClose={() => setTypeDialogOpen(false)}
          // Revit: OK with another type picked (a duplicate, one from the library) gives it to the selection
          onApplied={id => {
            if (!id || id === typeId || readonly) return;
            dispatch({ type: 'SET_ELEMENT_TYPE', ids: [...selectedData.keys()], typeId: id });
            rememberDrawingType(firstData.tableName, id);
          }}
        />
      )}

      {/* Mesh fallback indicator */}
      {csv.mesh_file && (
        <div className="mx-3 my-1.5 flex shrink-0 items-center gap-1.5 rounded-md border border-amber-500/30 bg-amber-500/10 px-2 py-1">
          <span className="text-2xs text-warning">{t('prop.meshFallback')}</span>
          <span className="ml-auto max-w-[120px] truncate text-2xs text-muted-foreground" title={csv.mesh_file}>{csv.mesh_file}</span>
        </div>
      )}

      {/* Property groups */}
      <ScrollArea className="min-h-0 flex-1">
        {isSingleSelection && <ElementWarnings id={firstId} />}
        {isSingleSelection && <LineLengthRow id={firstId} editable={!readonly} inputClass={FIELD_INPUT} />}
        {isSingleSelection && <ModulePropertyPanel id={firstId} table={firstData.tableName} editable={!readonly && editableSelection} />}
        <div className="py-0.5 phone:pb-16">
          {grouped.map((group, gi) => {
            const isCollapsed = collapsed.has(group.labelKey);
            return (
              <Collapsible key={group.labelKey} open={!isCollapsed} onOpenChange={() => toggleGroup(group.labelKey)}>
                <CollapsibleTrigger className={cn(
                  'flex w-full cursor-pointer items-center border-none bg-foreground/[0.05] px-3 py-1.5 text-left text-2xs font-semibold text-muted-foreground transition-colors hover:bg-foreground/[0.08] hover:text-foreground',
                  gi > 0 && 'mt-1',
                )}>
                  <span>{t(group.labelKey)}</span>
                  <ChevronRight className={cn('ml-auto size-3.5 shrink-0 text-muted-foreground transition-transform', !isCollapsed && 'rotate-90')} />
                </CollapsibleTrigger>
                <CollapsibleContent>
                  <div className="px-3 pb-1.5 pt-1">
                    {group.fields.map(f => (
                      <PropertyRow
                        key={f.key}
                        field={f}
                        value={(f.key === 'name' && shownName(csv.name)) || shownCsv[f.key] || (f.key === 'paper_size' && isSingleSelection && firstData.tableName === 'text_note' ? String(Math.round(textNoteSize(csv) / paper(1) * 10) / 10) : '') || (f.key === 'base_level_id' && isSingleSelection ? globalBaseLevel(csv, levels)?.id : '') || ''}
                        editable={!readonly && editable(f.key) && f.type !== 'readonly'}
                        mixed={!isSingleSelection && csv[f.key] === undefined && rows.some(r => (r[f.key] ?? '') !== '')}
                        typeState={isSingleSelection ? typeParamState(firstData.tableName, shownCsv, f.key, types) : null}
                        onResetToType={elementType ? () => handleChange(f.key, typeValues(elementType)[f.key] ?? '') : undefined}
                        onChange={handleChange}
                        projectUnit={projectUnit}
                        t={(key: string, fallback?: string) => t(key, { defaultValue: fallback }) as string}
                        table={firstData.tableName}
                        rowAttrs={csv}
                        limit={limitOf(f)}
                      />
                    ))}
                  </div>
                </CollapsibleContent>
              </Collapsible>
            );
          })}
          {isSingleSelection && <QuantitiesSection selectionId={firstId} />}
        </div>
      </ScrollArea>
    </>
  );
}

/** The row with the height its base and top give it. */
function withSpanHeight(csv: CsvRow, base: Level, levels: Level[]): CsvRow {
  const h = spanHeight({ attrs: csv }, base, levels);
  return h === undefined ? csv : { ...csv, height: String(Number(h.toFixed(6))) };
}

/** Values shared by every row; keys where the rows differ are left out. */
function commonValues(rows: CsvRow[]): CsvRow {
  const out: CsvRow = {};
  const keys = new Set(rows.flatMap(r => Object.keys(r)));
  for (const k of keys) {
    const v = rows[0][k] ?? '';
    if (rows.every(r => (r[k] ?? '') === v)) out[k] = v;
  }
  return out;
}

// ─── Property Row ────────────────────────────────────────────────────────────

/** Without these an element has no size: an emptied box takes its value back. */
const NEEDED_FIELDS = new Set(['thickness', 'width', 'height', 'size_x', 'position', 'step_count']);

function PropertyRow({
  field: f,
  value,
  editable,
  mixed,
  typeState,
  onResetToType,
  onChange,
  projectUnit,
  t,
  table,
  rowAttrs,
  limit,
}: {
  field: PropertyField;
  value: string;
  editable: boolean;
  /** Multi-selection whose elements disagree on this field. */
  mixed?: boolean;
  /** 'type' = value comes from the element's type; 'override' = the element overrides it. */
  typeState?: 'type' | 'override' | null;
  onResetToType?: () => void;
  onChange: (key: string, value: string) => void;
  projectUnit: ProjectUnit;
  t: (key: string, fallback?: string) => string;
  /** Table and values of the (first) selected row, for MEP size fields. */
  table?: string;
  rowAttrs?: Record<string, string>;
  /** What a number field takes. */
  limit?: LengthLimit;
}) {
  const label = t(`field.${f.label}`, f.label);
  // Length fields are tagged with `unit: 'm'` in the registry; substitute the
  // display unit at render time (LengthInput converts; what is stored stays in
  // the project's unit). Non-length units (°, etc.) pass through unchanged.
  const renderedUnit = f.unit === 'm' ? shownUnitLabel(projectUnit, f.kind) : f.unit;
  const mixedLabel = t('prop.mixed', 'Mixed');

  return (
    <div className="-mx-1 flex items-center gap-2 rounded-md px-1 py-[3px] transition-colors hover:bg-foreground/[0.03]">
      <span className="flex w-[72px] shrink-0 items-center gap-0.5 truncate text-2xs text-muted-foreground" title={label}>
        <Label nested className="truncate">{label}</Label>
        {typeState === 'type' && (
          <span className="size-1 shrink-0 rounded-full bg-primary/60" title={t('type.fromType')} data-testid={`from-type-${f.key}`} />
        )}
        {typeState === 'override' && (
          editable && onResetToType ? (
            <button type="button" className="inline-flex shrink-0 cursor-pointer border-none bg-transparent p-0 text-warning hover:text-foreground"
              title={t('type.override')} aria-label={t('type.override')} onClick={onResetToType} data-testid={`reset-type-${f.key}`}>
              <RotateCcw className="size-2.5" />
            </button>
          ) : (
            <span className="size-1 shrink-0 rounded-full bg-amber-500" title={t('type.override')} />
          )
        )}
      </span>
      <div className="flex min-w-0 flex-1 items-center justify-end gap-1">
        {editable && (f.key === 'top_level_id' || f.key === 'base_level_id' || f.key === 'level_id') ? (
          <LevelSelect
            value={value}
            onValueChange={(v) => onChange(f.key, v)}
            triggerClassName={FIELD_SELECT}
          />
        ) : f.type === 'readonly' || !editable ? (
          <span className="truncate px-1.5 text-right text-2xs tabular-nums text-muted-foreground">
            {value !== '' ? (f.unit === 'm' ? toShown(value, projectUnit, f.kind) : f.key === 'top_level_id' ? f.options?.find(o => o.value === value)?.label ?? value : value) : <span className="text-muted-foreground">{mixed ? mixedLabel : <>&mdash;</>}</span>}
            {value !== '' && f.type === 'readonly' && f.unit === 'm' && <span className="ml-1 select-none text-2xs text-muted-foreground">{renderedUnit}</span>}
          </span>
        ) : f.type === 'select' && f.options ? (
          <Select value={value} onValueChange={(v) => { if (v) onChange(f.key, v); }}>
            <SelectTrigger className={FIELD_SELECT}>
              <span className="truncate">{(() => {
                if (mixed) return <span className="text-muted-foreground">{mixedLabel}</span>;
                const o = f.options!.find(o => o.value === value);
                // system_type labels are user-defined project names, not i18n keys.
                const labelOf = (lbl: string) => f.key === 'system_type' ? lbl : t(`option.${lbl}`, lbl);
                return o ? labelOf(o.label) : value;
              })()}</span>
            </SelectTrigger>
            <SelectContent>
              {!f.options.some(o => o.value === value) && value && (
                <SelectItem value={value}>{value}</SelectItem>
              )}
              {f.options.map(o => (
                <SelectItem key={o.value} value={o.value}>{f.key === 'system_type' ? o.label : t(`option.${o.label}`, o.label)}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        ) : isMepSizeField(table, f.key) && !mixed ? (
          <MepSizeInput table={table!} sizeKey={f.key} attrs={rowAttrs ?? {}} value={value} unit={projectUnit}
            onChange={v => onChange(f.key, v)} className={FIELD_INPUT} />
        ) : f.type === 'number' ? (
          <>
            <NumberField unit={f.unit === 'm' ? projectUnit : undefined}
              kind={f.kind}
              className={FIELD_INPUT}
              // An unset offset is 0 (base / top / height offsets), shown as such
              value={value === '' && !mixed && /_offset$/.test(f.key) ? '0' : value}
              onCommit={v => onChange(f.key, v)}
              allowEmpty={!NEEDED_FIELDS.has(f.key)}
              limit={limit}
              integer={isCount(f)}
              testId={`prop-${f.key}`}
              placeholder={mixed ? mixedLabel : undefined}
              step={f.step}
              min={f.unit === 'm' && f.min !== undefined ? f.min * unitsPerMetreOf(projectUnit) : f.min ?? (NON_NEGATIVE_FIELDS.has(f.key) ? 0 : undefined)}
              max={f.max}
            />
            <span className="w-4 shrink-0 select-none text-left text-2xs text-muted-foreground">{renderedUnit ?? ''}</span>
          </>
        ) : table === 'text_note' && f.key === 'text' && !mixed ? (
          <TextLinesInput
            className={FIELD_INPUT}
            aria-label={label}
            value={noteToTyped(value)}
            onCommit={v => onChange(f.key, typedToNote(v))}
            data-testid={`prop-${f.key}`}
          />
        ) : (
          <TextInput
            className={FIELD_INPUT}
            value={value}
            placeholder={mixed ? mixedLabel : undefined}
            onCommit={v => onChange(f.key, v)}
            data-testid={`prop-${f.key}`}
          />
        )}
      </div>
    </div>
  );
}
