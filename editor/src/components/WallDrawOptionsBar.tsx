/**
 * Wall placement options among the drawing settings (Revit's Draw panel +
 * options bar): draw mode, chain, location line and offset. Values live in
 * reserved `__` drawingAttrs keys (never persisted, see wallDrawTool.ts).
 */
import { useTranslation } from 'react-i18next';
import { AlignCenterHorizontal, AlignEndHorizontal, AlignStartHorizontal, MousePointerClick, Slash, Spline, Square } from 'lucide-react';
import { useEditorDispatch, useEditorState } from '../state/EditorContext.tsx';
import { WALL_OPT, forMode, wallDrawOptions, withWallDrawOption, type WallDrawMode } from '../tools/wallDrawTool.ts';
import { LengthInput } from './LengthInput.tsx';
import { lengthLimitOf } from '../utils/lengthText.ts';
import { getProjectUnits, shownUnitLabel } from '../utils/units.ts';
import { BarChoice, BarSelect, boxClass, switchItem, type BarItem } from './OptionsBar.tsx';

const MODES: { mode: WallDrawMode; icon: typeof Slash; key: string }[] = [
  { mode: 'line', icon: Slash, key: 'drawing.modeLine' },
  { mode: 'rect', icon: Square, key: 'drawing.modeRect' },
  { mode: 'arc', icon: Spline, key: 'drawing.modeArc' },
  { mode: 'pick', icon: MousePointerClick, key: 'drawing.modePick' },
];

const LOCATIONS = [
  { value: 'center', icon: AlignCenterHorizontal, key: 'drawing.locCenter' },
  { value: 'exterior', icon: AlignStartHorizontal, key: 'drawing.locExterior' },
  { value: 'interior', icon: AlignEndHorizontal, key: 'drawing.locInterior' },
] as const;

export function useWallItems(): BarItem[] {
  const { t } = useTranslation();
  const state = useEditorState();
  const dispatch = useEditorDispatch();
  const attrs = state.drawingAttrs, unit = getProjectUnits(state);
  const opts = wallDrawOptions(attrs);
  const set = (key: string, value: string) => dispatch({ type: 'SET_DRAWING_ATTRS', attrs: withWallDrawOption(state.drawingTarget!.tableName, attrs, key, value) });
  const setMode = (mode: string) => {
    if (mode === opts.mode) return;
    set(WALL_OPT.mode, mode);
    dispatch({ type: 'SET_DRAWING_STATE', state: forMode(state.drawingState, mode as WallDrawMode) });
  };
  return [
    { id: 'wall_modes', label: t('drawing.mode'), changed: opts.mode !== 'line', control: () => (
      <BarChoice label={t('drawing.mode')} value={opts.mode} onChange={setMode} options={MODES.map(({ mode, icon: I, key }) => ({ value: mode, label: t(key), icon: <I size={14} /> }))} />
    ) },
    { id: 'wall_loc', label: t('drawing.locationLine'), changed: opts.loc !== 'center', control: place => (
      <BarSelect place={place} icon value={opts.loc} title={t('drawing.locationLine')} testId="wall-loc" onChange={v => set(WALL_OPT.loc, v)}
        options={LOCATIONS.map(l => ({ value: l.value, label: t(l.key), icon: <l.icon size={14} aria-hidden /> }))} />
    ) },
    { id: 'wall_offset', label: t('drawing.offset'), short: t('drawing.offset'), unit: shownUnitLabel(unit), changed: opts.offset !== 0, control: place => (
      <LengthInput unit={unit} className={boxClass(place)} value={String(opts.offset)} title={t('drawing.offsetHint')} testId="wall-offset"
        onCommit={v => set(WALL_OPT.offset, v)} limit={lengthLimitOf('wall', 'base_offset', unit)} step={0.05} />
    ) },
    switchItem('wall_chain', t('drawing.chainShort'), opts.chain, on => set(WALL_OPT.chain, String(on)), { changed: !opts.chain, title: t('drawing.chain') }),
  ];
}
