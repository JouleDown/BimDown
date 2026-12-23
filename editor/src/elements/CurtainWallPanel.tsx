/**
 * Curtain wall properties-panel editor (ElementModule.propertyPanel): an
 * elevation of the grid (click cells to set their panel kind), the vertical /
 * horizontal grid line lists (add, remove, move) and the mullion parameters.
 * Every edit is one UPDATE_ATTRS (one undo step).
 */
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useTouchText } from '../hooks/useTouchText.ts';
import { Plus, X } from 'lucide-react';
import type { PropertyPanelProps } from './archetypes.ts';
import { useEditorDispatch, useEditorState } from '../state/EditorContext.tsx';
import { Select, SelectTrigger, SelectContent, SelectItem } from '../components/ui/select';
import { LengthInput } from '../components/LengthInput.tsx';
import { lengthLimitOf } from '../utils/lengthText.ts';
import { getProjectUnits, shownUnitLabel } from '../utils/units.ts';
import { MATERIAL_OPTIONS, SHAPE_OPTIONS } from './_options.ts';
import { cn } from '../lib/utils';
import {
  DEFAULT_MULLION, DEFAULT_SOLID_MATERIAL, PANEL_KINDS, curtainGrid, insertGridLine, moveGridLine,
  remapDoorNumbers, removeGridLine, setPanelKinds, uniformGrid, type GridAxis, type PanelKind,
  MIN_CELL,
} from './curtainWallLayout.ts';
import { doorNumberSource } from '../state/numbering.ts';
import { FIELD_BUTTON, FIELD_GROUP, FIELD_INPUT, FIELD_LABEL, FIELD_SELECT, FIELD_UNIT } from '../components/fieldClasses.ts';
import { metre } from '../annotation/geometry.ts';

const DEFAULT_HEIGHT = 3.0;
const DIAGRAM_W = 200;
const DIAGRAM_MAX_H = 150;

const KIND_FILL: Record<PanelKind, string> = {
  glass: '#cfe8f6', solid: '#9aa3ad', door: '#cfe8f6', double_door: '#cfe8f6', empty: 'transparent',
};

const ROW = 'flex min-h-7 items-center gap-2 px-3 text-2xs';
/** Longer names than a property's: they keep their words */
const LABEL = cn(FIELD_LABEL, 'w-[96px]');
const SECTION = 'text-2xs font-medium text-muted-foreground';

type Cell = { col: number; row: number };

