import { systemLabel } from '../model/displayNames.ts';
import { Label } from './ui/label';
import { useTranslation } from 'react-i18next';
import { useEditorState, useEditorDispatch } from '../state/EditorContext.tsx';
import { VERTICAL, spanHeight, withHeight } from '../schedule/quantities.ts';
import { getDrawingFields, type DrawingField } from '../model/drawingSchema.ts';
import { LAYER_STYLES, DISCIPLINE_COLORS } from '../types.ts';
import { TextInput } from './TextInput.tsx';
import { Select, SelectTrigger, SelectContent, SelectItem } from './ui/select';
import { Button } from './ui/button';
import { Separator } from './ui/separator';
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
import { cn } from '../lib/utils.ts';
import { isWallDrawTable } from '../tools/wallDrawTool.ts';
import WallDrawOptionsBar from './WallDrawOptionsBar.tsx';
import { SnapButton, SnapOnlyBar } from './SnapSettingsPanel.tsx';
import GridDrawOptionsBar from './GridDrawOptionsBar.tsx';
import { useState } from 'react';
import { Pencil } from 'lucide-react';
import { TypeSelect } from './TypeSelect.tsx';
import EditTypeDialog from './EditTypeDialog.tsx';
import { findType, isTypedTable, typeParamKeys } from '../model/types/catalog.ts';
import { drawingAttrsForType, rememberDrawingType } from '../model/types/drawingType.ts';
import { TagAllButton } from './AnnotationTools.tsx';
import { rampSpan } from '../geometry/rampSlope.ts';
import { RampDrawSlope, drawnRun } from './RampSlopePanel.tsx';
import { StairDrawHint } from '../elements/StairPropertyPanel.tsx';

const fieldInputClass = 'h-7 rounded-md border-input bg-transparent px-2 text-2xs tabular-nums focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50';

const HEIGHT: DrawingField = { key: 'height', label: 'Height', type: 'number', unit: 'm', min: 0.1, step: 0.1 };
const SPAN_FIELDS = new Set(['base_offset', 'top_level_id', 'height']);

