import type { Level, ProjectData, GridData, FloorData, LayerData, SystemDef } from '../types.ts';
import type { DocumentState } from '../model/document.ts';
import type { CanonicalElement } from '../model/elements.ts';
import type { EditCommand, HistoryState, UnderlayEdit } from '../model/history.ts';
import type { SnapType } from '../utils/snap.ts';
import type { WallJoin } from '../geometry/wallJoins.ts';
import type { ArcParams } from '../geometry/arc.ts';
import type { TypeCatalog } from '../model/types/catalog.ts';
import type { ViewOptions, ViewOptionKey } from './viewOptions.ts';
import type { ViewsState, ViewsAction } from '../views/viewTypes.ts';
import type { FloorWrites, LevelPatches } from './levelEdits.ts';

export type Tool = 'select' | 'orbit' | 'pan' | 'zoom' | 'relocate' | 'relocate_hosted' | 'rotate' | 'mirror' | 'array' | 'align' | 'offset' | 'paste' | 'draw' | 'draw_line' | 'draw_point' | 'draw_polygon' | 'draw_grid' | 'draw_hosted' | 'draw_region' | 'draw_pick'
  | 'trim_corner' | 'trim_single' | 'split'
  | 'draw_dimension' | 'draw_text' | 'draw_tag'
  | 'draw_section'
  | 'draw_slope_arrow'
  | 'match_type'
  | 'underlay';

export interface ViewTransform {
  x: number;
  y: number;
  scale: number;
}

export type ViewMode = '2d' | '3d';
export type Floor3DMode = 'current' | 'current+below' | 'all';

export interface EditorState {
  modelName: string;
  project: ProjectData | null;
  grids: GridData[];
  loading: boolean;

  currentLevel: string;

  viewMode: ViewMode;
  /** The view the user picked for this model (TopBar), remembered per model; null = automatic. */
  viewModePref?: ViewMode | null;
  /** The level and discipline the model opens on, when it was looked at elsewhere before (keptView.ts). */
  startAt?: { level: string; discipline: string | null };
  /** The plan is open only for a tool picked in 3D: 3D returns when the tool ends. */
  backTo3D?: boolean;
  floor3DMode: Floor3DMode;

  readonly: boolean;
  visibleLayers: Set<string>;
  /** Layers the user switched off: they stay off on every level. */
  hiddenLayers: Set<string>;
  showGrid: boolean;
  showMinimap: boolean;
  /** Snap types the user has turned OFF. Empty = all snap types active.
   *  Stored as a disabled-set so newly added snap types default to enabled. */
  disabledSnapTypes: Set<SnapType>;

  activeTool: Tool;
  previousTool: Tool;
  activeFilter: string | null;
  activeDiscipline: string | null;
  showArchContext: boolean;
  /** Display toggles: element tags, structure in the arch view, grid options. */
  viewOptions: ViewOptions;
  spaceHeld: boolean;

  selectedIds: Set<string>;
  /** "Select all instances in project": the matching elements on the other
   *  levels (raw ids per level). Delete / Change type / property edits of the
   *  selection apply to them too; any selection change drops it. */
  projectSelection?: Map<string, string[]>;
  hoveredId: string | null;

  marquee: { x1: number; y1: number; x2: number; y2: number } | null;

  // Document model (editing)
  document: DocumentState | null;
  history: HistoryState;
  /** While a drag previews its result: the elements it changed as they were (null = absent).
   *  Neither saved nor undoable yet; changes from outside go under it. */
  preview?: Map<string, CanonicalElement | null> | null;
  /** The drag itself, as one step from its start: made again when someone else's change arrives. */
  drag?: { action: DragAction; /** Such a change came: what the pointer took note of when it went down no longer holds. */ rebased?: boolean } | null;
  editMode: boolean;
  drawingTarget: { tableName: string; discipline: string; variantId?: string } | null;
  drawingAttrs: Record<string, string>;  // editable properties for the next element to create
  drawingState: DrawingState | null;
  documentVersion: number;  // bumped on every mutation, triggers auto-persist
  lastMutation: { version: number; keys: string[] } | null;
  /** Recent mutations of this document, oldest first (autosave reads every one it
   *  hasn't saved yet: several mutations can land before it runs). */
  mutationLog?: { seq: number; keys: string[] }[];
  /** The newest entry's `seq`; never starts again. */
  mutationSeq?: number;

  /** Elevation / section pane, 3D section box, plan view range (views/viewsReducer.ts). */
  views: ViewsState;