export default function CurtainWallPanel({ element, editable }: PropertyPanelProps) {
  const { t } = useTranslation();
  const tt = useTouchText();
  const dispatch = useEditorDispatch();
  const state = useEditorState();
  const unit = getProjectUnits(state);
  const [selected, setSelected] = useState<Cell[]>([]);

  const levels = state.project?.levels ?? [];
  const attrs = element.attrs;
  const length = element.geometry === 'line' || element.geometry === 'spatial_line'
    ? Math.hypot(element.end.x - element.start.x, element.end.y - element.start.y) : 0;
  const height = useMemo(() => {
    const base = levels.find(l => l.id === state.currentLevel)?.elevation ?? 0;
    const top = levels.find(l => l.id === attrs.top_level_id)?.elevation;
    if (top === undefined) return DEFAULT_HEIGHT * metre();
    return Math.max(0.01 * metre(), top + (parseFloat(attrs.top_offset || '0') || 0) - (base + (parseFloat(attrs.base_offset || '0') || 0)));
  }, [levels, state.currentLevel, attrs.top_level_id, attrs.top_offset, attrs.base_offset]);
  const grid = useMemo(() => curtainGrid(attrs, length, height), [attrs, length, height]);
  if (length < 0.001 * metre()) return null;

  const cols = grid.xs.length - 1, rows = grid.ys.length - 1;
  const cells = selected.filter(c => c.col < cols && c.row < rows);
  const apply = (patch: Record<string, string> | null) => {
    if (!patch || !editable) return;
    // Door panels carry door marks (door_numbers): kept per cell, new door panels numbered
    if (patch.panels !== undefined || patch.v_grids !== undefined || patch.u_grids !== undefined) {
      const after = curtainGrid({ ...attrs, ...patch }, length, height);
      const marks = remapDoorNumbers(grid, after, attrs.door_numbers, doorNumberSource(state));
      if (marks !== (attrs.door_numbers ?? '')) patch = { ...patch, door_numbers: marks };
    }
    dispatch({ type: 'UPDATE_ATTRS', id: element.id, attrs: patch });
  };

  // Elevation diagram, bottom row at the bottom.
  const s = Math.min(DIAGRAM_W / length, DIAGRAM_MAX_H / height);
  const W = length * s, H = height * s;
  const toX = (x: number) => x * s;
  const toY = (y: number) => H - y * s;
  const isSel = (col: number, row: number) => cells.some(c => c.col === col && c.row === row);
  const pick = (col: number, row: number, add: boolean) => {
    setSelected(prev => {
      const has = prev.some(c => c.col === col && c.row === row);
      if (!add) return has && prev.length === 1 ? [] : [{ col, row }];
      return has ? prev.filter(c => c.col !== col || c.row !== row) : [...prev, { col, row }];
    });
  };
  const kindOfSelection = cells.length > 0 && cells.every(c => grid.kinds[c.col][c.row] === grid.kinds[cells[0].col][cells[0].row])
    ? grid.kinds[cells[0].col][cells[0].row] : null;

  const addLine = (axis: GridAxis) => {
    // Split the widest cell in half.
    const b = axis === 'v' ? grid.xs : grid.ys;
    let k = 0;
    for (let i = 1; i < b.length - 1; i++) if (b[i + 1] - b[i] > b[k + 1] - b[k]) k = i;
    apply(insertGridLine(grid, axis, (b[k] + b[k + 1]) / 2));
    setSelected([]);
  };

  const lineList = (axis: GridAxis) => {
    const b = axis === 'v' ? grid.xs : grid.ys;
    const lines = b.slice(1, -1);
    return (
      <div className="mt-2" data-testid={`cw-${axis}-grids`}>
        <div className={ROW}>
          <div className={cn(SECTION, 'min-w-0 flex-1')}>{t(axis === 'v' ? 'cw.vGrids' : 'cw.uGrids')}</div>
          <button type="button" className={FIELD_BUTTON} disabled={!editable} onClick={() => addLine(axis)} data-testid={`cw-add-${axis}`}>
            <Plus className="size-3" />{t('cw.add')}
          </button>
        </div>
        {lines.length === 0 && <div className="px-3 text-2xs text-muted-foreground">{t('cw.noLines')}</div>}
        {lines.map((v, i) => (
          <div key={`${axis}${i}`} className={cn(ROW, 'gap-1')}>
            <span className={cn(FIELD_LABEL, 'w-6 tabular-nums')}>{i + 1}</span>
            <LengthInput unit={unit} className={FIELD_INPUT} value={String(Number(v.toFixed(6)))} disabled={!editable} testId={`cw-${axis}-line-${i}`}
              limit={{ min: Math.min(v, b[i] + MIN_CELL * metre()), max: Math.max(v, b[i + 2] - MIN_CELL * metre()), positive: true, pointBelow: 100 }}
              onCommit={val => apply(moveGridLine(grid, axis, i, parseFloat(val)))} />
            <span className={FIELD_UNIT}>{shownUnitLabel(unit)}</span>
            <button type="button" className="-mr-1.5 inline-flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-40"
              title={t('cw.remove')} aria-label={t('cw.remove')} disabled={!editable}
              onClick={() => { apply(removeGridLine(grid, axis, i)); setSelected([]); }} data-testid={`cw-remove-${axis}-${i}`}>
              <X size={14} aria-hidden />
            </button>
          </div>
        ))}
      </div>
    );
  };

  const doorMark = (i: number, j: number, double: boolean) => {
    // Elevation swing mark: lines from the hinge jamb to the latch-side corners.
    const x0 = toX(grid.xs[i]) + 2, x1 = toX(grid.xs[i + 1]) - 2, y0 = toY(grid.ys[j]), y1 = toY(grid.ys[j + 1]) + 2;
    const leaf = (h: number, l: number) => `M ${l},${y0} L ${h},${(y0 + y1) / 2} L ${l},${y1}`;
    const d = double ? `${leaf(x0, (x0 + x1) / 2)} ${leaf(x1, (x0 + x1) / 2)}` : leaf(x0, x1);
    return <path d={d} fill="none" stroke="#5b6b7a" strokeWidth={0.8} pointerEvents="none" />;
  };

  return (
    <div className="mt-1 pb-1.5" data-testid="cw-panel">
      <div className={FIELD_GROUP}>{t('cw.title')}</div>
      <div className="flex items-center justify-end gap-1 px-3 pt-1.5">
        <button type="button" className={FIELD_BUTTON} disabled={!editable || (!grid.explicitV && !grid.explicitU)}
          title={t('cw.uniformHint')} onClick={() => apply(uniformGrid(grid))} data-testid="cw-uniform">{t('cw.uniform')}</button>
        <button type="button" className={FIELD_BUTTON} disabled={!editable || !attrs.panels}
          onClick={() => { apply({ panels: '' }); setSelected([]); }} data-testid="cw-all-glass">{t('cw.allGlass')}</button>
      </div>

      <svg viewBox={`-1 -1 ${W + 2} ${H + 2}`} style={{ width: `min(100%, ${W + 2}px)` }} className="mx-3 mt-1.5 block h-auto max-w-[calc(100%-1.5rem)]" data-testid="cw-elevation">
        {grid.kinds.map((col, i) => col.map((k, j) => (
          <rect key={`${i}_${j}`} data-testid={`cw-cell-${i}-${j}`}
            x={toX(grid.xs[i])} y={toY(grid.ys[j + 1])} width={toX(grid.xs[i + 1]) - toX(grid.xs[i])} height={toY(grid.ys[j]) - toY(grid.ys[j + 1])}
            fill={KIND_FILL[k]} stroke={isSel(i, j) ? 'var(--plan-selected)' : 'none'} strokeWidth={isSel(i, j) ? 2 : 0}
            className="cursor-pointer" onClick={e => pick(i, j, e.shiftKey || e.metaKey || e.ctrlKey)}>
            <title>{`${i}:${j} ${t(`cw.kind.${k}`)}`}</title>
          </rect>
        )))}
        {grid.kinds.map((col, i) => col.map((k, j) => {
          if (k === 'door' || k === 'double_door') return <g key={`d${i}_${j}`}>{doorMark(i, j, k === 'double_door')}</g>;
          if (k !== 'empty') return null;
          const x0 = toX(grid.xs[i]), x1 = toX(grid.xs[i + 1]), y0 = toY(grid.ys[j]), y1 = toY(grid.ys[j + 1]);
          return <path key={`e${i}_${j}`} d={`M ${x0},${y0} L ${x1},${y1} M ${x0},${y1} L ${x1},${y0}`} stroke="#9ca3af" strokeWidth={0.6} strokeDasharray="2 2" pointerEvents="none" />;
        }))}
        {grid.xs.map((x, i) => (
          <line key={`v${i}`} x1={toX(x)} x2={toX(x)} y1={0} y2={H} stroke="#4b5563" strokeWidth={i === 0 || i === cols ? 1.5 : 1} pointerEvents="none" />
        ))}
        {grid.ys.map((y, j) => (
          <line key={`u${j}`} x1={0} x2={W} y1={toY(y)} y2={toY(y)} stroke="#4b5563" strokeWidth={j === 0 || j === rows ? 1.5 : 1} pointerEvents="none" />
        ))}
      </svg>
      <div className="mt-1 px-3 text-2xs text-muted-foreground">{tt('cw.pickCell')}</div>
      <div className="mt-1.5 flex flex-wrap gap-1 px-3" data-testid="cw-kinds">
        {PANEL_KINDS.map(k => (
          <button key={k} type="button" disabled={!editable || cells.length === 0}
            className={cn(FIELD_BUTTON, kindOfSelection === k && 'border-transparent bg-[var(--accent-dim)] text-primary hover:bg-[var(--accent-dim)] hover:text-primary')}
            onClick={() => apply(setPanelKinds(grid, cells, k))} data-testid={`cw-kind-${k}`}>
            {t(`cw.kind.${k}`)}
          </button>
        ))}
      </div>

      {lineList('v')}
      {lineList('u')}

      <div className={cn(ROW, SECTION, 'mt-2')}>{t('cw.mullions')}</div>
      <div className={ROW}>
        <span className={LABEL}>{t('cw.mullionWidth')}</span>
        <LengthInput unit={unit} className={FIELD_INPUT} value={attrs.mullion_width ?? ''} placeholder={String(DEFAULT_MULLION * metre())} allowEmpty disabled={!editable}
          limit={lengthLimitOf('curtain_wall', 'mullion_width', unit)} onCommit={v => apply({ mullion_width: v })} />
        <span className={FIELD_UNIT}>{shownUnitLabel(unit)}</span>
      </div>
      <div className={ROW}>
        <span className={LABEL}>{t('cw.mullionDepth')}</span>
        <LengthInput unit={unit} className={FIELD_INPUT} value={attrs.mullion_depth ?? ''} placeholder={String(DEFAULT_MULLION * metre())} allowEmpty disabled={!editable}
          limit={lengthLimitOf('curtain_wall', 'mullion_depth', unit)} onCommit={v => apply({ mullion_depth: v })} />
        <span className={FIELD_UNIT}>{shownUnitLabel(unit)}</span>
      </div>
      <div className={ROW}>
        <span className={LABEL}>{t('cw.mullionProfile')}</span>
        <Select value={attrs.mullion_profile || 'rect'} onValueChange={v => { if (v) apply({ mullion_profile: v }); }} disabled={!editable}>
          <SelectTrigger size="sm" className={FIELD_SELECT} data-testid="cw-profile">
            <span className="truncate">{t(`option.${SHAPE_OPTIONS!.find(o => o.value === (attrs.mullion_profile || 'rect'))?.label ?? 'Rect'}`)}</span>
          </SelectTrigger>
          <SelectContent>
            {SHAPE_OPTIONS!.map(o => <SelectItem key={o.value} value={o.value}>{t(`option.${o.label}`)}</SelectItem>)}
          </SelectContent>
        </Select>
      </div>
      <div className={ROW}>
        <span className={LABEL}>{t('cw.solidMaterial')}</span>
        <Select value={attrs.solid_material || DEFAULT_SOLID_MATERIAL} onValueChange={v => { if (v) apply({ solid_material: v }); }} disabled={!editable}>
          <SelectTrigger size="sm" className={FIELD_SELECT} data-testid="cw-solid-material">
            <span className="truncate">{(() => {
              const v = attrs.solid_material || DEFAULT_SOLID_MATERIAL;
              const o = MATERIAL_OPTIONS!.find(o => o.value === v);
              return o ? t(`option.${o.label}`, o.label) : v;
            })()}</span>
          </SelectTrigger>
          <SelectContent>
            {MATERIAL_OPTIONS!.map(o => <SelectItem key={o.value} value={o.value}>{t(`option.${o.label}`, o.label)}</SelectItem>)}
          </SelectContent>
        </Select>
      </div>
    </div>
  );
}
