/**
 * Options bar of the modify tools (Revit's options bar): copy toggles, the
 * rotate centre / typed angle, mirror pick-or-draw, array count / spacing /
 * radial angle / group, offset distance. Bottom centre, like the drawing bar.
 */
import { metre } from '../annotation/geometry.ts';
import { useTranslation } from 'react-i18next';
import { useEditorDispatch, useEditorState } from '../state/EditorContext.tsx';
import { MODIFY_DEFAULTS, offsetDistanceOf, useModifyOptions, setModifyOptions, setOffsetDistance, type ModifyOptions } from '../tools/modifyOptions.ts';
import { pickRotateCenter } from '../tools/modifyTools.ts';
import { NumberInput } from './NumberInput.tsx';
import { LengthInput } from './LengthInput.tsx';
import { lengthLimitOf, typedUnit } from '../utils/lengthText.ts';
import OptionsBar, { BarChoice, BarToggle, BOX, boxClass, switchItem, type BarItem } from './OptionsBar.tsx';
import { useSnapItem, usesSnaps } from './SnapSettingsPanel.tsx';
import { getProjectUnits, shownUnitLabel } from '../utils/units.ts';
import { cn } from '../lib/utils.ts';

/** Tools with their options in this bar. */
export const MODIFY_BAR_TOOLS = new Set(['rotate', 'mirror', 'array', 'align', 'offset', 'paste']);

/** A value read off the plan: as wide with and without one, so that the bar holds still. */
const Reading = ({ children, testId }: { children?: string; testId: string }) => (
  <span className={cn('inline-block text-center text-xs tabular-nums text-foreground', testId === 'rotate-angle' ? 'w-12' : 'w-16')} data-testid={testId}>{children ?? '—'}</span>
);

