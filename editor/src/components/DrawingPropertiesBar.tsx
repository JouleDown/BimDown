import { systemLabel } from '../model/displayNames.ts';
import { useTranslation } from 'react-i18next';
import { useEditorState, useEditorDispatch } from '../state/EditorContext.tsx';
import { VERTICAL, spanHeight, withHeight } from '../schedule/quantities.ts';
import { LAYER_STYLES } from '../types.ts';
import { TextInput } from './TextInput.tsx';
import { Icon } from './Icons.tsx';
import { LevelSelect } from './LevelSelect.tsx';
import { MepSizeInput, isMepSizeField } from '../mep/MepSizeInput.tsx';
import { NumberField } from './LengthInput.tsx';
import { getElementModule } from '../elements/registry.ts';
import { VERTICAL_MODE_KEY } from '../tools/drawLineTool.ts';
import { systemFitsTable } from '../model/mepTopology.ts';
import { getProjectUnits, shownUnitLabel, unitsPerMetreOf } from '../utils/units.ts';
import { lengthLimitOf } from '../utils/lengthText.ts';
import { isCount } from '../elements/_propertyFields.ts';
import { POSITIVE_FIELDS } from '../geometry/modelChecks.ts';
import { MODIFY_BAR_TOOLS } from './ModifyOptionsBar.tsx';
import GridDrawOptionsBar from './GridDrawOptionsBar.tsx';
import { TypeSelect } from './TypeSelect.tsx';
import { getDrawingFields, type DrawingField } from '../model/drawingSchema.ts';
import { isWallDrawTable, withNewOptions } from '../tools/wallDrawTool.ts';
import { useLayoutEffect, useMemo, useState } from 'react';
import { withNewPoint } from '../tools/drawPointTool.ts';
import { STARTER_KEY_ATTR } from '../elements/equipment.tsx';
import { getStarter, rememberStarter } from '../elements/equipment_starters.ts';
import { startingAttrs } from '../state/editorReducer.ts';
import { useWallItems } from './WallDrawOptionsBar.tsx';
import { SnapOnlyBar, useSnapItem } from './SnapSettingsPanel.tsx';
import { useStairItems } from '../elements/StairPropertyPanel.tsx';
import { useMepItems } from '../mep/MepOverlay.tsx';
import { DoorGlyph, doorAngle, doorOpenings } from './DoorOpening.tsx';
import OptionsBar, { BarChoice, BarSelect, BarToggle, BOX, boxClass, type BarItem, type Place } from './OptionsBar.tsx';
import { rowOf, sameValue, SPEAKS } from './barRow.ts';
import EditTypeDialog from './EditTypeDialog.tsx';
import { findType, isTypedTable, typeParamKeys, unusedParamsOf } from '../model/types/catalog.ts';
import { drawingAttrsForType, rememberDrawingType, typeForShape } from '../model/types/drawingType.ts';
import { TagAllButton } from './AnnotationTools.tsx';
import { rampSpan } from '../geometry/rampSlope.ts';
import { RampDrawSlope, drawnRun } from './RampSlopePanel.tsx';

const HEIGHT: DrawingField = { key: 'height', label: 'Height', type: 'number', unit: 'm', min: 0.1, step: 0.1 };
const DEVICE_FIELDS = new Set(['equipment_type', 'terminal_type', 'system_type']);
const SPAN_FIELDS = new Set(['base_offset', 'top_level_id', 'height']);

/** Left empty, a curtain wall takes them from its type's spacing. */
const GRID_COUNT = new Set(['u_grid_count', 'v_grid_count']);

