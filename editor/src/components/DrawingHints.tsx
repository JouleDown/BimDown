import { useCoreEditorState, useEditorState } from '../state/EditorContext.tsx';
import type { Tool } from '../state/editorTypes.ts';
import { VERTICAL_MODE_KEY } from '../tools/drawLineTool.ts';
import { isWallDrawTable, wallDrawOptions } from '../tools/wallDrawTool.ts';
import { isRouteTool } from '../mep/routeTool.ts';
import { useModifyOptions } from '../tools/modifyOptions.ts';
import { useTouchText } from '../hooks/useTouchText.ts';
import { useTouchInput } from '../hooks/useTouchInput.ts';

const HINT_KEYS: Partial<Record<Tool, string>> = {
  zoom:         'hint.zoom',
  draw_line:    'hint.line',
  draw_point:   'hint.point',
  draw_polygon: 'hint.polygon',
  draw_hosted:  'hint.hosted',
  draw_grid:    'hint.line',
  draw_region:  'hint.region.at_grids',
  draw_pick:    'hint.pick.slab',
  draw_section: 'hint.section',
  draw_slope_arrow: 'hint.slopeArrow',
  relocate:     'hint.relocate',
  relocate_hosted: 'hint.relocateHosted',
  rotate:       'hint.rotate',
  mirror:       'hint.mirror',
  array:        'hint.array',
  align:        'hint.align',
  offset:       'hint.offset',
  paste:        'hint.paste',
  trim_corner:  'hint.trimCorner',
  trim_single:  'hint.trimSingle',
  split:        'hint.split',
  match_type:   'hint.matchType',
  draw_dimension: 'hint.dimension',
  draw_text:    'hint.text',
  draw_tag:     'hint.tag',
};

/** Lines whose direction Shift holds. */
const SHIFT_HOLDS = new Set<Tool>(['draw_line', 'draw_polygon', 'draw_grid', 'draw_section', 'draw_slope_arrow', 'relocate']);

/** A stair says what the next click is. */
const STAIR_STEPS: Record<string, string[]> = {
  quarter_turn: ['hint.stair1', 'hint.stairCorner', 'hint.stairTurn'],
  winder: ['hint.stair1', 'hint.stairCorner', 'hint.stairTurn'],
  half_turn: ['hint.stair1', 'hint.stairCorner', 'hint.stairTurn', 'hint.stairBack'],
};

const VARIANT_HINTS: Record<string, string> = {
  'slab:by_walls': 'hint.pick.slab',
  'structure_slab:by_walls': 'hint.pick.slab',
  'roof:by_walls': 'hint.pick.roof',
  'roof:dormer': 'hint.dormer',
  'stair:sketch': 'hint.stairSketch',
  'ceiling:by_room': 'hint.pick.ceiling',
  'opening:sketch': 'hint.opening.sketch',
  'opening:shaft': 'hint.opening.shaft',
  'mep_node:accessory': 'hint.accessory',
  'terminal:array': 'mep.array.hint',
};