export default function ModifyOptionsBar() {
  const { t } = useTranslation();
  const state = useEditorState();
  const dispatch = useEditorDispatch();
  const o = useModifyOptions();
  const snap = useSnapItem();
  const tool = state.activeTool;
  if (!MODIFY_BAR_TOOLS.has(tool) || state.viewMode !== '2d') return null;
  const ds = state.drawingState;
  const typed = ds?.typed?.length;
  const unit = getProjectUnits(state);
  const d = MODIFY_DEFAULTS;
  /** Another way of working starts the tool over. */
  const restart = (patch: Partial<ModifyOptions>) => { setModifyOptions(patch); dispatch({ type: 'SET_DRAWING_STATE', state: { points: [], cursor: null, modify: {} } }); };
  const toggle = (id: string, key: 'rotateCopy' | 'mirrorCopy' | 'offsetCopy' | 'arrayGroup' | 'renumberCopies', label: string, row = true) =>
    switchItem(id, label, o[key], on => setModifyOptions({ [key]: on }), { row, changed: o[key] !== d[key] });
  const copies = toggle('renumber-copies', 'renumberCopies', t('modify.renumber'), false);

  const items: BarItem[] = [];
  if (tool === 'rotate') {
    items.push(
      { id: 'center', label: t('modify.placeCenter'), row: true, control: () => <BarToggle on={!!ds?.modify?.pickCenter} onChange={() => pickRotateCenter(dispatch, ds)} label={t('modify.placeCenter')} testId="rotate-center" /> },
      { id: 'angle', label: t('modify.angle'), short: t('modify.angle'), row: true, control: () => <Reading testId="rotate-angle">{typed ? `${typed}°` : ds?.modify?.angle !== undefined ? `${ds.modify.angle}°` : undefined}</Reading> },
      toggle('rotate-copy', 'rotateCopy', t('modify.copy')),
    );
    if (o.rotateCopy) items.push(copies);
  } else if (tool === 'mirror') {
    items.push(
      { id: 'axis', label: t('modify.mirror'), row: true, changed: o.mirrorMode !== d.mirrorMode, control: () => (
        <BarChoice label={t('modify.mirror')} value={o.mirrorMode} onChange={v => restart({ mirrorMode: v as ModifyOptions['mirrorMode'] })}
          options={[{ value: 'pick', label: t('modify.pickAxis'), testId: 'mirror-pick' }, { value: 'draw', label: t('modify.drawAxis'), testId: 'mirror-draw' }]} />
      ) },
      toggle('mirror-copy', 'mirrorCopy', t('modify.copy')),
    );
    if (o.mirrorCopy) items.push(copies);
  } else if (tool === 'array') {
    items.push(
      { id: 'way', label: t('modify.array'), row: true, changed: o.arrayMode !== d.arrayMode, control: () => (
        <BarChoice label={t('modify.array')} value={o.arrayMode} onChange={v => restart({ arrayMode: v as ModifyOptions['arrayMode'] })}
          options={[{ value: 'linear', label: t('modify.linear'), testId: 'array-linear' }, { value: 'radial', label: t('modify.radial'), testId: 'array-radial' }]} />
      ) },
      { id: 'count', label: t('modify.count'), short: t('modify.count'), row: true, changed: o.arrayCount !== d.arrayCount, control: () => (
        <NumberInput className={cn(BOX, 'w-10 text-right')} value={String(o.arrayCount)} integer step={1} min={2} max={500} title={t('modify.count')} testId="array-count" onCommit={v => setModifyOptions({ arrayCount: Number(v) })} />
      ) },
      o.arrayMode === 'linear'
        ? { id: 'fit', label: t('modify.distance'), row: true, changed: o.arrayFit, control: () => (
          <BarChoice label={t('modify.distance')} value={o.arrayFit ? 'fit' : 'spacing'} onChange={v => setModifyOptions({ arrayFit: v === 'fit' })}
            options={[{ value: 'spacing', label: t('modify.spacing'), testId: 'array-spacing' }, { value: 'fit', label: t('modify.fit'), testId: 'array-fit' }]} />
        ) }
        : { id: 'sweep', label: t('modify.angle'), short: t('modify.angle'), unit: '°', unitInRow: true, row: true, changed: o.arrayAngle !== d.arrayAngle, control: () => (
          <NumberInput className={cn(BOX, 'w-12 text-right')} value={String(o.arrayAngle)} step={15} min={-360} max={360} title={t('modify.angle')} testId="array-angle"
            onCommit={v => { if (Number(v) === 0) return { key: 'input.notZero' }; setModifyOptions({ arrayAngle: Number(v) }); }} />
        ) },
      ...(o.arrayMode === 'linear' ? [{ id: 'typed', label: t('modify.distance'), row: true, control: () => <Reading testId="array-typed">{typed ? `${typed} ${typedUnit(typed, unit)}` : undefined}</Reading> }] : []),
      toggle('array-group', 'arrayGroup', t('modify.groupCopies'), false),
    );
    if (!o.arrayGroup) items.push(copies);
  } else if (tool === 'offset') {
    items.push(
      { id: 'distance', label: t('modify.distance'), short: t('modify.distance'), unit: typed ? typedUnit(typed, unit) : shownUnitLabel(unit), row: true, changed: o.offsetMetres !== d.offsetMetres, control: () => (typed
        ? <span className={cn(BOX, 'flex w-14 items-center justify-end border')}>{typed}</span>
        : <LengthInput limit={lengthLimitOf('offset', 'distance', unit)} unit={unit} className={boxClass('row')} value={String(offsetDistanceOf(o))} step={0.05} min={0.001 * metre()} title={t('modify.distance')} testId="offset-distance"
          onCommit={v => setOffsetDistance(Number(v))} />) },
      toggle('offset-copy', 'offsetCopy', t('modify.copy')),
    );
  } else if (tool === 'paste') items.push({ ...copies, row: true });
  if (snap && usesSnaps(state)) items.push(snap);
  return <OptionsBar tool={tool} testId="modify-options" name={t(`modify.${tool}`)} items={items} />;
}