export default function DrawingPropertiesBar() {
  const { t, i18n } = useTranslation();
  const state = useEditorState();
  const dispatch = useEditorDispatch();
  const [typeDialogOpen, setTypeDialogOpen] = useState(false);

  const target = state.drawingTarget;
  // What the tool started with, for the mark on what was changed since. (Not anew for every element drawn.)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const started = useMemo(() => (target ? startingAttrs(state, target) : {}), [target, state.currentLevel]);
  const wallItems = useWallItems(), stairItems = useStairItems(), mepItems = useMepItems(), snap = useSnapItem();

  // A setting changed in the middle of a wall, or of a device under the pointer, shows at once, not when the pointer moves next
  useLayoutEffect(() => {
    const next = state.activeTool === 'draw_point' ? withNewPoint(state)
      : state.activeTool === 'draw_line' && isWallDrawTable(state.drawingTarget?.tableName) && withNewOptions(state);
    if (next) dispatch({ type: 'SET_DRAWING_STATE', state: next });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.drawingAttrs]);

  if (!target) return state.activeTool === 'draw_grid' ? <GridDrawOptionsBar /> : state.viewMode === '2d' && MODIFY_BAR_TOOLS.has(state.activeTool) ? null : <SnapOnlyBar />;

  const levels = state.project?.levels ?? [];
  // Inject project-level mep_system options at render time, filtered to the
  // systems this table can carry (a duct sees air systems, a pipe water).
  // When no matching systems exist we leave options undefined so the field
  // degrades to a text input rather than showing an empty dropdown.
  const systemOptions = (state.project?.mepSystems ?? [])
    .filter(s => systemFitsTable(s, target.tableName))
    .map(s => ({ value: s.system_type, label: systemLabel(s) }));
  const typed = isTypedTable(target.tableName);
  const drawingTypeId = state.drawingAttrs.type_id ?? '';
  // Walls and columns are drawn by their height: it becomes the offset from the top level
  const base = VERTICAL.has(target.tableName) ? levels.find(l => l.id === state.currentLevel) : undefined;
  // With a type picked, its parameters come from the type (Edit Type changes them).
  const run = target.tableName === 'ramp' ? drawnRun(state.drawingState, getProjectUnits(state)) : 0;
  const rampEnd = run > 0 ? Number(rampSpan({ start_z: state.drawingAttrs.start_z ?? '0' }, run).end.toFixed(3)) : null;
  const typeKeys = new Set(drawingTypeId ? typeParamKeys(target.tableName) : []);
  const template = getStarter(state.drawingAttrs[STARTER_KEY_ATTR]);
  const unused = unusedParamsOf(target.tableName, state.drawingAttrs);
  const fields = getDrawingFields(target.tableName, levels, target.variantId)
    // A template says what the device is and which systems it is on
    .filter(f => !(template && DEVICE_FIELDS.has(f.key)))
    // A new door opens to the side the pointer is on
    .filter(f => !typeKeys.has(f.key) && !unused.includes(f.key) && !(target.tableName === 'door' && (f.key === 'swing_side' || (f.key === 'hinge_position' && !doorOpenings(state.drawingAttrs.operation)[0]?.hinge))))
    .map(f =>
      f.key === STARTER_KEY_ATTR && target.variantId === 'array' ? { ...f, options: f.options?.filter(o => o.value) } :
      f.key === 'system_type' && systemOptions.length > 0
        ? { ...f, options: systemOptions }
        : f.key === 'top_offset' && base ? HEIGHT : f.optionsFor ? { ...f, options: f.optionsFor(state.drawingAttrs, i18n.language) } : f,
    );
  if (fields.length === 0 && !typed) return <SnapOnlyBar />;

  const projectUnit = getProjectUnits(state);

  const style = LAYER_STYLES[target.tableName];
  const span = base && spanHeight({ attrs: state.drawingAttrs }, base, levels);
  const attrs = span === undefined ? state.drawingAttrs : { ...state.drawingAttrs, height: String(Number(span.toFixed(6))) };

  const handleChange = (key: string, value: string) => {
    if (base && SPAN_FIELDS.has(key)) {
      const { height, ...rest } = attrs;
      // A new top level: the wall ends there; back to its own level it keeps its height
      const next = key === 'height' || (key === 'top_level_id' && value === base.id)
        ? { ...rest, ...withHeight({ attrs: rest }, { ...(key === 'height' ? {} : { [key]: value }), height: key === 'height' ? value : height ?? '' }, base, levels) }
        : { ...rest, [key]: value, ...(key === 'top_level_id' ? { top_offset: '0' } : {}) };
      if (!((spanHeight({ attrs: next }, base, levels) ?? 1) > 1e-6)) return { key: 'notice.topBelowBase' };
      dispatch({ type: 'SET_DRAWING_ATTRS', attrs: next });
      return;
    }
    if (key === STARTER_KEY_ATTR) rememberStarter(target.tableName, target.variantId, value);
    const ruled = getElementModule(target.tableName)?.attrChangeRules?.(attrs, { [key]: value });
    const next = { ...state.drawingAttrs, ...ruled, [key]: value };
    const other = key === 'roof_type' ? typeForShape(target.tableName, next, types) : undefined;
    dispatch({ type: 'SET_DRAWING_ATTRS', attrs: other ? drawingAttrsForType(target.tableName, next, other, types) : next });
  };

  const types = state.project?.types;
  const pickType = (typeId: string, catalog = types) => {
    rememberDrawingType(target.tableName, typeId);
    // First use of a starter type: write the catalog so the new elements' type_id resolves.
    if (typeId && catalog && !catalog.saved) dispatch({ type: 'SET_TYPES', types: { ...catalog, saved: true, fromDisk: false } });
    dispatch({ type: 'SET_DRAWING_ATTRS', attrs: drawingAttrsForType(target.tableName, state.drawingAttrs, typeId, catalog) });
  };

  // Vertical-pipe toggle: only for MEP topo-line tables (duct / pipe / conduit / cable_tray).
  const elMod = getElementModule(target.tableName);
  const variant = target.variantId ? elMod?.toolbarVariants?.find(v => v.id === target.variantId) : undefined;
  const supportsVertical = elMod?.archetype === 'topo-line';
  const verticalOn = attrs[VERTICAL_MODE_KEY] === 'true';
  const toggleVertical = () => {
    const next = { ...state.drawingAttrs };
    if (verticalOn) delete next[VERTICAL_MODE_KEY];
    else next[VERTICAL_MODE_KEY] = 'true';
    dispatch({ type: 'SET_DRAWING_ATTRS', attrs: next });
    // Reset any in-progress 2-click placement so we don't leave a dangling start point.
    dispatch({ type: 'SET_DRAWING_STATE', state: null });
  };

  // As the tool started, with the type picked since
  const start = drawingAttrsForType(target.tableName, started, drawingTypeId, types);
  const startSpan = base && spanHeight({ attrs: start }, base, levels);
  const changed = (key: string) => key === 'height' && span !== undefined ? !sameValue(String(span), String(startSpan)) : !sameValue(attrs[key], start[key]);

  const fieldItem = (f: DrawingField): BarItem => {
    const label = t(`field.${f.label}`, f.label), isLength = f.type === 'number' && f.unit === 'm';
    const mepSize = isMepSizeField(target.tableName, f.key);
    const unit = mepSize ? undefined : isLength ? shownUnitLabel(projectUnit, f.kind) : f.unit;
    return {
      id: f.key, label, unit, changed: changed(f.key),
      short: f.type === 'select' && f.options?.length && SPEAKS.has(f.key) ? undefined : t(`drawing.short.${f.label}`, label),
      // Lengths all have the unit of the screen; heights over zero, angles and slopes have their own
      unitInRow: !!f.unit && (!isLength || f.kind === 'elevation'),
      control: place => fieldControl(f, place, unit ? `${label} (${unit})` : label, label),
    };
  };

  const fieldControl = (f: DrawingField, place: Place, title: string, label: string) => {
    const value = attrs[f.key] ?? '', set = (v: string) => handleChange(f.key, v);
    if (f.key === 'top_level_id') return <LevelSelect value={value} onValueChange={set} size="sm" triggerClassName={`${BOX} gap-1 ${place === 'more' ? 'w-full' : 'min-w-16 max-w-32'}`} />;
    if (f.key === 'hinge_position' && target.tableName === 'door') {
      // Drawn as the door under the pointer is
      const door = state.drawingState?.preview?.[0], swing = door?.attrs.swing_side === 'right' ? 'right' : 'left';
      return <BarChoice label={label} value={value || 'start'} onChange={set}
        options={(['start', 'end'] as const).map(hinge => ({ value: hinge, label: t(`door.opening.${hinge}.${swing}`), testId: `draw-hinge-${hinge}`, icon: <DoorGlyph hinge={hinge} swing={swing} angle={doorAngle(door)} /> }))} />;
    }
    if (f.type === 'select' && f.options) {
      // System names are the project's own, not ours to translate
      return <BarSelect place={place} value={value} title={label} onChange={set} testId={`draw-${f.key}`}
        options={f.options.map(o => ({ value: o.value, label: f.key === 'system_type' ? o.label : t(`option.${o.label}`, o.label) }))} />;
    }
    if (isMepSizeField(target.tableName, f.key)) {
      return <MepSizeInput table={target.tableName} sizeKey={f.key} attrs={attrs} value={value} unit={projectUnit} onChange={set} className={boxClass(place)} bare={place === 'row'} />;
    }
    if (f.type !== 'number') return <TextInput className={`${BOX} ${place === 'more' ? 'w-full' : 'w-28'}`} value={value} title={title} onCommit={set} data-testid={`draw-${f.key}`} />;
    // Left empty, a ramp ends as high as 1:12 takes it: the height shown there
    const auto = f.key === 'end_z' && target.tableName === 'ramp';
    return (
      <NumberField unit={f.unit === 'm' ? projectUnit : undefined} kind={f.kind} className={boxClass(place, isCount(f) ? 'w-10' : undefined)} title={title}
        value={value} onCommit={set} integer={isCount(f)} testId={`draw-${f.key}`} step={f.step}
        limit={f.unit === 'm' ? lengthLimitOf(target.tableName, f.key, projectUnit, attrs.kind) : { positive: POSITIVE_FIELDS.has(f.key) }}
        allowEmpty={auto || GRID_COUNT.has(f.key)}
        placeholder={auto && rampEnd !== null ? String(rampEnd) : GRID_COUNT.has(f.key) ? t('stair.calc.auto') : undefined}
        min={f.unit === 'm' && f.min !== undefined ? f.min * unitsPerMetreOf(projectUnit) : f.min} max={f.max} />
    );
  };

  const items: BarItem[] = fields.map(fieldItem);
  if (typed) {
    const none = !findType(types, drawingTypeId);
    items.unshift(
      { id: 'type', label: t('type.label'), gives: { min: 88, wide: 144 }, control: () => (
        <div className="flex min-w-0 items-center" data-testid="drawing-type">
          <TypeSelect instanceTable={target.tableName} value={drawingTypeId} onChange={id => pickType(id)} size="sm" triggerClassName={`${BOX} w-36 min-w-0 shrink gap-1 pr-1.5`} />
        </div>
      ) },
      { id: 'edit_type', label: t('type.label'), control: () => (
        <button type="button" disabled={none} title={none ? t('type.editNone') : undefined} data-testid="drawing-type-edit" onClick={() => setTypeDialogOpen(true)}
          className="h-7 cursor-pointer rounded-md px-2 text-xs text-primary hover:bg-accent disabled:cursor-default disabled:opacity-40">{t('type.edit')}</button>
      ) },
    );
  }
  if (isWallDrawTable(target.tableName) && state.activeTool === 'draw_line') items.push(...wallItems);
  if (supportsVertical) {
    items.push({ id: 'vertical', label: t('drawing.vertical'), changed: verticalOn, control: () => (
      <BarToggle on={verticalOn} onChange={toggleVertical} label={t('drawing.vertical')} title={t(verticalOn ? 'drawing.verticalOn' : 'drawing.verticalOff')} />
    ) });
  }
  if (target.tableName === 'ramp') items.push({ id: 'ramp_slope', label: t('field.Slope'), short: t('field.Slope'), control: () => <RampDrawSlope /> });
  if (target.tableName === 'tag') items.push({ id: 'tag_all', label: t('annot.tagAll'), control: () => <TagAllButton /> });
  if (target.tableName === 'stair' && target.variantId !== 'sketch') items.push(...stairItems);
  items.push(...mepItems);

  const row = rowOf(target.tableName, target.variantId), at = new Map(row.map((id, i) => [id, i]));
  const ordered = [
    ...items.filter(i => at.has(i.id)).sort((a, b) => at.get(a.id)! - at.get(b.id)!).map(i => ({ ...i, row: true })),
    ...(snap ? [snap] : []),
    ...items.filter(i => !at.has(i.id)).sort((a, b) => Number(b.id === 'edit_type') - Number(a.id === 'edit_type')),
  ];
  return (
    <OptionsBar tool={`${target.tableName}:${target.variantId ?? ''}`} items={ordered}
      icon={<Icon name={variant?.iconName ?? target.tableName} width={20} height={20} />}
      name={variant ? t(variant.label) : style ? t(`display.${style.displayName}`) : target.tableName}>
      {typed && (
        <EditTypeDialog open={typeDialogOpen} instanceTable={target.tableName} typeId={drawingTypeId}
          onClose={() => setTypeDialogOpen(false)} onApplied={(id, catalog) => pickType(id, catalog)} />
      )}
    </OptionsBar>
  );
}
