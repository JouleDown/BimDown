import type { EditorAction, ViewTransform, DrawingState } from '../state/editorTypes.ts';
import type { DocumentState } from '../model/document.ts';
import type { ProjectData, GridData } from '../types.ts';
import type { SnapResult, SnapType } from '../utils/snap.ts';

// Transform actions are Canvas-local (not in EditorAction), but tools still dispatch them
export type TransformAction =
  | { type: 'SET_TRANSFORM'; transform: ViewTransform }
  | { type: 'ZOOM_BY'; delta: number; centerX?: number; centerY?: number }
  | { type: 'ZOOM_TO_FIT' }
  | { type: 'ZOOM_TO_PERCENT'; percent: number }
  | { type: 'ZOOM_TO_BBOX'; minX: number; minY: number; maxX: number; maxY: number };

type ToolDispatchAction = EditorAction | TransformAction;

export interface ToolContext {
  dispatch: React.Dispatch<ToolDispatchAction>;
  svgRef: React.RefObject<SVGSVGElement | null>;
  containerRef: React.RefObject<HTMLDivElement | null>;
  /** Current editor state snapshot */
  getState: () => ToolStateSnapshot;
  /** Convert screen coords to SVG coords. In 3D: on the horizontal plane at `height`, else at the open level. */
  screenToSvg: (clientX: number, clientY: number, height?: number) => { x: number; y: number } | null;
  /** Find element ID from a DOM event target */
  findElementId: (target: EventTarget | null) => string | null;
  /** Set active snap result for visual feedback */
  setSnap: (snap: SnapResult | null) => void;
  /** Optional: raycast screen point against scene meshes.
   *  Returns the hit element ID, model-space coords, and 3D elevation.
   *  Only available in 3D mode. */
  screenToScenePoint?: (clientX: number, clientY: number) => { elementId: string; x: number; y: number; elevation: number } | null;
  /** Optional: resolve marquee selection in 3D (projects elements to screen space).
   *  If not provided, falls back to SVG DOM-based marquee. */
  resolveMarquee?: (rect: { x: number; y: number; w: number; h: number }, containerRect: DOMRect) => string[];
  /** Pixels around the pointer a pick reaches, when wider than the tool's own (a finger). */
  pickPx?: number;
}

export interface ToolStateSnapshot {
  transform: { x: number; y: number; scale: number };
  selectedIds: Set<string>;
  hoveredId: string | null;
  drawingTarget: { tableName: string; discipline: string; variantId?: string } | null;
  drawingAttrs: Record<string, string>;
  drawingState: DrawingState | null;
  document: DocumentState | null;
  project: ProjectData | null;
  grids: readonly GridData[];
  /** Snap types the user has disabled (empty = all active). */
  disabledSnapTypes: ReadonlySet<SnapType>;
  currentLevel: string;
  /** Mirrors EditorState.activeDiscipline so tools can replicate the discipline
   *  filtering logic (e.g. marquee should skip background-only layers). */
  activeDiscipline: string | null;
  /** Mirrors EditorState.showArchContext for the same reason. */
  showArchContext: boolean;
}

export interface ToolHandler {
  cursor: string;
  onPointerDown?(ctx: ToolContext, e: React.PointerEvent): void;
  onPointerMove?(ctx: ToolContext, e: React.PointerEvent): void;
  onPointerUp?(ctx: ToolContext, e: React.PointerEvent): void;
  /** The gesture was taken back (a second finger started a pinch): undo what it previewed. */
  onPointerCancel?(ctx: ToolContext): void;
  /** Pulls a box open from press to release, by finger too; other tools place a point when the finger lifts. */
  dragsBox?: boolean;
  /** Keys reach the active tool before the global shortcuts; return true to
   *  consume the key (typed lengths, Enter to finish a chain, ...). */
  onKeyDown?(ctx: ToolContext, e: KeyboardEvent): boolean;
}