export default function DrawingHints() {
  const t = useTouchText();
  const touch = useTouchInput();
  const { activeTool, drawingState, backTo3D } = useCoreEditorState();
  const { drawingAttrs, drawingTarget } = useEditorState();

  const modifyOpts = useModifyOptions();
  const hintKey = HINT_KEYS[activeTool];
  if (!hintKey) return null;
  const m = drawingState?.modify;
  const modifyHint = activeTool === 'rotate'
    ? (m?.pickCenter ? 'hint.rotateCenter' : m?.ref ? 'hint.rotate2' : 'hint.rotate')
    : activeTool === 'mirror'
      ? (modifyOpts.mirrorMode === 'draw' ? (m?.ref ? 'hint.mirrorDraw2' : 'hint.mirrorDraw') : 'hint.mirror')
      : activeTool === 'array'
        ? (modifyOpts.arrayMode === 'radial' ? 'hint.arrayRadial' : m?.ref ? 'hint.array2' : 'hint.array')
        : activeTool === 'align' && drawingState?.pick ? 'hint.align2'
          : activeTool === 'relocate_hosted' && drawingTarget?.tableName === 'copy' ? 'hint.copyHosted' : null;

  // Vertical mode short-circuits the line hint with a single-click prompt.
  const isVerticalLine =
    (activeTool === 'draw_line' || activeTool === 'draw_grid')
    && drawingAttrs[VERTICAL_MODE_KEY] === 'true';
  // Once a polygon is started: what the next point takes, and how to close
  const isPolygonClosable = activeTool === 'draw_polygon' && drawingState && drawingState.points.length >= (touch ? 3 : 1);
  const REGION_HINTS: Record<string, string> = {
    at_grids: 'hint.region.at_grids',
    between_columns: 'hint.region.between_columns',
    beam_system: 'hint.region.beam_system',
  };
  const regionHint = activeTool === 'draw_region' ? REGION_HINTS[drawingTarget?.variantId ?? ''] : undefined;
  // Wall placement: one hint per draw mode; the first trim pick has its own.
  const wallMode = activeTool === 'draw_line' && isWallDrawTable(drawingTarget?.tableName)
    ? wallDrawOptions(drawingAttrs).mode : null;
  const isWallRun = activeTool === 'draw_dimension' && drawingAttrs.dim_mode === 'wall_run';
  // Placement variants with their own hint (pick by walls / room, opening sketch / shaft).
  const variantHint = (drawingTarget?.variantId ? VARIANT_HINTS[`${drawingTarget.tableName}:${drawingTarget.variantId}`] : undefined)
    // Curved / spiral stairs: centre, walking line, direction
    ?? (drawingTarget?.tableName === 'stair' && (drawingAttrs.stair_type === 'curved' || drawingAttrs.stair_type === 'spiral') ? 'hint.stairCurved' : undefined);
  const placedPoints = drawingState?.points.length ?? 0;
  const stairHint = drawingTarget?.tableName === 'stair' && activeTool === 'draw_line'
    ? (STAIR_STEPS[drawingAttrs.stair_type] ?? ['hint.stair1', 'hint.stairTop'])[placedPoints] : undefined;
  const routeHint = isRouteTool({ drawingTarget, drawingAttrs }) ? (placedPoints ? 'hint.route2' : 'hint.route1') : undefined;
  const text = modifyHint
    ? t(modifyHint)
    : variantHint
    ? t(variantHint)
    : stairHint ?? routeHint
    ? t((stairHint ?? routeHint)!)
    : activeTool === 'draw_hosted' && drawingTarget?.tableName === 'door'
    ? t('hint.door')
    : isWallRun
    ? t('hint.dimensionWallRun')
    : regionHint
      ? t(regionHint)
      : wallMode
        ? t(`hint.wall_${wallMode}`)
        : (activeTool === 'trim_corner' || activeTool === 'trim_single' || activeTool === 'match_type') && drawingState?.pick
          ? t(`${hintKey}2`)
          : isVerticalLine
            ? t('hint.vertical')
            : isPolygonClosable
              ? t('hint.polygonClose')
              : t(hintKey);

  const shift = touch || isVerticalLine ? null
    : wallMode === 'rect' || variantHint === 'mep.array.hint' ? 'hint.shiftSquare'
    : wallMode === 'pick' ? null
    : SHIFT_HOLDS.has(activeTool) || modifyHint === 'hint.mirrorDraw2' || modifyHint === 'hint.array2' || modifyHint === 'hint.rotate2' ? 'hint.shift' : null;

  return (
    <div data-dock="text" data-over-canvas className="beside-fold absolute top-16 mid-free z-20 -translate-x-1/2 pointer-events-none animate-in fade-in slide-in-from-top-1 duration-200">
      <div className="glass-panel rounded-xl border border-border px-3 py-1.5 shadow-[var(--shadow-panel)]">
        <span className="text-2xs text-muted-foreground select-none">{backTo3D && <><b className="font-semibold text-foreground">{t('hint.backTo3D')}</b> · </>}{text}{shift && ` · ${t(shift)}`}</span>
      </div>
    </div>
  );
}