  /** Layers of other levels changed by multi-level edits, waiting to be saved. */
  floorWrites?: FloorWrites;
  /** Underlay edits undone / redone, for the underlay store to replay (UnderlayProvider). */
  underlayReplay?: { seq: number; edits: (UnderlayEdit & { seq: number })[] };
  /** A step of the host's (EditCommand.host) undone / redone, for the host to carry out. */
  hostReplay?: { seq: number; id: string; undo: boolean };
  /** The host is changing the files right now: no edits until it has said what became of it (HOST_STEP). */
  hostBusy?: boolean;
  /** The last undo / redo, for the notice that says what it did (ModifyHost). `moved`: it opened another level. */
  historyStep?: { seq: number; undo: boolean; cmd: EditCommand; moved: boolean };
  /** Why the last edit did less than asked, for the notice (ModifyHost). */
  refusal?: { seq: number; key: string; values?: Record<string, unknown> };
  /** Model group being edited (its members select one by one; Finish propagates). */
  groupEdit?: GroupEdit | null;
  /** Named selections saved for this session. */
  selectionSets?: SelectionSet[];
}

export interface GroupEdit {
  groupId: string;
  levelId: string;
  /** The instance (row + members + their ports) when editing started. */
  snapshot: Map<string, CanonicalElement>;
  /** Someone else changed the model since. */
  external?: boolean;
}

export interface SelectionSet {
  name: string;
  levelId: string;
  ids: string[];
}

export interface DrawingState {
  points: { x: number; y: number }[];  // placed points so far
  cursor: { x: number; y: number } | null;  // current mouse position in SVG coords
  /** Move / Copy: where on the selection the pointer took it; in 3D also how high, and it goes on at that height. */
  grab?: { x: number; y: number; z?: number };
  /** Move / Copy started by a button: the pointer comes to the selection from elsewhere. */
  fromButton?: boolean;
  baseOffset?: number;  // computed elevation offset for hosted element preview
  /** If the first placed point was snapped to a connector port, remember the
   *  full port reference ("host_id:port_name" or bare host_id) so the
   *  finished line can wire `from` to it. */
  startPortRef?: string;
  /** Wall chain in progress: raw clicked path points and the wall created for
   *  each segment (ids[i] spans path[i] → path[i+1]). */
  chain?: { path: { x: number; y: number }[]; ids: string[]; through: ({ x: number; y: number } | null)[] };
  /** Arc wall: chord end placed, waiting for the point the arc passes through. */
  arcEnd?: { x: number; y: number };
  /** Centrelines of the walls the next click would create (preview only). */
  ghost?: { start: { x: number; y: number }; end: { x: number; y: number }; arc?: ArcParams }[];
  /** Number typed while drawing / moving (length, then angle after Tab). */
  typed?: TypedInput;
  /** Two-pick modify tools (trim / extend): the first picked element. */
  pick?: { id: string; point: { x: number; y: number }; line?: { start: { x: number; y: number }; end: { x: number; y: number } } };
  /** Live rotation of a module place tool's preview (degrees CCW). */
  rotation?: number;
  /** Rotate / mirror / array / align / offset / paste (tools/modifyTools.ts). */
  modify?: ModifyState;
  /** What the next click creates, drawn as it will look (components/PlacementPreview.tsx). */
  preview?: CanonicalElement[];
  /** Room tool: the region the click takes, and the openings that keep it from closing. */
  region?: { polygon: { x: number; y: number }[]; gaps: [{ x: number; y: number }, { x: number; y: number }][] };
  /** Distances drawn with the preview. */
  dims?: { a: { x: number; y: number }; b: { x: number; y: number } }[];
  /** Line under the cursor: what the click gives, or (`warn`) why it can't. Lengths are written out already. */
  note?: { key: string; values?: Record<string, string | number>; warn?: boolean };
  /** Door / window: the wall under the pointer and the distance along it. */
  host?: { id: string; t: number };
  /** Stair by sketch. */
  stairSketch?: { boundary: { x: number; y: number }[]; risers: [{ x: number; y: number }, { x: number; y: number }][] };
}

export interface ModifyState {
  /** Rotate centre. */
  center?: { x: number; y: number };
  /** The next click places the centre. */
  pickCenter?: boolean;
  /** Rotate: start ray point; array / drawn mirror axis: first point. */
  ref?: { x: number; y: number };
  /** Mirror axis or align reference, drawn dashed. */
  axis?: { start: { x: number; y: number }; end: { x: number; y: number } };
  /** Candidate line under the cursor (align / offset / mirror pick). */
  hoverLine?: { start: { x: number; y: number }; end: { x: number; y: number } };
  /** Rotate: angle the next click applies. */
  angle?: number;
  /** Ghosts of the result. */
  preview?: CanonicalElement[];
  /** Stretches of wall the click takes away. */
  cut?: { start: { x: number; y: number }; end: { x: number; y: number } }[];
}