export default function DrawingPropertiesBar() {
  const { t, i18n } = useTranslation();
  const state = useEditorState();
  const dispatch = useEditorDispatch();
  const [typeDialogOpen, setTypeDialogOpen] = useState(false);

  const target = state.drawingTarget;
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
  const fields = getDrawingFields(target.tableName, levels, target.variantId)
    // A new door opens to the side the pointer is on
    .filter(f => !typeKeys.has(f.key) && !(target.tableName === 'door' && f.key === 'swing_side'))
    .map(f =>
      f.key === 'system_type' && systemOptions.length > 0
        ? { ...f, options: systemOptions }
        : f.key === 'top_offset' && base ? HEIGHT : f.optionsFor ? { ...f, options: f.optionsFor(state.drawingAttrs, i18n.language) } : f,
    );
  if (fields.length === 0 && !typed) return <SnapOnlyBar />;

  const projectUnit = getProjectUnits(state);

  const style = LAYER_STYLES[target.tableName];
  const disciplineColor = DISCIPLINE_COLORS[target.discipline] || '#888';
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
    const ruled = getElementModule(target.tableName)?.attrChangeRules?.(attrs, { [key]: value });
    dispatch({ type: 'SET_DRAWING_ATTRS', attrs: { ...state.drawingAttrs, ...ruled, [key]: value } });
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

  return (
    <div
      data-dock
      data-canvas-overlay="bottom" className="options-bar absolute bottom-[80px] mid-free z-30 flex -translate-x-1/2 items-center gap-2 whitespace-nowrap glass-panel rounded-[10px] border border-border px-3 py-[5px] shadow-[var(--shadow-panel)] animate-in fade-in slide-in-from-bottom-1.5 duration-200"
      style={{ '--dp-color': disciplineColor } as React.CSSProperties}
    >
      <span className="flex shrink-0 items-center gap-1.5 text-2xs font-semibold select-none" style={{ color: disciplineColor }}>
        <Icon name={variant?.iconName ?? target.tableName} width={20} height={20} /> {variant ? t(variant.label) : style ? t(`display.${style.displayName}`) : target.tableName}
      </span>
      <Separator orientation="vertical" className="h-4" />
      {typed && (
        <div className="flex items-center gap-1" data-testid="drawing-type">
          <Label className="text-2xs text-muted-foreground">{t('type.label')}</Label>
          <TypeSelect
            instanceTable={target.tableName}
            value={drawingTypeId}
            onChange={id => pickType(id)}
            size="sm"
            triggerClassName={`${fieldInputClass} min-w-28 max-w-56 gap-1`}
          />
          <Button variant="ghost" size="icon-xs" className="size-[22px] text-muted-foreground"
            title={t(findType(types, drawingTypeId) ? 'type.edit' : 'type.editNone')} aria-label={t('type.edit')} disabled={!findType(types, drawingTypeId)} onClick={() => setTypeDialogOpen(true)}>
            <Pencil className="size-3" />
          </Button>
          <EditTypeDialog
            open={typeDialogOpen}
            instanceTable={target.tableName}
            typeId={drawingTypeId}
            onClose={() => setTypeDialogOpen(false)}
            onApplied={(id, catalog) => pickType(id, catalog)}
          />
        </div>
      )}
      {fields.map(f => (
        <div key={f.key} className="flex items-center gap-1.5">
          <Label className="text-2xs text-muted-foreground">{t(`field.${f.label}`, f.label)}</Label>
          {f.key === 'top_level_id' ? (
            <LevelSelect
              value={attrs[f.key] ?? ''}
              onValueChange={(v) => handleChange(f.key, v)}
              size="sm"
              triggerClassName={`${fieldInputClass} min-w-16 gap-1`}
            />
          ) : f.type === 'select' && f.options ? (
            <Select
              value={attrs[f.key] ?? ''}
              onValueChange={(v) => { if (v) handleChange(f.key, v); }}
            >
              <SelectTrigger size="sm" className={`${fieldInputClass} min-w-16 gap-1`}>
                <span className="truncate">{(() => {
                  const o = f.options!.find(o => o.value === (attrs[f.key] ?? ''));
                  // system_type labels are user-defined project names, not i18n keys.
                  const labelOf = (lbl: string) => f.key === 'system_type' ? lbl : t(`option.${lbl}`, lbl);
                  return o ? labelOf(o.label) : attrs[f.key] ?? '';
                })()}</span>
              </SelectTrigger>
              <SelectContent>
                {f.options.map(o => (
                  <SelectItem key={o.value} value={o.value}>{f.key === 'system_type' ? o.label : t(`option.${o.label}`, o.label)}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          ) : isMepSizeField(target.tableName, f.key) ? (
            <MepSizeInput table={target.tableName} sizeKey={f.key} attrs={attrs} value={attrs[f.key] ?? ''} unit={projectUnit}
              onChange={v => handleChange(f.key, v)} className={`${fieldInputClass} w-[60px]`} />
          ) : f.type === 'number' ? (
            <div className="flex items-center gap-1">
              <NumberField unit={f.unit === 'm' ? projectUnit : undefined}
                kind={f.kind}
                className={`${fieldInputClass} w-[68px] text-right`}
                value={attrs[f.key] ?? ''}
                onCommit={v => handleChange(f.key, v)}
                limit={f.unit === 'm' ? lengthLimitOf(target.tableName, f.key, projectUnit, attrs.kind) : { positive: POSITIVE_FIELDS.has(f.key) }}
                integer={isCount(f)}
                testId={`draw-${f.key}`}
                step={f.step}
                // Left empty, a ramp ends as high as 1:12 takes it: the height shown there
                allowEmpty={f.key === 'end_z' && target.tableName === 'ramp'}
                placeholder={rampEnd !== null && f.key === 'end_z' ? String(rampEnd) : undefined}
                min={f.unit === 'm' && f.min !== undefined ? f.min * unitsPerMetreOf(projectUnit) : f.min}
                max={f.max}
              />
              {f.unit && <span className="text-2xs text-muted-foreground select-none">{f.unit === 'm' ? shownUnitLabel(projectUnit, f.kind) : f.unit}</span>}
            </div>
          ) : (
            <TextInput
              className={`${fieldInputClass} w-20`}
              value={attrs[f.key] ?? ''}
              placeholder={f.label}
              onCommit={v => handleChange(f.key, v)}
            />
          )}
        </div>
      ))}
      {isWallDrawTable(target.tableName) && state.activeTool === 'draw_line' && (
        <WallDrawOptionsBar fieldClass={fieldInputClass} unit={projectUnit} />
      )}
      {supportsVertical && (
        <>
          <Separator orientation="vertical" className="h-4" />
          <Button
            variant="ghost"
            size="sm"
            className={cn(
              'h-7 rounded-md px-2 text-2xs font-medium uppercase tracking-wide',
              verticalOn
                ? 'bg-[var(--dp-color)]/20 text-[var(--dp-color)] hover:bg-[var(--dp-color)]/30 hover:text-[var(--dp-color)]'
                : 'text-muted-foreground',
            )}
            onClick={toggleVertical}
            title={verticalOn ? t('drawing.verticalOn', 'Vertical mode — single click places a vertical pipe') : t('drawing.verticalOff', 'Switch to single-click vertical placement')}
            aria-pressed={verticalOn}
          >
            {t('drawing.vertical', 'Vertical')}
          </Button>
        </>
      )}
      {target.tableName === 'ramp' && <RampDrawSlope />}
      {target.tableName === 'tag' && <TagAllButton />}
      {target.tableName === 'stair' && target.variantId !== 'sketch' && <StairDrawHint />}
      <SnapButton />
      <Separator orientation="vertical" className="h-4" />
      <Button
        variant="ghost"
        size="icon-xs"
        className="size-[22px] text-muted-foreground pointer-coarse:hidden"
        onClick={() => {
          dispatch({ type: 'SET_TOOL', tool: 'select' });
          dispatch({ type: 'SET_DRAWING_TARGET', target: null });
          dispatch({ type: 'SET_DRAWING_STATE', state: null });
        }}
        title="Cancel (Esc)"
      >
        &#x2715;
      </Button>
    </div>
  );
}
