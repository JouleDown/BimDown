/**
 * Options bar of the modify tools (Revit's options bar): copy toggles, the
 * rotate centre / typed angle, mirror pick-or-draw, array count / spacing /
 * radial angle / group, offset distance. Bottom centre, like the drawing bar.
 */
import { metre } from '../annotation/geometry.ts';
import { useTranslation } from 'react-i18next';
import { useEditorDispatch, useEditorState } from '../state/EditorContext.tsx';
import { offsetDistanceOf, useModifyOptions, setModifyOptions, setOffsetDistance } from '../tools/modifyOptions.ts';
import { pickRotateCenter } from '../tools/modifyTools.ts';
import { NumberInput } from './NumberInput.tsx';
import { LengthInput } from './LengthInput.tsx';
import { lengthLimitOf, typedUnit } from '../utils/lengthText.ts';
import { SnapButton, usesSnaps } from './SnapSettingsPanel.tsx';
import { Separator } from './ui/separator';
import { getProjectUnits, shownUnitLabel } from '../utils/units.ts';
import { cn } from '../lib/utils.ts';

const fieldClass = 'h-7 w-16 rounded-lg border-input bg-transparent px-2 text-[11px] tabular-nums';
const chip = 'flex h-7 items-center rounded-md px-2 text-[11px] transition-colors cursor-pointer border-none';
const on = 'bg-[var(--accent-dim)] text-[var(--color-accent)]';
const off = 'bg-transparent text-muted-foreground hover:bg-accent hover:text-foreground';

/** Tools with their options in this bar. */
export const MODIFY_BAR_TOOLS = new Set(['rotate', 'mirror', 'array', 'align', 'offset', 'paste']);

function Toggle({ checked, onChange, label, testId }: { checked: boolean; onChange: (v: boolean) => void; label: string; testId?: string }) {
  return (
    <label className="flex cursor-pointer items-center gap-1 text-[11px] text-muted-foreground" data-testid={testId}>
      <input type="checkbox" className="accent-[var(--color-accent)]" checked={checked} onChange={e => onChange(e.target.checked)} />
      {label}
    </label>
  );
}