export interface TypedInput {
  length: string;
  angle: string;
  field: 'length' | 'angle';
  /** Point placement: ΔX / ΔY from `points[0]` ('@' prefix) instead of absolute X / Y. */
  relative?: boolean;
}

/** An edit shown while dragging, not saved nor undoable yet. 'total': it replaces what the drag showed so far (its
 *  distance counts from where the drag began); true: it goes on top of it. */
export type DragPreview = boolean | 'total';
/** What a drag shows on its way. */
export type DragAction = Extract<EditorAction, { preview?: unknown }>;

export type EditorAction =
  /** `explicit`: the user's own pick (remembered for the model, automatic switches then leave it). */
  | { type: 'SET_VIEW_MODE'; mode: ViewMode; explicit?: boolean }
  /** After the model was built (e.g. an AI run): 3D, unless it is empty or the user picked a view. */
  | { type: 'SHOW_MODEL_3D' }
  | { type: 'SET_FLOOR_3D_MODE'; mode: Floor3DMode }
  /** `viewMode`: the view to open in (first load of a model only); default per startViewMode. */
  | { type: 'SET_PROJECT'; model: string; project: ProjectData; grids: GridData[]; viewMode?: ViewMode }
  | { type: 'SET_LOADING'; loading: boolean }
  | { type: 'SET_LEVEL'; levelId: string }
  | { type: 'TOGGLE_LAYER'; key: string }
  | { type: 'SET_VISIBLE_LAYERS'; keys: Set<string> }
  | { type: 'TOGGLE_GRID' }
  | { type: 'TOGGLE_MINIMAP' }
  | { type: 'TOGGLE_SNAP_CATEGORY'; types: SnapType[] }
  | { type: 'SET_TOOL'; tool: Tool }
  | { type: 'SET_SPACE_HELD'; held: boolean }
  | { type: 'SET_FILTER'; filter: string | null }
  | { type: 'SET_DISCIPLINE'; discipline: string | null }
  | { type: 'TOGGLE_ARCH_CONTEXT' }
  | { type: 'TOGGLE_VIEW_OPTION'; key: ViewOptionKey }
  /** `exact`: select just these ids (a model group member on its own, Tab cycling). */
  | { type: 'SELECT'; ids: string[]; additive?: boolean; exact?: boolean }
  | { type: 'CLEAR_SELECTION' }
  | { type: 'SET_HOVER'; id: string | null }
  | { type: 'SET_MARQUEE'; marquee: { x1: number; y1: number; x2: number; y2: number } | null }
  // Document editing actions
  | { type: 'INIT_DOCUMENT'; document: DocumentState }
  /** `wallJoins`: joins snapshotted when a drag began (see geometry/wallJoins.ts).
   *  Omitted on a committed move → read from the current geometry; a preview
   *  without it does not cascade. Same for RESIZE_ELEMENT. */
  | { type: 'MOVE_ELEMENTS'; ids: string[]; dx: number; dy: number; preview?: DragPreview; wallJoins?: WallJoin[] }
  | { type: 'CREATE_ELEMENT'; element: CanonicalElement }
  | { type: 'CREATE_ELEMENTS'; elements: CanonicalElement[]; description?: string; selectPrimary?: boolean }
  | { type: 'APPLY_PATCH'; description: string; patches: Map<string, CanonicalElement | null>; before?: Map<string, CanonicalElement | null> }
  | { type: 'DELETE_ELEMENTS'; ids: string[]; /** Only what the clipboard took: the open level's */ cut?: true }
  /** `alone`: what a run's end is on stays (the caller moves it). */
  | { type: 'UPDATE_ATTRS'; id: string; attrs: Record<string, string>; alone?: true }
  /** Same attrs on several elements, one undo step (multi-selection edit). */
  | { type: 'UPDATE_ATTRS_MANY'; ids: string[]; attrs: Record<string, string> }
  | { type: 'RESIZE_ELEMENT'; id: string; changes: Partial<CanonicalElement>; preview?: boolean; wallJoins?: WallJoin[];
      /** Hosted doors / windows as they were when the drag began: they keep that plan location. */
      hostedBefore?: ReadonlyMap<string, CanonicalElement> }
  /** Drop the preview of a drag taken back half way: the document's elements as they were when it started. */
  | { type: 'CANCEL_PREVIEW' }
  /** Without `before` / `after`: everything the drag's previews changed. */
  | { type: 'COMMIT_PREVIEW'; description: string; before?: Map<string, CanonicalElement | null>; after?: Map<string, CanonicalElement | null> }
  | { type: 'SET_EDIT_MODE'; active: boolean }
  | { type: 'SET_DRAWING_STATE'; state: DrawingState | null }
  | { type: 'SET_DRAWING_TARGET'; target: { tableName: string; discipline: string; variantId?: string } | null }
  | { type: 'SET_DRAWING_ATTRS'; attrs: Record<string, string> }
  | { type: 'DUPLICATE_ELEMENTS'; ids: string[]; offset: { dx: number; dy: number }; preview?: 'total' }
  | { type: 'RELOAD_ELEMENTS'; elements: CanonicalElement[] }
  /** A level's layer read again after an external write (null: its files are gone), in the project and the open document. */
  | { type: 'EXTERNAL_LAYER_UPDATE'; levelId: string; tableName: string; layer: LayerData | null }
  | { type: 'UNDO' }
  | { type: 'REDO' }
  /** The host begins to change the files (its own undo button). */
  | { type: 'HOST_BUSY' }
  /** Where a step of the host's stands: on the undo side, on the redo side (`undone`) or nowhere (null).
   *  `add`: it is new; else only a step this history knows moves. Ends HOST_BUSY. */
  | { type: 'HOST_STEP'; id: string; undone: boolean | null; add?: boolean }
  /** An underlay edit the store has already applied, as an undo step. Same `mergeKey` in a row = one step. */
  | { type: 'RECORD_UNDERLAY_EDIT'; edit: UnderlayEdit; mergeKey?: string }
  /** `external`: read from disk, so the open document's grids are replaced too. */
  | { type: 'UPDATE_GRIDS'; grids: GridData[]; external?: boolean }
  | { type: 'UPDATE_MEP_SYSTEMS'; mepSystems: SystemDef[] }
  /** Edit the element types (Edit Type dialog): undoable; every following element updates. */
  | { type: 'UPDATE_TYPES'; types: TypeCatalog; description?: string }
  /** Replace the types without history (type files changed on disk, starter catalog written). */
  | { type: 'SET_TYPES'; types: TypeCatalog }
  /** Switch elements to a type ('' = no type): one undoable command for the whole selection. */
  | { type: 'SET_ELEMENT_TYPE'; ids: string[]; typeId: string }
  | { type: 'UPDATE_LAYER'; levelId: string; layer: LayerData }
  /** Copy the open document into the project (before a level switch, for 3D and sheets). */
  | { type: 'SYNC_DOCUMENT' }
  | { type: 'ADD_LEVEL'; level: Level }
  | { type: 'REMOVE_LEVEL'; levelId: string }
  /** `moveAbove`: every higher level shifts by the same elevation change. */
  | { type: 'RENAME_LEVEL'; levelId: string; name: string; elevation: number; number?: string; moveAbove?: boolean }
  /** Copy everything on a level to a new level (one undo step). */
  /** `others`: the levels there are, as they will be (moved up, counting on); unchanged without it. */
  | { type: 'DUPLICATE_LEVEL'; levelId: string; copies: Level[]; others?: Level[] }
  /** Copy selected elements (raw or selection ids on the open level) to other levels, same plan place. */
  /** `roofOnTop`: floor slabs copied to the top level become roof slabs. */
  | { type: 'COPY_TO_LEVELS'; ids: string[]; levelIds: string[]; roofOnTop?: boolean }
  | { type: 'SET_PROJECT_SELECTION'; levels: Map<string, string[]> | null }
  /** Per-level element patches (and optionally the new level list) as one undo step. */
  | { type: 'APPLY_LEVEL_EDITS'; description: string; patches: LevelPatches; levels?: Level[]; select?: string[] }
  | { type: 'START_GROUP_EDIT'; groupId: string }
  /** Finish editing a model group: the edited instance's members replace every other instance's. */
  | { type: 'FINISH_GROUP_EDIT' }
  /** Leave group editing, restoring the instance as it was. */
  | { type: 'CANCEL_GROUP_EDIT' }
  | { type: 'SAVE_SELECTION_SET'; name: string }
  | { type: 'DELETE_SELECTION_SET'; name: string }
  | ViewsAction;


export interface ProcessedLayer {
  key: string;
  tableName: string;
  discipline: string;
  elements: CanonicalElement[];
}

export interface LayerGroup {
  discipline: string;
  layers: LayerData[];
}

export function getFloorData(state: EditorState): FloorData | undefined {
  return state.project?.floors.get(state.currentLevel);
}
