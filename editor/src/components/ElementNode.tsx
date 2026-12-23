import { useDisplayUnit } from '../utils/displayUnit.ts';
import { getProjectUnits } from '../utils/units.ts';
import React, { useRef } from 'react';
import type { CanonicalElement } from '../model/elements.ts';
import { getElementModule } from '../elements/registry.ts';
import { useGeometryContext } from '../adapters/svg/context.tsx';
import { useSelectionState, useCoreEditorState } from '../state/EditorContext.tsx';
import type { Draw2DContext, GeometryContext } from '../elements/archetypes.ts';
import { dragReach } from '../state/dragReach.ts';
import { isMepLineTable } from '../utils/connectorSnap.ts';
import { classifyRange, rangeDisplay, type RangeDisplay } from '../views/viewRange.ts';
import { DEFAULT_CUT_HEIGHT } from '../views/viewTypes.ts';
import { isAnnotationTable } from '../annotation/model.ts';
import { metre } from '../annotation/geometry.ts';

// Kept for compatibility with callers that still invoke pruneCache (Canvas).
// The old per-element SVG HTML cache is gone — V2 module rendering doesn't
// cache HTML strings at this layer.
export function pruneCache(_currentIds: Set<string>): void {
  /* no-op */
}

interface ElementNodeProps {
  element: CanonicalElement;
  /** Room labels: 'only' (the label pass over furniture) or 'none' (the room layer, when that pass draws them). */
  labels?: 'only' | 'none';
}

interface ElementNodeBodyProps {
  element: CanonicalElement;
  ctx: GeometryContext | null;
  selected: boolean;
  hovered: boolean;
  hostSelected: boolean;
  hostHovered: boolean;
  mepToolActive: boolean;
  showNumbers: boolean;
  gridBubblesBothEnds: boolean;
  display: RangeDisplay;
  /** Plan view scale for annotations (their text and ticks are paper-sized); 0 for other elements. */
  annotationScale: number;
  /** Display unit, for elements that write a measure on the plan. */
  unit: string;
  labels?: 'only' | 'none';
}

/** Renders one canonical element through its registered ElementModule.
 *  Wrapper reads selection state; the memoized body skips re-render unless
 *  the element itself, its surroundings, its selection, or its hover changes. */
export function ElementNode({ element, labels }: ElementNodeProps) {
  const { selectedRawIds, hoveredRawId } = useSelectionState();
  const core = useCoreEditorState();
  const unit = useDisplayUnit(getProjectUnits(core));
  // Out of a drag's reach the surroundings are as they were: no new drawing (state/dragReach.ts).
  // One it has just left is drawn once more.
  const now = useGeometryContext();
  const held = useRef({ ctx: now, inReach: false });
  const inReach = dragReach(core)?.(element) ?? true;
  if (inReach || held.current.inReach) held.current = { ctx: now, inReach };
  const selected = selectedRawIds.has(element.id);
  const hovered = hoveredRawId === element.id;
  // Hosted-element augmentation: only meaningful for `connector` today, but
  // computed generically — `hostSelected` is true when the element's host_id
  // resolves into the current selection.
  const hostSelected = element.hostId ? selectedRawIds.has(element.hostId) : false;
  // Ports also show while their host is hovered (pick a port without selecting the host first).
  const hostHovered = !!element.hostId && hoveredRawId === element.hostId;
  const mepToolActive = isMepLineTable(core.drawingTarget?.tableName);
  // Plan view range: the cut plane decides normal / dashed overhead / hidden.
  const { planCut, rcp, aboveCut } = core.views;
  const cut = planCut[core.currentLevel] ?? DEFAULT_CUT_HEIGHT * metre();
  const display = rangeDisplay(classifyRange(element, cut), rcp, aboveCut);
  return (
    <ElementNodeBody
      element={element}
      ctx={held.current.ctx}
      selected={selected}
      hovered={hovered}
      hostSelected={hostSelected}
      hostHovered={hostHovered}
      mepToolActive={mepToolActive}
      showNumbers={core.viewOptions?.showElementNumbers ?? false}
      gridBubblesBothEnds={core.viewOptions?.gridBubblesBothEnds ?? false}
      display={display}
      annotationScale={isAnnotationTable(element.tableName) ? core.views.planScale : 0}
      unit={isAnnotationTable(element.tableName) || element.tableName === 'space' ? unit : ''}
      labels={labels}
    />
  );
}

// annotationScale and unit are only memo keys: the modules read them from their stores
const ElementNodeBody = React.memo(function ElementNodeBody({ element, ctx, selected, hovered, hostSelected, hostHovered, mepToolActive, showNumbers, gridBubblesBothEnds, display, labels }: ElementNodeBodyProps) {
  if (display === 'hidden' && !selected) return null;
  if (!ctx) return null;
  const mod = getElementModule(element.tableName);
  if (!mod) return null;
  const facts = mod.geometry(element, ctx);
  if (facts === null || facts === undefined) return null;
  const drawCtx: Draw2DContext = {
    elementId: element.id,
    selected,
    hovered,
    scale: 1,
    levelElevation: ctx.levelElevation,
    hostSelected,
    hostHovered,
    mepToolActive,
    showNumbers,
    gridBubblesBothEnds,
    labels,
  };
  const result = mod.draw2D(facts, drawCtx);
  if (result === null || result === undefined) return null;
  // The plan flip (scale(1,-1)) is on the layer group (SVGLayers / Minimap):
  // no wrapper per element unless it draws overhead (dashed).
  return display === 'overhead' ? <g className="vr-overhead">{result}</g> : result;
});