export default function ModifyOptionsBar() {
  const { t } = useTranslation();
  const state = useEditorState();
  const dispatch = useEditorDispatch();
  const o = useModifyOptions();
  const tool = state.activeTool;
  if (!MODIFY_BAR_TOOLS.has(tool) || state.viewMode !== '2d') return null;
  const ds = state.drawingState;
  const typed = ds?.typed?.length;
  const unit = getProjectUnits(state);

  return (
    <div
      data-testid="modify-options"
      data-dock
      data-canvas-overlay="bottom" className="options-bar absolute bottom-[80px] mid-free z-30 flex -translate-x-1/2 items-center gap-2 whitespace-nowrap glass-panel rounded-[10px] border border-border px-3 py-[5px] shadow-[var(--shadow-panel)]"
      onPointerDown={e => e.stopPropagation()}
    >
      <span className="text-[11px] font-medium text-foreground">{t(`modify.${tool}`)}</span>
      <Separator orientation="vertical" className="h-4" />
      {tool === 'rotate' && (
        <>
          <button type="button" className={cn(chip, ds?.modify?.pickCenter ? on : off)} data-testid="rotate-center"
            onClick={() => pickRotateCenter(dispatch, ds)}>{t('modify.placeCenter')}</button>
          <span className="text-[11px] text-muted-foreground">{t('modify.angle')}</span>
          <span className="min-w-[3rem] rounded-md border border-border px-2 py-1 text-[11px] tabular-nums text-foreground" data-testid="rotate-angle">
            {typed ? `${typed}°` : ds?.modify?.angle !== undefined ? `${ds.modify.angle}°` : '—'}
          </span>
          <Toggle checked={o.rotateCopy} onChange={v => setModifyOptions({ rotateCopy: v })} label={t('modify.copy')} testId="rotate-copy" />
          {o.rotateCopy && <Toggle checked={o.renumberCopies} onChange={v => setModifyOptions({ renumberCopies: v })} label={t('modify.renumber')} testId="renumber-copies" />}
        </>
      )}
      {tool === 'mirror' && (
        <>
          <button type="button" className={cn(chip, o.mirrorMode === 'pick' ? on : off)} data-testid="mirror-pick"
            onClick={() => { setModifyOptions({ mirrorMode: 'pick' }); dispatch({ type: 'SET_DRAWING_STATE', state: { points: [], cursor: null, modify: {} } }); }}>
            {t('modify.pickAxis')}
          </button>
          <button type="button" className={cn(chip, o.mirrorMode === 'draw' ? on : off)} data-testid="mirror-draw"
            onClick={() => { setModifyOptions({ mirrorMode: 'draw' }); dispatch({ type: 'SET_DRAWING_STATE', state: { points: [], cursor: null, modify: {} } }); }}>
            {t('modify.drawAxis')}
          </button>
          <Toggle checked={o.mirrorCopy} onChange={v => setModifyOptions({ mirrorCopy: v })} label={t('modify.copy')} testId="mirror-copy" />
          {o.mirrorCopy && <Toggle checked={o.renumberCopies} onChange={v => setModifyOptions({ renumberCopies: v })} label={t('modify.renumber')} testId="renumber-copies" />}
        </>
      )}
      {tool === 'array' && (
        <>
          <button type="button" className={cn(chip, o.arrayMode === 'linear' ? on : off)} data-testid="array-linear"
            onClick={() => { setModifyOptions({ arrayMode: 'linear' }); dispatch({ type: 'SET_DRAWING_STATE', state: { points: [], cursor: null, modify: {} } }); }}>
            {t('modify.linear')}
          </button>
          <button type="button" className={cn(chip, o.arrayMode === 'radial' ? on : off)} data-testid="array-radial"
            onClick={() => { setModifyOptions({ arrayMode: 'radial' }); dispatch({ type: 'SET_DRAWING_STATE', state: { points: [], cursor: null, modify: {} } }); }}>
            {t('modify.radial')}
          </button>
          <span className="text-[11px] text-muted-foreground">{t('modify.count')}</span>
          <NumberInput className={fieldClass} value={String(o.arrayCount)} integer step={1} min={2} max={500}
            onCommit={v => setModifyOptions({ arrayCount: Number(v) })} />
          {o.arrayMode === 'linear' ? (
            <>
              <button type="button" className={cn(chip, !o.arrayFit ? on : off)} data-testid="array-spacing" onClick={() => setModifyOptions({ arrayFit: false })}>{t('modify.spacing')}</button>
              <button type="button" className={cn(chip, o.arrayFit ? on : off)} data-testid="array-fit" onClick={() => setModifyOptions({ arrayFit: true })}>{t('modify.fit')}</button>
            </>
          ) : (
            <>
              <span className="text-[11px] text-muted-foreground">{t('modify.angle')}</span>
              <NumberInput className={fieldClass} value={String(o.arrayAngle)} step={15} min={-360} max={360}
                onCommit={v => { if (Number(v) === 0) return { key: 'input.notZero' }; setModifyOptions({ arrayAngle: Number(v) }); }} />
              <span className="text-[9px] text-muted-foreground select-none">°</span>
            </>
          )}
          <Toggle checked={o.arrayGroup} onChange={v => setModifyOptions({ arrayGroup: v })} label={t('modify.groupCopies')} testId="array-group" />
          {!o.arrayGroup && <Toggle checked={o.renumberCopies} onChange={v => setModifyOptions({ renumberCopies: v })} label={t('modify.renumber')} testId="renumber-copies" />}
          {typed && <span className="rounded-md border border-border px-2 py-1 text-[11px] tabular-nums text-foreground" data-testid="array-typed">{t('modify.distance')} {typed} {typedUnit(typed, unit)}</span>}
        </>
      )}
      {tool === 'offset' && (
        <>
          <span className="text-[11px] text-muted-foreground">{t('modify.distance')}</span>
          {typed ? <span className="rounded-md border border-border px-2 py-1 text-[11px] tabular-nums text-foreground">{typed}</span> : <LengthInput limit={lengthLimitOf('offset', 'distance', unit)} unit={unit} className={fieldClass} value={String(offsetDistanceOf(o))} step={0.05} min={0.001 * metre()}
            onCommit={v => setOffsetDistance(Number(v))} />}
          <span className="text-[9px] text-muted-foreground select-none">{typed ? typedUnit(typed, unit) : shownUnitLabel(unit)}</span>
          <Toggle checked={o.offsetCopy} onChange={v => setModifyOptions({ offsetCopy: v })} label={t('modify.copy')} testId="offset-copy" />
        </>
      )}
      {(tool === 'align' || tool === 'paste') && (
        <span className="text-[11px] text-muted-foreground pointer-coarse:hidden">{t(tool === 'align' ? (ds?.pick ? 'hint.align2' : 'hint.align') : 'hint.paste')}</span>
      )}
      {tool === 'paste' && <Toggle checked={o.renumberCopies} onChange={v => setModifyOptions({ renumberCopies: v })} label={t('modify.renumber')} testId="renumber-copies" />}
      {usesSnaps(state) && <SnapButton />}
    </div>
  );
}
