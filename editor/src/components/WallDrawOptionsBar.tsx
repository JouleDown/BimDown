/**
 * Wall placement options in the drawing properties bar (Revit's Draw panel +
 * options bar): draw mode, chain, location line and offset. Values live in
 * reserved `__` drawingAttrs keys (never persisted, see wallDrawTool.ts).
 */
import { Label } from './ui/label';
import { useTranslation } from 'react-i18next';
import { Slash, Square, Spline, MousePointerClick, Link } from 'lucide-react';
import { useEditorDispatch, useEditorState } from '../state/EditorContext.tsx';
import { WALL_OPT, wallDrawOptions, withWallDrawOption, type WallDrawMode } from '../tools/wallDrawTool.ts';
import { Select, SelectTrigger, SelectContent, SelectItem } from './ui/select';
import { Separator } from './ui/separator';
import { LengthInput } from './LengthInput.tsx';
import { lengthLimitOf } from '../utils/lengthText.ts';
import { shownUnitLabel } from '../utils/units.ts';
import type { ProjectUnit } from '../types.ts';
import { cn } from '../lib/utils.ts';

const MODES: { mode: WallDrawMode; icon: typeof Slash; key: string }[] = [
  { mode: 'line', icon: Slash, key: 'drawing.modeLine' },
  { mode: 'rect', icon: Square, key: 'drawing.modeRect' },
  { mode: 'arc', icon: Spline, key: 'drawing.modeArc' },
  { mode: 'pick', icon: MousePointerClick, key: 'drawing.modePick' },
];

const LOCATIONS = [
  { value: 'center', key: 'drawing.locCenter' },
  { value: 'exterior', key: 'drawing.locExterior' },
  { value: 'interior', key: 'drawing.locInterior' },
] as const;

const btn = 'flex size-7 items-center justify-center rounded-md transition-colors';

export default function WallDrawOptionsBar({ fieldClass, unit }: { fieldClass: string; unit: ProjectUnit }) {
  const { t } = useTranslation();
  const state = useEditorState();
  const dispatch = useEditorDispatch();
  const attrs = state.drawingAttrs;
  const opts = wallDrawOptions(attrs);

  const set = (key: string, value: string, resetDrawing = false) => {
    dispatch({ type: 'SET_DRAWING_ATTRS', attrs: withWallDrawOption(attrs, key, value) });
    if (resetDrawing) dispatch({ type: 'SET_DRAWING_STATE', state: { points: [], cursor: null } });
  };

  return (
    <>
      <Separator orientation="vertical" className="h-4" />
      <div className="flex items-center gap-0.5 compact:-order-1" role="radiogroup" aria-label={t('drawing.mode')}>
        {MODES.map(({ mode, icon: I, key }) => (
          <button
            key={mode}
            type="button"
            role="radio"
            aria-checked={opts.mode === mode}
            data-wall-mode={mode}
            title={t(key)}
            className={cn(btn, opts.mode === mode
              ? 'bg-[var(--dp-color)]/20 text-[var(--dp-color)]'
              : 'text-muted-foreground hover:bg-accent hover:text-foreground')}
            onClick={() => set(WALL_OPT.mode, mode, true)}
          >
            <I size={14} />
          </button>
        ))}
        <button
          type="button"
          aria-pressed={opts.chain}
          title={t('drawing.chain')}
          className={cn(btn, opts.chain
            ? 'bg-[var(--dp-color)]/20 text-[var(--dp-color)]'
            : 'text-muted-foreground hover:bg-accent hover:text-foreground')}
          onClick={() => set(WALL_OPT.chain, opts.chain ? 'false' : 'true')}
        >
          <Link size={13} />
        </button>
      </div>
      <Separator orientation="vertical" className="h-4" />
      <div className="flex items-center gap-2">
      <Label className="text-[10px] text-muted-foreground">{t('drawing.locationLine')}</Label>
      <Select value={opts.loc} onValueChange={(v) => { if (v) set(WALL_OPT.loc, v); }}>
        <SelectTrigger size="sm" className={`${fieldClass} min-w-16 gap-1`} data-wall-loc>
          <span className="truncate">{t(LOCATIONS.find(l => l.value === opts.loc)!.key)}</span>
        </SelectTrigger>
        <SelectContent>
          {LOCATIONS.map(l => <SelectItem key={l.value} value={l.value}>{t(l.key)}</SelectItem>)}
        </SelectContent>
      </Select>
      </div>
      <div className="flex items-center gap-2">
      <Label className="text-[10px] text-muted-foreground" title={t('drawing.offsetHint')}>{t('drawing.offset')}</Label>
      <div className="flex items-center gap-1" data-wall-offset>
        <LengthInput unit={unit}
          className={`${fieldClass} w-[52px] text-right`}
          value={String(opts.offset)}
          onCommit={v => set(WALL_OPT.offset, v)}
          limit={lengthLimitOf('wall', 'base_offset', unit)}
          step={0.05}
        />
        <span className="text-[9px] text-muted-foreground select-none">{shownUnitLabel(unit)}</span>
      </div>
      </div>
    </>
  );
}
