import { VERTICAL, spanHeight, withHeight } from '../schedule/quantities.ts';
import { takenAnywhere, takenIds } from '../model/takenIds.ts';
import { withRenamed } from '../model/refs.ts';
import type { DragAction, EditorState, EditorAction, ViewMode } from './editorTypes.ts';
import type { SnapType } from '../utils/snap.ts';
import { withEndHeights, type CanonicalElement, type LineElement, type SpatialLineElement, type PointElement, type PolygonElement } from '../model/elements.ts';
import { isInsert, seatTransformed, type Missed } from '../model/seatInsert.ts';
import { emptyHistory, pushCommand, pushedCommand, createCommand } from '../model/history.ts';
import { getDefaultDrawingAttrs } from '../model/drawingSchema.ts';
import { generateId, idOnLevel, toElementId, toLevelId, toSelectionId } from '../model/ids.ts';
import { syncAnnotations } from '../annotation/sync.ts';
import { resolveHostedGeometry, computeHostedPosition } from '../geometry/hosted.ts';
import { globalHosts, parseLevelLayers, withGlobalHosts } from '../model/globalHosts.ts';
import { arcLength } from '../geometry/arc.ts';
import { resolveLineStrokeWidth } from '../utils/geometry.ts';
import { isVerticalSpanTable, lineWidthAttrForTable, pointSizeAttrsForTable } from '../model/tableRegistry.ts';
import { collectMepBranch, isMepLineTable } from '../model/mepTopology.ts';
import { followDevices } from '../mep/followDevice.ts';
import { bondEndpoints } from '../model/bondEndpoints.ts';
import { externalNodeRefs } from '../mep/externalRefs.ts';
import { followEnds, withFollowed, type EndEdit, type FollowedEnds } from '../mep/followEnds.ts';
import { parsePortRef } from '../utils/portRef.ts';
import { cleanNumber } from '../model/serialize.ts';
import { currentFloor } from './liveProject.ts';
import { withFreeIds } from './stepIds.ts';
import { rebaseList } from '../model/rebase.ts';
import { hostsOf } from '../model/rebaseInserts.ts';
import type { EditCommand, LevelSnapshot, UnderlayEdit } from '../model/history.ts';
import { parseLayer, seatHosted } from '../model/parse.ts';
import { createDocument, type DocumentState } from '../model/document.ts';
import { elementsToGrids, gridsToElements } from '../utils/gridBridge.ts';
import { TABLE_TO_DISCIPLINE } from '../types.ts';
import type { FloorData } from '../types.ts';
import { getElementModule } from '../elements/registry.ts';
import { portRefTargetsHost } from '../utils/portRef.ts';
import { pickStartDiscipline, pickStartLevel } from './startLevel.ts';
import { hasModelContent, startViewMode, toolNeeds2D } from './startViewMode.ts';
import { applyMoveJoins, applyReshapeJoins, findWallJoins, rehostChildren, vanished, wallLength } from '../geometry/wallJoins.ts';
import { countTypeUsage, reresolveElements, reresolveProject, retypeElements } from './typeEdits.ts';
import { EMPTY_CATALOG, findType, reresolveTypeAttrs, resolveTypeAttrs, retypeAttrs, typeParamKeys, typeParamState, type TypeCatalog } from '../model/types/catalog.ts';
import { typeForShape, withDefaultDrawingType } from '../model/types/drawingType.ts';
import { loadViewOptions, saveViewOptions } from './viewOptions.ts';
import { followColumnMoves } from '../model/framingCascade.ts';
import { followBoundaryWalls } from '../model/boundaryCascade.ts';
import { followColumnMovesAbove } from '../model/framingLevels.ts';
import { autoNumberCreated } from './numbering.ts';
import { regenerateBeamSystem, touchedBeamSystems } from '../model/beamSystem.ts';
import { initialViewsState } from '../views/viewTypes.ts';
import { applyStairConsistency, stairsTouchedBy } from '../model/stairElements.ts';
import { isViewsAction, PART_ACTIONS, viewsReducer } from '../views/viewsReducer.ts';
import { editPart, stepPart, withoutViewports } from './projectParts.ts';
import { dimensionChain, slideDimension } from '../annotation/chain.ts';
import { expandCopySet, cloneElements, type NumberBlocked } from '../model/copySet.ts';
import { transformElements, translation } from '../model/transform.ts';
import { cleanupGroups, GROUP_TABLE, instanceElements, isGroupable, propagateGroupEdit } from '../model/groups.ts';
import {
  applyLevelPatches, beforeOf, closeLevel, copyToLevelsPatches, leftOut, levelCopyIds, duplicateLevelPatches, levelElements, levelOfNumber, multiLevelCommand, projectNumbers,
  redoMulti, settledDocument, stepLevels, stepPatch, undoMulti, withGrids, type LevelPatches,
} from './levelEdits.ts';
import { editGlobalSpan, GLOBAL_SPAN_FIELDS, inGlobal, moveGlobal, skipsLevels, stepGlobal, withoutLost } from './globalElements.ts';
import { realizedStep } from './realizedStep.ts';
import { isNamed, keptWithout, undoKept, withKept } from './removeLevel.ts';
import { besideWalls, CORNER_STUB, insertSill, nearestFree, occupiedSpans } from '../tools/insertFit.ts';
import { metre, lengthOr } from '../annotation/geometry.ts';
import { getModifyOptions } from '../tools/modifyOptions.ts';
import { rememberedWallOptions } from '../tools/wallDrawTool.ts';
import { comesOff, heldBy, isPinned, lockedOf } from '../model/pins.ts';

export { settledDocument };

/** Tables hidden by default (user can toggle on via layer panel). */
const HIDDEN_BY_DEFAULT = new Set(['ceiling']);

/** localStorage key for the user's disabled snap types (persists across reloads). */
const DISABLED_SNAP_KEY = 'bimdown-disabled-snap-types';

function loadDisabledSnapTypes(): Set<SnapType> {
  try {
    const raw = localStorage.getItem(DISABLED_SNAP_KEY);
    if (raw) return new Set(JSON.parse(raw) as SnapType[]);
  } catch { /* ignore malformed / unavailable storage */ }
  return new Set();
}

function saveDisabledSnapTypes(types: Set<SnapType>): void {
  try {
    localStorage.setItem(DISABLED_SNAP_KEY, JSON.stringify([...types]));
  } catch { /* ignore unavailable storage */ }
}

/** Add all non-hidden layer keys from every floor to a visibleLayers set. */
/** Door / window / opening: hosted children that slide along their host line. */
function isLineHostedChild(tableName: string): boolean {
  return getElementModule(tableName)?.archetype === 'hosted';
}

/** Attrs whose edit re-applies the stair riser rule. */
const SPAN_KEYS = ['base_level_id', 'base_offset', 'top_level_id', 'top_offset'];
const STAIR_Z_KEYS = new Set(['step_count', 'base_offset', 'top_level_id', 'top_offset', 'start_z', 'end_z']);

function addAllFloorLayers(visibleLayers: Set<string>, floors: Map<string, import('../types.ts').FloorData>): void {
  for (const [, f] of floors) {
    for (const l of f.layers) {
      if (!HIDDEN_BY_DEFAULT.has(l.tableName)) {
        visibleLayers.add(`${l.discipline}/${l.tableName}`);
      }
    }
  }
}

export const initialState: EditorState = {
  modelName: '',
  project: null,
  grids: [],
  loading: true,

  currentLevel: '',

  viewMode: '2d',
  viewModePref: null,
  floor3DMode: 'all',

  readonly: false,
  visibleLayers: new Set(),
  hiddenLayers: new Set(),
  showGrid: true,
  showMinimap: false,
  disabledSnapTypes: loadDisabledSnapTypes(),

  activeTool: 'select',
  previousTool: 'select',
  activeFilter: null,
  activeDiscipline: null,
  showArchContext: true,
  viewOptions: loadViewOptions(),
  spaceHeld: false,

  selectedIds: new Set(),
  hoveredId: null,

  marquee: null,

  document: null,
  history: emptyHistory,
  editMode: false,
  drawingTarget: null,
  drawingAttrs: {},
  drawingState: null,
  documentVersion: 0,
  lastMutation: null,

  views: initialViewsState,

  groupEdit: null,
  selectionSets: [],
};

/** Collect discipline/tableName keys from element maps for lastMutation tracking */
function collectMutationKeys(...maps: Map<string, CanonicalElement | null>[]): string[] {
  const keys = new Set<string>();
  for (const map of maps) {
    for (const el of map.values()) if (el) keys.add(`${el.discipline}/${el.tableName}`);
  }
  return Array.from(keys);
}

/**
 * Run the MEP endpoint-bonding pass and merge any resulting patches into
 * `nextElements` + the history before/after maps. Mutates `before` / `after`
 * in place; returns the (possibly extended) elements map. Skips quickly when
 * no MEP curves changed.
 */
function applyEndpointBonding(
  nextElements: Map<string, CanonicalElement>,
  candidatePipeIds: Iterable<string>,
  before: Map<string, CanonicalElement | null>,
  after: Map<string, CanonicalElement | null>,
  state: EditorState,
): Map<string, CanonicalElement> {
  const candidates: string[] = [];
  for (const id of candidatePipeIds) {
    const el = nextElements.get(id);
    if (el && isMepLineTable(el.tableName)) candidates.push(id);
  }
  if (candidates.length === 0) return nextElements;
  const bond = bondEndpoints(nextElements, candidates, takenIds({ ...state, document: { levelId: state.document!.levelId, elements: nextElements } }));
  if (!bond) return nextElements;

  const next = new Map(nextElements);
  for (const el of bond.newElements) {
    next.set(el.id, el);
    if (!before.has(el.id)) before.set(el.id, null);
    after.set(el.id, el);
  }
  for (const [id, el] of bond.updates) {
    if (!before.has(id)) before.set(id, nextElements.get(id) ?? null);
    next.set(id, el);
    after.set(id, el);
  }
  return next;
}

/** Garbage-collect passive mep_node rows that no longer serve any purpose
 *  (< 2 MEP curves reference them via `from`/`to`). Active fittings — those
 *  with `kind` set (valve / damper / pump / …) — are user-placed and never
 *  auto-removed. Mutates `nextElements`, `before`, `after` in place and
 *  returns the (possibly trimmed) elements map. */
function cleanupOrphanMepNodes(
  nextElements: Map<string, CanonicalElement>,
  before: Map<string, CanonicalElement | null>,
  after: Map<string, CanonicalElement | null>,
  /** Node ids that runs on other levels reference (riser ends): never orphans. */
  keep: ReadonlySet<string> = new Set(),
): Map<string, CanonicalElement> {
  // Index mep_node ids (raw + level-stripped) so port-ref hostId values
  // resolve regardless of which form was written.
  const nodeById = new Map<string, CanonicalElement>();
  const nodeByStripped = new Map<string, CanonicalElement>();
  for (const el of nextElements.values()) {
    if (el.tableName !== 'mep_node') continue;
    nodeById.set(el.id, el);
    const colon = el.id.indexOf(':');
    if (colon >= 0) nodeByStripped.set(el.id.substring(colon + 1), el);
  }
  if (nodeById.size === 0) return nextElements;

  type RefEntry = { pipeId: string; side: 'from' | 'to'; nodeId: string };
  const refs: RefEntry[] = [];
  const counts = new Map<string, number>();
  for (const el of nextElements.values()) {
    if (el.tableName !== 'duct' && el.tableName !== 'pipe' &&
        el.tableName !== 'conduit' && el.tableName !== 'cable_tray') continue;
    if (el.geometry !== 'line' && el.geometry !== 'spatial_line') continue;
    for (const side of ['from', 'to'] as const) {
      const parsed = parsePortRef(el.attrs[side]);
      if (!parsed) continue;
      const node = nodeById.get(parsed.hostId) ?? nodeByStripped.get(parsed.hostId);
      if (!node) continue;
      refs.push({ pipeId: el.id, side, nodeId: node.id });
      counts.set(node.id, (counts.get(node.id) ?? 0) + 1);
    }
  }

  const doomed = new Set<string>();
  for (const node of nodeById.values()) {
    // Active fittings are user-placed — never auto-delete.
    if ((node.attrs.kind ?? '').trim()) continue;
    if (keep.has(node.id)) continue;
    // A cap / deliberate open end keeps its single run.
    const single = node.attrs.fitting === 'cap' || node.attrs.fitting === 'open';
    if ((counts.get(node.id) ?? 0) < (single ? 1 : 2)) doomed.add(node.id);
  }
  if (doomed.size === 0) return nextElements;

  const next = new Map(nextElements);
  for (const id of doomed) {
    const original = nextElements.get(id);
    if (!before.has(id)) before.set(id, original ?? null);
    after.set(id, null);
    next.delete(id);
  }
  // Clear refs that point at the doomed nodes so surviving pipes don't
  // carry dangling `host_id` strings forward.
  for (const r of refs) {
    if (!doomed.has(r.nodeId)) continue;
    const pipe = next.get(r.pipeId);
    if (!pipe) continue;
    if (!before.has(pipe.id)) before.set(pipe.id, pipe);
    const updated: CanonicalElement = {
      ...pipe,
      attrs: { ...pipe.attrs, [r.side]: '' },
    };
    next.set(pipe.id, updated);
    after.set(pipe.id, updated);
  }
  return next;
}

/** Actions that mutate the document — blocked in readonly mode. */
const MUTATION_ACTIONS: Set<string> = new Set([
  'CREATE_ELEMENT', 'CREATE_ELEMENTS', 'DELETE_ELEMENTS', 'MOVE_ELEMENTS', 'RESIZE_ELEMENT',
  'UPDATE_ATTRS', 'UPDATE_ATTRS_MANY', 'COMMIT_PREVIEW', 'DUPLICATE_ELEMENTS', 'APPLY_PATCH',
  'UNDO', 'REDO', 'RECORD_UNDERLAY_EDIT', 'ADD_LEVEL', 'REMOVE_LEVEL', 'RENAME_LEVEL',
  'UPDATE_TYPES', 'SET_ELEMENT_TYPE',
  'DUPLICATE_LEVEL', 'COPY_TO_LEVELS', 'APPLY_LEVEL_EDITS', 'START_GROUP_EDIT', 'FINISH_GROUP_EDIT', 'CANCEL_GROUP_EDIT',
]);

/** Tools allowed in readonly mode — everything else is blocked. */
const READONLY_TOOLS: Set<string> = new Set(['select', 'orbit', 'pan', 'zoom']);

const CANCELS_DRAG = new Set<EditorAction['type']>(['SET_TOOL', 'SET_LEVEL', 'UNDO', 'REDO']);
/** What a run's `from` / `to` can name. */
const MEP_HOSTS: ReadonlySet<string> = new Set(['mep_node', 'equipment', 'terminal']);
const ENDS_DRAG = new Set<EditorAction['type']>(['COMMIT_PREVIEW', 'CANCEL_PREVIEW', 'APPLY_PATCH']);

/** Actions on the selection that also reach a project-wide selection's other levels. */
const PROJECT_SELECTION_ACTIONS = new Set<EditorAction['type']>(['DELETE_ELEMENTS', 'SET_ELEMENT_TYPE', 'UPDATE_ATTRS_MANY']);

type IdsAction = Extract<EditorAction, { ids: string[] }>;
/** Edits of the elements they name, on whatever level those are ("lv-2:w-1" is not the open level's w-1). */
const NAMED_EDITS = new Set<EditorAction['type']>([...PROJECT_SELECTION_ACTIONS, 'MOVE_ELEMENTS', 'DUPLICATE_ELEMENTS']);

export function editorReducer(state: EditorState, action: EditorAction): EditorState {
  if (action.type === 'SET_PROJECT_SELECTION') {
    return { ...state, projectSelection: action.levels && action.levels.size > 0 ? action.levels : undefined };
  }
  if (state.hostBusy && !state.readonly && action.type !== 'HOST_STEP') {
    const held = { ...state, readonly: true };
    const next = editorReducer(held, action);
    return next === held ? state : { ...next, readonly: false };
  }
  if (!state.readonly) {
    const r = onOwnLevels(state, action);
    if (r) return r;
  }
  // Nothing is dragged while there are no edits: let go of then, a drag never happened
  if (state.readonly && ENDS_DRAG.has(action.type)) action = { type: 'CANCEL_PREVIEW' };
  const dragBefore = state.drag;
  if ('preview' in action && action.preview) {
    const drag = { ...state.drag, action: wholeDrag(state.drag?.action, action) };
    // After someone else's change it goes on from what is there now
    if (drag.rebased) {
      const next = redrag({ ...state, document: settledDocument(state) }, drag.action);
      return keepsLast(action, state, next) ? { ...state, refusal: next.refusal } : { ...next, drag };
    }
    state = { ...state, drag };
  } else if (state.drag && (ENDS_DRAG.has(action.type) || CANCELS_DRAG.has(action.type))) {
    // (what the pointer remembers from before someone else's change is no step to go back to)
    const { rebased } = state.drag;
    state = { ...state, drag: null };
    if (rebased && action.type === 'COMMIT_PREVIEW') {
      if (!state.preview) return state;
      action = { type: action.type, description: action.description };
    }
    // Ended by another edit (a run put into the one it was dropped on): one step with all the drag changed
    if (action.type === 'APPLY_PATCH' && state.preview) {
      const now = state.document?.elements;
      action = { ...action, before: new Map([...action.before ?? [], ...state.preview]), patches: new Map([...[...state.preview.keys()].map(id => [id, now?.get(id) ?? null] as const), ...action.patches]) };
    }
  }
  // Another tool or level, or an undo, in the middle of a drag: the drag never happened.
  // A preview counted from the drag's start: it starts there again
  if (state.preview && (CANCELS_DRAG.has(action.type) || ('preview' in action && action.preview === 'total'))) state = coreReducer(state, { type: 'CANCEL_PREVIEW' });
  const next = sectionSeen(state, keepHidden(state, onLevel(state, trackPreview(state, cascadeBoundaryWalls(state, cascadeBeamSystems(state, coreReducer(state, action), action), action), action), action), action));
  if (keepsLast(action, state, next)) return { ...next, drag: dragBefore };
  // The host is done with its step: a drag still held goes on from what that left
  if (action.type === 'HOST_STEP' && state.hostBusy && next.drag) return { ...redrag({ ...next, document: settledDocument(next) }, next.drag.action), drag: { ...next.drag, rebased: true } };
  // Any selection change ends a project-wide selection
  return next.projectSelection && next.selectedIds !== state.selectedIds ? { ...next, projectSelection: undefined } : next;
}

/** Alike but for the noise of adding up small moves. */
function sameElement(a: CanonicalElement | null, b: CanonicalElement | null): boolean {
  const round = (_: string, v: unknown) => {
    const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v;
    return typeof n === 'number' && Number.isFinite(n) ? Math.round(n * 1e6) / 1e6 + 0 : v;
  };
  return a === b || (!!a && !!b && JSON.stringify(a, round) === JSON.stringify(b, round));
}

/** The step an edit just pushed keeps the level it was made on. */
function onLevel(prev: EditorState, next: EditorState, action: EditorAction): EditorState {
  if (next.history === prev.history) return next;
  const cmd = pushedCommand(prev.history, next.history, action);
  if (!cmd || cmd.levelId) return next;
  const levelId = prev.document?.levelId || prev.currentLevel;
  const hosts = hostsOf(cmd, withGlobalHosts(next.project, levelId, next.document?.elements ?? new Map()));
  return { ...next, history: { ...next.history, undoStack: [...next.history.undoStack.slice(0, -1), { ...cmd, levelId, ...(hosts.size > 0 ? { hosts } : {}) }] } };
}

/** Keep `state.preview`: what a drag's previews changed, until an edit (its commit) or another document ends it. */
function trackPreview(prev: EditorState, next: EditorState, action: EditorAction): EditorState {
  if (!('preview' in action && action.preview)) {
    const over = next.preview && (next.lastMutation !== prev.lastMutation || !next.document);
    return over ? { ...next, preview: null } : next;
  }
  const was = prev.document?.elements, now = next.document?.elements;
  if (!was || !now || was === now) return next;
  const preview = new Map(prev.preview ?? []);
  for (const [id, el] of now) if (was.get(id) !== el && !preview.has(id)) preview.set(id, was.get(id) ?? null);
  for (const [id, el] of was) if (!now.has(id) && !preview.has(id)) preview.set(id, el);
  return { ...next, preview };
}

/** A step the drag can't take, which leaves it at the last one (one counted from the start goes back there). */
function keepsLast(action: EditorAction, prev: EditorState, next: EditorState): boolean {
  return 'preview' in action && !!action.preview && action.preview !== 'total' && next.refusal !== prev.refusal;
}

/** The drag up to and with `action`, as one step from where it began. */
function wholeDrag(so: DragAction | undefined, action: DragAction): DragAction {
  if (action.type === 'MOVE_ELEMENTS' && action.preview !== 'total' && so?.type === 'MOVE_ELEMENTS') return { ...action, dx: so.dx + action.dx, dy: so.dy + action.dy };
  if (action.type === 'RESIZE_ELEMENT' && so?.type === 'RESIZE_ELEMENT' && so.id === action.id) {
    const attrs = { ...so.changes.attrs, ...action.changes.attrs };
    return { ...action, changes: { ...so.changes, ...action.changes, ...(Object.keys(attrs).length > 0 ? { attrs } : {}) } as typeof action.changes };
  }
  return action;
}

/**
 * Make a drag again on `state`, which has nothing of it: with the walls joined
 * and the doors placed as they are now. Nothing of it shows when what it
 * dragged is gone, or while there are no edits.
 */
function redrag(state: EditorState, drag: DragAction): EditorState {
  const elements = state.document?.elements;
  if (state.readonly || state.hostBusy) return { ...state, preview: null };
  // (a door whose wall alone was deleted is not dragged by itself)
  if (!(drag.type === 'RESIZE_ELEMENT' ? [drag.id] : drag.ids).some(id => elements?.has(toElementId(id)))) return { ...state, preview: null };
  const joins = (ids: string[]) => findWallJoins(elements!, ids.map(toElementId));
  const action = drag.type === 'DUPLICATE_ELEMENTS' ? drag
    : drag.type === 'MOVE_ELEMENTS' ? { ...drag, ids: drag.ids.filter(id => elements!.has(toElementId(id))), ...(drag.wallJoins ? { wallJoins: joins(drag.ids) } : {}) }
      : { ...drag, hostedBefore: undefined, ...(drag.wallJoins ? { wallJoins: joins([drag.id]) } : {}) };
  return editorReducer({ ...state, preview: null, drag: null }, action);
}

/**
 * Someone else's change came in (`next`). It goes under a drag in progress,
 * which is made again on top of it; earlier steps are undone on top of it, not
 * over it (model/rebase.ts).
 */
function afterExternal(prev: EditorState, next: EditorState): EditorState {
  const mark = (c: EditCommand): EditCommand => (c.external ? c : { ...c, external: true });
  const out: EditorState = {
    ...next,
    history: dropLost(next, { undoStack: next.history.undoStack.map(mark), redoStack: next.history.redoStack.map(mark) }),
    groupEdit: next.groupEdit && { ...next.groupEdit, external: true },
  };
  if (!prev.drag && !prev.preview) return out;
  const base: EditorState = { ...out, preview: null, document: next.document === prev.document ? settledDocument(prev) : next.document };
  if (!prev.drag) return base;
  const drag = { ...prev.drag, rebased: true };
  return { ...(prev.preview ? redrag(base, drag.action) : base), drag };
}

/** `shown` plus the layers of `next` that `prev` did not have on the same level (a new layer shows). */
function withNewLayers(shown: Set<string>, prev: ReadonlyMap<string, FloorData> | undefined, next: ReadonlyMap<string, FloorData>): Set<string> {
  const out = new Set(shown);
  for (const [id, floor] of next) {
    const had = new Set(prev?.get(id)?.layers.map(l => l.tableName));
    for (const l of floor.layers) {
      if (!had.has(l.tableName) && !HIDDEN_BY_DEFAULT.has(l.tableName)) out.add(`${l.discipline}/${l.tableName}`);
    }
  }
  return out;
}

/** After undo / redo of a step others have built on: hosted elements back on their walls, followers on the types as they are. */
function settleRebased(state: EditorState, cmd: EditCommand, typesBefore: TypeCatalog | undefined): EditorState {
  if (!cmd.external || !state.document) return state;
  const { next } = reresolveElements(state.document.elements, typesBefore, state.project?.types);
  const elements = [...next.values()].map(el => (el.hostId ? { ...el } : el));
  seatHosted(elements, globalHosts(state.project));
  return { ...state, document: createDocument(state.document.levelId, elements) };
}

/** The catalog with a step's own type changes taken back (or done again); types others added or changed stay. */
function stepTypes(state: EditorState, cmd: EditCommand, from: TypeCatalog, to: TypeCatalog): TypeCatalog {
  const now = state.project?.types ?? EMPTY_CATALOG;
  const types = rebaseList(now.types, from.types, to.types, id => !!cmd.external && countTypeUsage(state, id) > 0);
  // (saved: the files on disk hold the edited types and must be rewritten)
  return { types, saved: true, fromDisk: false };
}

/**
 * Associative beam systems: an edit that changed a beam_system (spacing,
 * direction, type, bay outline, deletion) regenerates its beams in the same
 * undo step (model/beamSystem.ts). Undo / redo replay the stored patch.
 */
function cascadeBeamSystems(prev: EditorState, next: EditorState, action: EditorAction): EditorState {
  if (!next.document || next.document.levelId !== prev.document?.levelId) return next;
  const cmd = pushedCommand(prev.history, next.history, action);
  if (!cmd || cmd.multi || cmd.level) return next;
  const touched = touchedBeamSystems(cmd.before, cmd.after);
  if (touched.length === 0) return next;
  const elements = new Map(next.document.elements);
  const before = new Map(cmd.before), after = new Map(cmd.after);
  let changed = false, drawn = false;
  for (const id of touched) {
    const sys = elements.get(id);
    if (sys && !before.get(id)) drawn = true;
    const patch = sys && sys.geometry === 'polygon'
      ? regenerateBeamSystem(sys, elements, next.project?.types, takenIds({ ...next, document: { levelId: next.document.levelId, elements } }))
      // Deleted system: its beams go too (unless the edit deleted them already)
      : new Map([...elements.values()].filter(e => e.tableName === 'beam' && e.attrs.beam_system_id === id).map(e => [e.id, null] as const));
    for (const [bid, b] of patch) {
      if (!before.has(bid)) before.set(bid, prev.document.elements.get(bid) ?? null);
      after.set(bid, b);
      if (b) elements.set(bid, b); else elements.delete(bid);
      changed = true;
    }
  }
  if (!changed) return next;
  const undoStack = [...next.history.undoStack.slice(0, -1), { ...cmd, before, after }];
  const version = next.documentVersion;
  const keys = new Set([...(next.lastMutation?.version === version ? next.lastMutation.keys : []), 'structure/beam']);
  // A new system shows its beams; editing one leaves a layer the user switched off alone
  const show = drawn || !prev.hiddenLayers.has('structure/beam');
  return {
    ...next,
    document: { ...next.document, elements },
    history: { ...next.history, undoStack },
    lastMutation: { version, keys: [...keys] },
    visibleLayers: show ? new Set([...next.visibleLayers, 'structure/beam']) : next.visibleLayers,
  };
}

/**
 * Wall-bounded floors / roofs / ceilings follow their walls in the same undo
 * step (model/boundaryCascade.ts); undo / redo replay the stored patch.
 */
function cascadeBoundaryWalls(prev: EditorState, next: EditorState, action: EditorAction): EditorState {
  if (!next.document || next.document.levelId !== prev.document?.levelId) return next;
  const cmd = pushedCommand(prev.history, next.history, action);
  if (!cmd || cmd.multi || cmd.level) return next;
  const patch = followBoundaryWalls(cmd.before, cmd.after, next.document.elements, next.project?.types, prev.project?.types);
  if (patch.size === 0) return next;
  const elements = new Map(next.document.elements);
  const before = new Map(cmd.before), after = new Map(cmd.after);
  const keys = new Set(next.lastMutation?.version === next.documentVersion ? next.lastMutation.keys : []);
  for (const [id, el] of patch) {
    if (!before.has(id)) before.set(id, prev.document.elements.get(id) ?? null);
    after.set(id, el);
    elements.set(id, el);
    keys.add(`${el.discipline}/${el.tableName}`);
  }
  const undoStack = [...next.history.undoStack.slice(0, -1), { ...cmd, before, after }];
  return {
    ...next,
    document: { ...next.document, elements },
    history: { ...next.history, undoStack },
    lastMutation: { version: next.documentVersion, keys: [...keys] },
  };
}

/** Selection ids that are not on the open level, by the level they are on ('global': the multi-storey elements). */
function otherLevels(state: EditorState, ids: readonly string[]): { open: string[]; others: Map<string, string[]> } {
  const openId = state.document?.levelId ?? state.currentLevel;
  const open: string[] = [], others = new Map<string, string[]>();
  for (const id of ids) {
    const lv = toLevelId(id);
    if (lv === null || lv === openId || (lv !== 'global' && !state.project?.levels.some(l => l.id === lv))) open.push(id);
    else others.set(lv, [...(others.get(lv) ?? []), toElementId(id)]);
  }
  return { open, others };
}

/**
 * An edit reaches the elements it names where they are: those of other levels
 * (picked in 3D, or a project-wide selection) as if their level were open, all
 * in one undo step. Null: only the open level is concerned, the usual way.
 */
function onOwnLevels(state: EditorState, action: EditorAction): EditorState | null {
  if (!state.project) return null;
  if (action.type === 'UPDATE_ATTRS' || action.type === 'RESIZE_ELEMENT') {
    if (otherLevels(state, [action.id]).others.size === 0) return null;
    // (a drag starts by opening the element's level: SELECT)
    return action.type === 'UPDATE_ATTRS' ? editorReducer(state, { type: 'UPDATE_ATTRS_MANY', ids: [action.id], attrs: action.attrs }) : state;
  }
  if (action.type === 'DELETE_ELEMENTS' && action.cut) {
    const { open, others } = otherLevels(state, action.ids);
    if (others.size === 0 && !state.projectSelection) return null;
    return refuse(editorReducer({ ...state, projectSelection: undefined }, { type: 'DELETE_ELEMENTS', ids: open }), 'notice.cutHere');
  }
  if (!NAMED_EDITS.has(action.type)) return null;
  const { open, others } = otherLevels(state, (action as IdsAction).ids);
  const project = PROJECT_SELECTION_ACTIONS.has(action.type) && state.projectSelection && isSelection(state, open) ? state.projectSelection : null;
  for (const [levelId, raw] of project ?? []) if (levelId !== state.document?.levelId) others.set(levelId, [...new Set([...(others.get(levelId) ?? []), ...raw])]);
  if (others.size === 0) return null;
  const global = others.get('global');
  others.delete('global');
  if (global && action.type === 'UPDATE_ATTRS_MANY' && open.length + others.size === 0 && Object.keys(action.attrs).every(k => GLOBAL_SPAN_FIELDS.has(k))) {
    const { next, refused } = editGlobalSpan(state, global, action.attrs);
    const done = refused ? refuse(onLevel(state, next, action), refused.key, refused.values) : onLevel(state, next, action);
    // Back on a level that is not open: the plan opens it, so that the wall stays in view
    const to = state.viewMode === '2d' ? [...done.selectedIds].map(toLevelId).find(lv => lv && lv !== 'global') : null;
    return to && to !== done.currentLevel ? { ...goToLevel(done, to), selectedIds: done.selectedIds } : done;
  }
  const here = { ...action, ids: open } as IdsAction;
  if (others.size === 0 || ('preview' in action && action.preview)) {
    const next = open.length > 0 ? editorReducer(state, here) : state;
    return global ? refuse(next, 'notice.globalElement') : next;
  }
  const next = editLevels(state, here, others);
  const done = action.type === 'DELETE_ELEMENTS' || action.type === 'DUPLICATE_ELEMENTS' || !project ? next : { ...next, projectSelection: project };
  return global ? refuse(done, 'notice.globalElement') : done;
}

function isSelection(state: EditorState, ids: string[]): boolean {
  const sel = new Set(otherLevels(state, [...state.selectedIds]).open.map(toElementId));
  return ids.length === sel.size && ids.every(id => sel.has(toElementId(id)));
}

/** Why an edit was not made, or not all of it, or what else it changed: shown as a notice. */
function refuse(state: EditorState, key: string, values?: Record<string, unknown>): EditorState {
  return { ...state, refusal: { seq: (state.refusal?.seq ?? 0) + 1, key, values } };
}

/** The heights `attrs` gives a run's ends; one that comes off its node there takes nothing along. */
function endEditOf(el: CanonicalElement, attrs: Readonly<Record<string, string | undefined>>): EndEdit {
  const at = (key: 'start_z' | 'end_z', ref: 'from' | 'to') => {
    const z = parseFloat(attrs[key] ?? '');
    return Number.isFinite(z) && (attrs[ref] === undefined || attrs[ref] === (el.attrs[ref] ?? '')) ? z : undefined;
  };
  return { id: el.id, start: at('start_z', 'from'), end: at('end_z', 'to') };
}

/** Says what went along with the ends of runs, and which stayed and why. */
function sayFollowed(state: EditorState, { held, runs }: Pick<FollowedEnds, 'held' | 'runs'>, asked: number): EditorState {
  return held.size + runs === 0 ? state : refuse(state, 'runEnds', { asked, held: held.size, why: [...new Set(held.values())], runs });
}

/** The same of several levels, as one. */
function bothFollowed(a: Record<string, unknown>, b: Record<string, unknown>): Record<string, unknown> {
  const sum = (k: string) => Number(a[k]) + Number(b[k]);
  return { asked: sum('asked'), held: sum('held'), runs: sum('runs'), why: [...new Set([...a.why as string[], ...b.why as string[]])] };
}

function editLevels(state: EditorState, action: IdsAction, others: ReadonlyMap<string, string[]>): EditorState {
  const doc = state.document;
  const plain: EditorState = { ...state, projectSelection: undefined, history: emptyHistory, refusal: undefined };
  const patches: LevelPatches = new Map();
  const toGlobal: CanonicalElement[] = [];
  let project = state.project!, description: string = action.type, locked = 0, refusal: EditorState['refusal'];
  const selected = new Set<string>();
  // (ids for global/ look at every level: the open one as it is now)
  if (doc && 'attrs' in action && ['top_level_id', 'start_z', 'end_z'].some(k => k in action.attrs)) project = { ...project, floors: new Map(project.floors).set(doc.levelId, currentFloor(state, doc.levelId)!) };
  const run = (levelId: string, elements: Map<string, CanonicalElement>, ids: string[]) => {
    const there: EditorState = {
      ...plain, project, currentLevel: levelId, document: { levelId, elements },
      selectedIds: new Set(ids.map(id => toSelectionId(levelId, toElementId(id)))),
    };
    const edit = { ...action, ids: [...there.selectedIds] } as IdsAction;
    const out = syncAnnotations(there, editorReducer(there, edit), edit);
    const cmd = out.history.undoStack.at(-1);
    if (cmd) description = cmd.description;
    if (cmd?.toGlobal) toGlobal.push(...cmd.toGlobal);
    if (out.refusal?.key === 'notice.lockedKept') locked += Number(out.refusal.values?.count);
    else if (out.refusal?.key === 'runEnds' && refusal?.key === 'runEnds') refusal = { ...refusal, values: bothFollowed(refusal.values!, out.refusal.values!) };
    else if (out.refusal) refusal = out.refusal;
    if (out.project) project = { ...project, globalLayers: out.project.globalLayers, types: out.project.types };
    for (const id of out.selectedIds) selected.add(id);
    if (cmd?.multi) for (const [lv, p] of cmd.multi.floors) patches.set(lv, new Map([...(patches.get(lv) ?? []), ...p.after]));
    else if (cmd) patches.set(levelId, new Map([...(patches.get(levelId) ?? []), ...cmd.after]));
  };
  if (doc && action.ids.length > 0) run(doc.levelId, doc.elements, action.ids);
  for (const [levelId, ids] of others) run(levelId, withGrids(state, levelElements(state, levelId)), ids);
  let next = pushMultiLevel({ ...state, project: { ...state.project!, types: project.types } }, description, patches);
  if (toGlobal.length > 0 && next.history !== state.history) {
    next = moveGlobal(next, [], toGlobal);
    next = { ...next, history: { ...next.history, undoStack: [...next.history.undoStack.slice(0, -1), { ...next.history.undoStack.at(-1)!, toGlobal }] } };
  }
  next = { ...next, projectSelection: undefined, ...(action.type === 'DELETE_ELEMENTS' || action.type === 'DUPLICATE_ELEMENTS' ? { selectedIds: selected, editMode: false } : {}) };
  next = onLevel(state, next, action);
  return locked > 0 ? refuse(next, 'notice.lockedKept', { count: locked }) : refusal ? refuse(next, refusal.key, refusal.values) : next;
}

/** Actions that work out which layers show: what the user switched off stays off. */
const SHOWS_LAYERS = new Set<EditorAction['type']>(['SET_LEVEL', 'SET_VIEW_MODE', 'SHOW_MODEL_3D', 'SET_FLOOR_3D_MODE', 'SET_TOOL', 'SET_PROJECT', 'UPDATE_LAYER', 'UPDATE_GRIDS', 'SYNC_DOCUMENT']);

/** `hiddenLayers` in step with `visibleLayers`: other actions show a layer because the user drew or changed something on it. */
function keepHidden(prev: EditorState, next: EditorState, action: EditorAction): EditorState {
  if (next.visibleLayers === prev.visibleLayers && next.hiddenLayers === prev.hiddenLayers) return next;
  if (action.type === 'SET_PROJECT' && next.modelName !== prev.modelName) return { ...next, hiddenLayers: new Set() };
  const hidden = next.hiddenLayers;
  if (SHOWS_LAYERS.has(action.type)) {
    if (![...hidden].some(k => next.visibleLayers.has(k))) return next;
    return { ...next, visibleLayers: new Set([...next.visibleLayers].filter(k => !hidden.has(k))) };
  }
  const out = new Set([...hidden].filter(k => !next.visibleLayers.has(k)));
  if (action.type === 'TOGGLE_LAYER' || action.type === 'SET_VISIBLE_LAYERS') {
    for (const k of prev.visibleLayers) if (!next.visibleLayers.has(k)) out.add(k);
  }
  return out.size === hidden.size && [...out].every(k => hidden.has(k)) ? next : { ...next, hiddenLayers: out };
}

/** Switch 2D / 3D: the plan has no orbit tool, and 3D all-floors shows every floor's layers. */
function applyViewMode(state: EditorState, mode: ViewMode): EditorState {
  let tool = state.activeTool;
  if (mode === '2d' && tool === 'orbit') tool = 'select';
  // Entering 3D all-floors after a 2D level switch (which keeps only that
  // level's layers): show every floor's layers again, e.g. the columns and
  // foundations of the levels below.
  let visibleLayers = state.visibleLayers;
  if (mode === '3d' && state.floor3DMode === 'all' && state.project) {
    visibleLayers = new Set(visibleLayers);
    addAllFloorLayers(visibleLayers, state.project.floors);
  }
  // The plan shows one level: a selection made across levels in 3D keeps what is on it
  let selectedIds = state.selectedIds;
  if (mode === '2d' && [...selectedIds].some(id => { const lv = toLevelId(id); return lv !== null && lv !== 'global' && lv !== state.currentLevel; })) {
    selectedIds = new Set(otherLevels(state, [...selectedIds]).open);
  }
  return { ...state, viewMode: mode, activeTool: tool, visibleLayers, selectedIds, backTo3D: false };
}

function coreReducer(state: EditorState, action: EditorAction): EditorState {
  // Readonly guard: silently reject all mutation actions
  if (state.readonly && MUTATION_ACTIONS.has(action.type)) return state;

  // Readonly guard: only allow view/navigation tools
  if (state.readonly && action.type === 'SET_TOOL' && !READONLY_TOOLS.has(action.tool)) return state;

  if (isViewsAction(action)) {
    const next = viewsReducer(state, action);
    return PART_ACTIONS.has(action.type) && !('persist' in action && action.persist) ? afterExternal(state, next) : next;
  }

  switch (action.type) {
    case 'SET_VIEW_MODE': {
      const next = applyViewMode(state, action.mode);
      return action.explicit ? { ...next, viewModePref: action.mode } : next;
    }

    case 'SHOW_MODEL_3D':
      if (state.viewMode === '3d' || state.viewModePref || !hasModelContent(state.project)) return state;
      // Not while the user is drawing / modifying in the plan
      if (toolNeeds2D(state.activeTool)) return state;
      return applyViewMode(state, '3d');

    case 'SET_FLOOR_3D_MODE': {
      let visibleLayers = state.visibleLayers;
      // When switching to all-floors mode, include layers from every floor
      if (action.mode === 'all' && state.project) {
        visibleLayers = new Set(visibleLayers);
        addAllFloorLayers(visibleLayers, state.project.floors);
      }
      return { ...state, floor3DMode: action.mode, visibleLayers };
    }

    case 'SET_PROJECT': {
      const { model, project, grids } = action;

      // Preserve current level if it still exists in the new data
      const keepLevel = state.currentLevel && project.levels.some(l => l.id === state.currentLevel);

      let currentLevel = '';
      let visibleLayers = new Set<string>();
      let activeDiscipline: string | null = (!state.project && state.startAt?.discipline) || pickStartDiscipline(project);

      if (keepLevel) {
        currentLevel = state.currentLevel;
        visibleLayers = withNewLayers(state.visibleLayers, state.project?.floors, project.floors);
        activeDiscipline = state.activeDiscipline;
      } else if (project.floors.size > 0) {
        const startId = (state.startAt && project.floors.has(state.startAt.level) ? state.startAt.level : null) || pickStartLevel(project) || project.levels.find(l => project.floors.has(l.id))?.id;
        if (startId) {
          currentLevel = startId;
          const floor = project.floors.get(startId);
          if (floor) {
            visibleLayers = new Set(floor.layers
              .filter(l => !HIDDEN_BY_DEFAULT.has(l.tableName))
              .map(l => `${l.discipline}/${l.tableName}`));
          }
        }
      } else if (project.levels.length > 0) {
        // New/empty project: auto-select first level so editor is ready to draw
        currentLevel = project.levels[0].id;
      }
      // Always show grids by default
      if (grids.length > 0) visibleLayers.add('reference/grid');
      // Include global layers (mesh, global railing, etc.)
      for (const gl of project.globalLayers) visibleLayers.add(`${gl.discipline}/${gl.tableName}`);
      // In all-floors 3D mode, include layers from every floor
      if (state.floor3DMode === 'all') addAllFloorLayers(visibleLayers, project.floors);

      const views = model === state.modelName ? state.views : initialViewsState;
      // The open document follows the reload: left as it was, its next save (or
      // the switch to 3D) would put old elements and grids back over the new ones.
      const open = state.document && keepLevel && state.document.levelId === currentLevel;
      const document: DocumentState | null = open
        ? createDocument(currentLevel, [...parseLevelLayers(project, project.floors.get(currentLevel)?.layers ?? []), ...gridsToElements(grids)])
        : null;
      const drawingAttrs = state.drawingTarget
        ? reresolveTypeAttrs(state.drawingTarget.tableName, state.drawingAttrs, state.project?.types, project.types)
        : state.drawingAttrs;
      const loaded: EditorState = {
        ...state, history: model === state.modelName ? state.history : emptyHistory, modelName: model, project, grids, loading: false, currentLevel, visibleLayers, activeDiscipline, views, drawingAttrs,
        document, documentVersion: open ? state.documentVersion + 1 : state.documentVersion,
      };
      // First load of a model picks its view; reloads keep the current one
      if (state.project && model === state.modelName) return afterExternal(state, loaded);
      return applyViewMode(loaded, action.viewMode ?? startViewMode(project, state.viewModePref ?? null));
    }

    case 'SET_LOADING':
      return { ...state, loading: action.loading };

    case 'UPDATE_GRIDS': {
      if (!action.external) return { ...state, grids: action.grids };
      const visibleLayers = action.grids.length > 0 ? new Set([...state.visibleLayers, 'reference/grid']) : state.visibleLayers;
      if (!state.document) return afterExternal(state, { ...state, grids: action.grids, visibleLayers });
      const elements = [...settledDocument(state)!.elements.values()].filter(e => e.tableName !== 'grid');
      return afterExternal(state, {
        ...state,
        grids: action.grids,
        visibleLayers,
        document: createDocument(state.document.levelId, [...elements, ...gridsToElements(action.grids)]),
        documentVersion: state.documentVersion + 1,
      });
    }

    case 'SYNC_DOCUMENT': {
      const doc = state.document;
      if (!doc || state.documentVersion === 0 || !state.project?.levels.some(l => l.id === doc.levelId)) return state;
      // The whole level: a layer emptied since is gone from the project too
      const floors = new Map(state.project.floors).set(doc.levelId, currentFloor(state, doc.levelId)!);
      return {
        ...state,
        project: { ...state.project, floors },
        visibleLayers: withNewLayers(state.visibleLayers, state.project.floors, floors),
        grids: elementsToGrids([...doc.elements.values()]),
      };
    }

    case 'UPDATE_MEP_SYSTEMS':
      return editPart(state, 'mepSystems', action.mepSystems, 'Edit MEP systems');

    case 'UPDATE_TYPES':
    case 'SET_TYPES': {
      if (!state.project) return state;
      const before = state.project.types ?? EMPTY_CATALOG;
      const after = action.types;
      const project = reresolveProject(state.project, after);
      if (!state.document) return { ...state, project };
      const { next, changed } = reresolveElements(state.document.elements, before, after);
      const b = new Map<string, CanonicalElement | null>();
      const a = new Map<string, CanonicalElement | null>();
      for (const [id, c] of changed) { b.set(id, c.before); a.set(id, c.after); }
      const document = { ...state.document, elements: next };
      // The next element to place follows the edited type too.
      const drawingAttrs = state.drawingTarget
        ? reresolveTypeAttrs(state.drawingTarget.tableName, state.drawingAttrs, before, after)
        : state.drawingAttrs;
      if (action.type === 'SET_TYPES') {
        return { ...state, project, document, drawingAttrs, documentVersion: state.documentVersion + 1 };
      }
      return {
        ...state,
        project,
        document,
        drawingAttrs,
        history: pushCommand(state.history, { ...createCommand(action.description ?? 'Edit types', b, a), types: { before, after } }),
        documentVersion: state.documentVersion + 1,
        lastMutation: { version: state.documentVersion + 1, keys: collectMutationKeys(b, a) },
      };
    }

    case 'SET_ELEMENT_TYPE': {
      if (!state.document || !state.project) return state;
      const types = state.project.types;
      const { next, changed } = retypeElements(state.document.elements, action.ids.map(toElementId), action.typeId, types);
      if (changed.size === 0) return state;
      const b = new Map<string, CanonicalElement | null>();
      const a = new Map<string, CanonicalElement | null>();
      for (const [id, c] of changed) { b.set(id, c.before); a.set(id, c.after); }
      // First use of a starter type writes the catalog to the project.
      const project = action.typeId && types && !types.saved
        ? { ...state.project, types: { ...types, saved: true, fromDisk: false } }
        : state.project;
      return {
        ...state,
        project,
        document: { ...state.document, elements: next },
        history: pushCommand(state.history, createCommand('Change type', b, a)),
        documentVersion: state.documentVersion + 1,
        lastMutation: { version: state.documentVersion + 1, keys: collectMutationKeys(b, a) },
      };
    }

    case 'UPDATE_LAYER': {
      if (!state.project) return state;
      const { levelId, layer } = action;
      const floors = new Map(state.project.floors);
      
      let floor = floors.get(levelId);
      if (!floor) {
        const levelName = state.project.levels.find(l => l.id === levelId)?.name || levelId;
        floor = { levelId, levelName, layers: [] };
      }
      
      const newLayers = floor.layers.filter(
        l => !(l.discipline === layer.discipline && l.tableName === layer.tableName)
      );
      newLayers.push(layer);

      floors.set(levelId, { ...floor, layers: newLayers });

      // Auto-show new layers (unless hidden by default)
      const layerKey = `${layer.discipline}/${layer.tableName}`;
      const isNew = !floor.layers.some(
        l => l.discipline === layer.discipline && l.tableName === layer.tableName
      );
      const visibleLayers = isNew && !HIDDEN_BY_DEFAULT.has(layer.tableName)
        ? new Set([...state.visibleLayers, layerKey])
        : state.visibleLayers;

      return {
        ...state,
        visibleLayers,
        project: { ...state.project, floors },
      };
    }

    case 'SET_LEVEL': {
      const floor = state.project?.floors.get(action.levelId);
      const visibleLayers = floor
        ? new Set(floor.layers
            .filter(l => !HIDDEN_BY_DEFAULT.has(l.tableName))
            .map(l => `${l.discipline}/${l.tableName}`))
        : new Set<string>();
      // Shown by the user although off by default (ceilings): on every level
      for (const k of state.visibleLayers) if (HIDDEN_BY_DEFAULT.has(k.split('/')[1])) visibleLayers.add(k);
      // Preserve grid and global layer visibility across levels
      if (state.visibleLayers.has('reference/grid')) visibleLayers.add('reference/grid');
      if (state.project) {
        for (const gl of state.project.globalLayers) visibleLayers.add(`${gl.discipline}/${gl.tableName}`);
        // In 3D all-floors mode, include layers from all floors so other levels render fully
        if (state.viewMode === '3d' && state.floor3DMode === 'all') {
          addAllFloorLayers(visibleLayers, state.project.floors);
        }
      }

      return {
        ...state,
        currentLevel: action.levelId,
        visibleLayers,
        selectedIds: new Set(),
        hoveredId: null,
        activeFilter: null,
      };
    }

    case 'TOGGLE_LAYER': {
      const next = new Set(state.visibleLayers);
      if (next.has(action.key)) next.delete(action.key);
      else next.add(action.key);
      return { ...state, visibleLayers: next };
    }

    case 'SET_VISIBLE_LAYERS':
      return { ...state, visibleLayers: action.keys };

    case 'TOGGLE_GRID':
      return { ...state, showGrid: !state.showGrid };

    case 'TOGGLE_MINIMAP':
      return { ...state, showMinimap: !state.showMinimap };

    case 'TOGGLE_SNAP_CATEGORY': {
      const next = new Set(state.disabledSnapTypes);
      // A category is "on" only when none of its types are disabled. Toggling
      // flips the whole category: enable all (if any was off) else disable all.
      const allEnabled = action.types.every(t => !next.has(t));
      if (allEnabled) {
        for (const t of action.types) next.add(t);
      } else {
        for (const t of action.types) next.delete(t);
      }
      saveDisabledSnapTypes(next);
      return { ...state, disabledSnapTypes: next };
    }

    case 'SET_TOOL': {
      const tool = action.tool;
      // Authoring tools work in the plan: leave 3D for them, and come back when they are done
      if (state.viewMode === '3d' && toolNeeds2D(tool)) state = { ...applyViewMode(state, '2d'), backTo3D: true };
      else if (state.backTo3D && tool === 'select') state = applyViewMode(state, '3d');
      return {
        ...noSection(state),
        activeTool: tool,
        previousTool: state.activeTool,
        // A tool's hover candidate (tag, trim) must not outlive the tool.
        hoveredId: tool === state.activeTool ? state.hoveredId : null,
        // Drawing leaves the last selection behind, its properties with it
        selectedIds: tool.startsWith('draw_') && state.selectedIds.size > 0 ? new Set() : state.selectedIds,
      };
    }

    case 'SET_SPACE_HELD':
      if (action.held && !state.spaceHeld) {
        return {
          ...state,
          spaceHeld: true,
          previousTool: state.activeTool,
          activeTool: 'pan',
        };
      }
      if (!action.held && state.spaceHeld) {
        return {
          ...state,
          spaceHeld: false,
          activeTool: state.previousTool,
        };
      }
      return state;

    case 'SET_FILTER':
      return {
        ...state,
        activeFilter: action.filter === state.activeFilter ? null : action.filter,
      };

    case 'SET_DISCIPLINE':
      // What was under the pointer may not be there in the other view
      return { ...state, activeDiscipline: action.discipline, hoveredId: null };

    case 'TOGGLE_ARCH_CONTEXT':
      return { ...state, showArchContext: !state.showArchContext };

    case 'TOGGLE_VIEW_OPTION': {
      const viewOptions = { ...state.viewOptions, [action.key]: !state.viewOptions[action.key] };
      saveViewOptions(viewOptions);
      return { ...state, viewOptions };
    }

    case 'SELECT': {
      // A model group member selects its whole instance (unless picked exactly,
      // or while its group is being edited).
      // One of another level (picked in 3D) opens that level: what is
      // highlighted is what the panel, the handles and every command act on.
      const lv = action.ids.length > 0 && !action.additive ? toLevelId(action.ids[0]!) : null;
      if (lv && lv !== state.currentLevel && action.ids.every(id => toLevelId(id) === lv)) state = goToLevel(state, lv);
      const ids = action.exact ? action.ids : expandGroupSelection(state, action.ids);
      if (action.additive) {
        const next = new Set(state.selectedIds);
        const removing = ids.length > 0 && next.has(ids[0]);
        for (const id of ids) {
          if (removing) next.delete(id);
          else next.add(id);
        }
        return { ...noSection(state), selectedIds: next, editMode: false };
      }
      return { ...noSection(state), selectedIds: new Set(ids), editMode: false };
    }

    case 'CLEAR_SELECTION':
      return { ...noSection(state), selectedIds: new Set(), activeFilter: null, editMode: false };

    case 'SET_HOVER':
      return state.hoveredId === action.id ? state : { ...state, hoveredId: action.id };

    case 'SET_MARQUEE':
      return { ...state, marquee: action.marquee };

    // --- Document editing actions ---

    case 'INIT_DOCUMENT':
      // The history stays: every step knows its level (stepHistory)
      return {
        ...state, document: action.document, documentVersion: 0, lastMutation: null,
        groupEdit: state.groupEdit && state.groupEdit.levelId === action.document.levelId ? state.groupEdit : null,
      };

    case 'MOVE_ELEMENTS': {
      if (!state.document) return state;
      const { ids, dx, dy, preview } = action;
      if (preview === 'total' && !dx && !dy) return state;
      // Pinned elements stay put.
      const rawIds = ids.map(toElementId).filter(id => !isPinned(state.document!.elements.get(id)));
      if (rawIds.length === 0) return state;
      const next = new Map(state.document.elements);
      // Collect hosted elements that should cascade with moved hosts
      const movedSet = new Set(rawIds);
      const allIds = [...rawIds];
      for (const el of next.values()) {
        if (el.hostId && movedSet.has(el.hostId) && !movedSet.has(el.id)) {
          allIds.push(el.id);
          movedSet.add(el.id);
        }
      }
      let changed = false;
      // Doors dragged together make room for each other: one not moved yet is in nobody's way
      const waiting = new Set(rawIds.filter(id => isInsert(next.get(id))));
      for (const id of allIds) {
        const el = next.get(id);
        if (!el) continue;
        changed = true;
        // Hosted elements (doors/windows/openings) dragged on their own must
        // slide ALONG the host wall, not translate freely off it. Re-project
        // the dragged center onto the host and update the parametric position.
        // Skipped when the host is also moving (cascade) — then a plain
        // translate keeps the element's relative position on the wall.
        if (
          el.hostId && !movedSet.has(el.hostId)
          && (el.geometry === 'line' || el.geometry === 'spatial_line')
          && isLineHostedChild(el.tableName)
        ) {
          const host = next.get(el.hostId) ?? state.document.elements.get(el.hostId) ?? globalHostOf(state, el.hostId);
          if (host && (host.geometry === 'line' || host.geometry === 'spatial_line')) {
            const ln = el as LineElement;
            const width = lengthOr(ln.attrs.width, 0.9);
            const center = {
              x: (ln.start.x + ln.end.x) / 2 + dx,
              y: (ln.start.y + ln.end.y) / 2 + dy,
            };
            const want = computeHostedPosition(host as LineElement, center);
            const { sill, height } = insertSill(ln.tableName, ln.attrs);
            const at = computeHostedPosition(host as LineElement, midpoint(ln));
            // Past a neighbour it goes on where there is room again; with none left it stays
            const pos = isInsert(ln)
              ? besideWalls(host as LineElement, next, occupiedSpans(host as LineElement, next, waiting), CORNER_STUB * metre(),
                all => nearestFree(all, want, width, wallLength(host as LineElement), sill, height, 0.005 * metre()), { lo: at - width / 2, hi: at + width / 2 })
              : want;
            waiting.delete(id);
            if (pos === null) continue;
            const { start, end } = resolveHostedGeometry(host as LineElement, pos, width);
            next.set(id, {
              ...ln, start, end, locationParam: pos,
              attrs: { ...ln.attrs, position: String(pos) },
            });
            continue;
          }
        }
        next.set(id, slideDimension(state.document.elements, id, movedSet, dx, dy) ?? moveElement(el, dx, dy));
      }
      // Topology cascade: the runs on a moved device or fitting (`from` / `to`,
      // with or without :port_name) follow it. A fitting pulls their ends; a
      // device's runs stay straight and square (mep/followDevice.ts). Runs in
      // `movedSet` are translated above already.
      const partialMoved = new Set<string>();
      const movedHost = (ref: string | undefined): string | null => {
        const host = parsePortRef(ref)?.hostId;
        const table = host && movedSet.has(host) ? next.get(host)?.tableName : undefined;
        return table && MEP_HOSTS.has(table) ? table : null;
      };
      /** What followed a moved device. */
      let followed: ReadonlySet<string> = new Set();
      if (allIds.some(id => MEP_HOSTS.has(state.document!.elements.get(id)?.tableName ?? ''))) {
        const met = externalNodeRefs(state.project, state.currentLevel);
        const follow = {
          levelId: state.document.levelId,
          taken: () => takenIds({ ...state, document: { levelId: state.document!.levelId, elements: next } }),
          fixed: (id: string) => movedSet.has(id) || met.has(id) || isPinned(next.get(id)),
        };
        const onDevice: { id: string; end: 'start' | 'end' }[] = [];
        for (const el of state.document.elements.values()) {
          if (!isMepLineTable(el.tableName) || movedSet.has(el.id)) continue;
          const from = movedHost(el.attrs.from), to = movedHost(el.attrs.to);
          if (!from && !to) continue;
          const ln = el as LineElement;
          if (ln.geometry !== 'line' && (ln as CanonicalElement).geometry !== 'spatial_line') continue;
          changed = true;
          if ((from && to) || (from ?? to) === 'mep_node') {
            next.set(el.id, { ...ln, ...(from ? { start: { x: ln.start.x + dx, y: ln.start.y + dy } } : {}), ...(to ? { end: { x: ln.end.x + dx, y: ln.end.y + dy } } : {}) } as CanonicalElement);
            partialMoved.add(el.id);
          } else onDevice.push({ id: el.id, end: from ? 'start' : 'end' });
        }
        if (onDevice.length > 0) followed = followDevices(state.document.elements, next, onDevice, { x: dx, y: dy }, follow);
        for (const id of followed) partialMoved.add(id);
      }
      // Wall joins: corner and tee neighbours stay attached to moved walls.
      // Drag previews must pass the joins snapshotted at drag start.
      const moveJoins = preview ? action.wallJoins ?? [] : action.wallJoins ?? findWallJoins(state.document.elements, movedSet);
      const holder = heldBy(state.document.elements, movedSet, moveJoins);
      if (holder) return refuse(state, 'notice.heldByPinned', { wall: holder.attrs.number || holder.id });
      for (const id of applyMoveJoins(state.document.elements, next, movedSet, moveJoins, dx, dy)) {
        if (!movedSet.has(id)) partialMoved.add(id);
        changed = true;
      }
      // Framing cascade: a beam / brace end that frames into a moved column
      // (lies inside its footprint) follows it; the other end stays put.
      for (const id of followColumnMoves(state.document.elements, next, allIds, movedSet, dx, dy)) {
        partialMoved.add(id);
        changed = true;
      }
      // Nothing joined to it may shrink to a point (a room's wall put exactly on the opposite one).
      // Runs on a device: followDevices took out what may go, and an import has pieces of a few mm; less than what is saved is none.
      const lost = [...allIds, ...partialMoved].find(id => vanished(state.document!.elements.get(id), next.get(id), followed.has(id) ? 0.5e-3 : undefined));
      if (lost !== undefined) return refuse(state, 'notice.wouldVanish', { id: state.document.elements.get(lost)!.attrs.number || lost });
      // (nor when what it is joined to holds it where it is)
      if (!changed || [...allIds, ...partialMoved].every(id => next.get(id) === state.document!.elements.get(id))) return state;
      if (preview) {
        return { ...state, document: { ...state.document, elements: next } };
      }
      const before = new Map<string, CanonicalElement | null>();
      const after = new Map<string, CanonicalElement | null>();
      for (const id of allIds) {
        const pre = state.document.elements.get(id);
        const post = next.get(id);
        before.set(id, pre ?? null);
        after.set(id, post ?? null);
      }
      // Partial-moved pipes also recorded so undo restores their endpoints.
      for (const id of partialMoved) {
        const pre = state.document.elements.get(id);
        const post = next.get(id);
        before.set(id, pre ?? null);
        after.set(id, post ?? null);
      }
      // Beams on the level above frame into the moved columns' heads: they follow too (one undo step).
      const lostAbove: CanonicalElement[] = [];
      const above = state.project ? followColumnMovesAbove(state.project, state.document.levelId, state.document.elements, allIds, dx, dy, lostAbove) : new Map();
      if (lostAbove.length > 0) return refuse(state, 'notice.wouldVanish', { id: lostAbove[0].attrs.number || lostAbove[0].id });
      if (above.size > 0) return pushMultiLevel(state, 'Move elements', new Map([[state.document.levelId, after], ...above]));
      return {
        ...state,
        document: { ...state.document, elements: next },
        history: pushCommand(state.history, createCommand('Move elements', before, after)),
        documentVersion: state.documentVersion + 1,
        lastMutation: { version: state.documentVersion + 1, keys: collectMutationKeys(before, after) }
      };
    }

    case 'CREATE_ELEMENT': {
      if (!state.document) return state;
      // New columns, beams, foundations, equipment, doors … take the next mark (model/autoNumber.ts).
      const element = joinEditedGroup(state, autoNumberCreated(state, [action.element])[0]);
      const before = new Map<string, CanonicalElement | null>([[element.id, null]]);
      const after = new Map<string, CanonicalElement | null>([[element.id, element]]);
      let next = new Map(state.document.elements);
      next.set(element.id, element);
      // Auto-show layer if not yet visible
      const layerKey = `${action.element.discipline}/${action.element.tableName}`;
      const visibleLayers = state.visibleLayers.has(layerKey)
        ? new Set(state.visibleLayers)
        : new Set([...state.visibleLayers, layerKey]);
      // Endpoint bonding: if this is a MEP curve, weld coincident endpoints
      // by auto-creating / reusing a passive mep_node and rewriting from/to.
      next = applyEndpointBonding(next, [action.element.id], before, after, state);
      // GC any passive mep_nodes that ended up with < 2 references.
      next = cleanupOrphanMepNodes(next, before, after, externalNodeRefs(state.project, state.currentLevel));
      // Make sure any bonded-in mep_node layer becomes visible too.
      for (const el of after.values()) {
        if (!el) continue;
        visibleLayers.add(`${el.discipline}/${el.tableName}`);
      }
      return {
        ...state,
        document: { ...state.document, elements: next },
        history: pushCommand(state.history, createCommand('Create element', before, after)),
        documentVersion: state.documentVersion + 1,
        lastMutation: { version: state.documentVersion + 1, keys: collectMutationKeys(before, after) },
        selectedIds: state.drawingTarget || state.activeTool.startsWith('draw_') ? state.selectedIds : new Set([action.element.id]),
        visibleLayers,
        // Sequential defaults (Room N, number) advance with every placement.
        drawingAttrs: state.drawingTarget?.tableName === action.element.tableName
          ? { ...state.drawingAttrs, ...autoFillFor(action.element.tableName, next) }
          : state.drawingAttrs,
      };
    }

    case 'APPLY_PATCH': {
      if (!state.document || action.patches.size === 0) return state;
      let next = new Map(state.document.elements);
      const before = new Map<string, CanonicalElement | null>();
      const after = new Map<string, CanonicalElement | null>();
      const visibleLayers = new Set(state.visibleLayers);
      const candidatePipeIds: string[] = [];
      // Callers can override `before` per element when the live document
      // already reflects an in-flight preview (e.g. resize handle mid-drag)
      // and the history should record the *pre-preview* state instead.
      const explicitBefore = action.before;
      for (const [id, value] of action.patches) {
        const beforeVal = explicitBefore?.has(id)
          ? explicitBefore.get(id)!
          : state.document.elements.get(id) ?? null;
        before.set(id, beforeVal);
        after.set(id, value);
        if (value === null) {
          next.delete(id);
        } else {
          next.set(id, value);
          const layerKey = `${value.discipline}/${value.tableName}`;
          visibleLayers.add(layerKey);
          if (isMepLineTable(value.tableName)) candidatePipeIds.push(id);
        }
      }
      next = applyEndpointBonding(next, candidatePipeIds, before, after, state);
      next = cleanupOrphanMepNodes(next, before, after, externalNodeRefs(state.project, state.currentLevel));
      cleanupGroups(next, state.document.elements, before, after);
      for (const el of after.values()) {
        if (!el) continue;
        visibleLayers.add(`${el.discipline}/${el.tableName}`);
      }
      return {
        ...state,
        document: { ...state.document, elements: next },
        history: pushCommand(state.history, createCommand(action.description, before, after)),
        documentVersion: state.documentVersion + 1,
        lastMutation: { version: state.documentVersion + 1, keys: collectMutationKeys(before, after) },
        visibleLayers,
      };
    }

    case 'CREATE_ELEMENTS': {
      if (!state.document || action.elements.length === 0) return state;
      let next = new Map(state.document.elements);
      const before = new Map<string, CanonicalElement | null>();
      const after = new Map<string, CanonicalElement | null>();
      const visibleLayers = new Set(state.visibleLayers);
      const candidatePipeIds: string[] = [];
      for (const raw of autoNumberCreated(state, action.elements)) {
        const el = joinEditedGroup(state, raw);
        before.set(el.id, null);
        after.set(el.id, el);
        next.set(el.id, el);
        visibleLayers.add(`${el.discipline}/${el.tableName}`);
        if (isMepLineTable(el.tableName)) candidatePipeIds.push(el.id);
      }
      next = applyEndpointBonding(next, candidatePipeIds, before, after, state);
      next = cleanupOrphanMepNodes(next, before, after, externalNodeRefs(state.project, state.currentLevel));
      for (const el of after.values()) {
        if (!el) continue;
        visibleLayers.add(`${el.discipline}/${el.tableName}`);
      }
      const description = action.description ?? `Create ${action.elements.length} elements`;
      const primary = action.selectPrimary !== false ? action.elements[0] : null;
      const nextSelection = primary && !state.drawingTarget
        ? new Set([primary.id])
        : state.selectedIds;
      return {
        ...state,
        document: { ...state.document, elements: next },
        history: pushCommand(state.history, createCommand(description, before, after)),
        documentVersion: state.documentVersion + 1,
        lastMutation: { version: state.documentVersion + 1, keys: collectMutationKeys(before, after) },
        selectedIds: nextSelection,
        visibleLayers,
      };
    }

    case 'DELETE_ELEMENTS': {
      if (!state.document) return state;
      const locked = lockedOf(state.document.elements, action.ids.map(toElementId));
      if (locked.size > 0) {
        const rest = action.ids.filter(id => !locked.has(toElementId(id)));
        const done = rest.length > 0 ? coreReducer(state, { type: 'DELETE_ELEMENTS', ids: rest }) : state;
        return refuse(done, 'notice.lockedKept', { count: locked.size });
      }
      const rawIds = action.ids.map(toElementId);
      const before = new Map<string, CanonicalElement | null>();
      const after = new Map<string, CanonicalElement | null>();
      const next = new Map(state.document.elements);
      const deletedRawSet = new Set(rawIds);
      // Delete requested elements
      for (const id of rawIds) {
        const el = next.get(id);
        if (el) {
          before.set(id, el);
          after.set(id, null);
          next.delete(id);
        }
      }
      // Cascade delete hosted elements whose host was deleted
      for (const [id, el] of next) {
        if (el.hostId && deletedRawSet.has(el.hostId)) {
          before.set(id, el);
          after.set(id, null);
          next.delete(id);
          deletedRawSet.add(id);
        }
      }
      if (before.size === 0) return state;
      for (const id of applyStairConsistency(next, stairsTouchedBy(before.values()), state.project?.levels ?? [], state.document.levelId)) {
        if (!before.has(id)) before.set(id, state.document.elements.get(id) ?? null);
        after.set(id, next.get(id) ?? null);
      }
      // GC passive mep_nodes that lost their last MEP-curve reference when
      // pipes / ducts were deleted above.
      const gced = cleanupOrphanMepNodes(next, before, after, externalNodeRefs(state.project, state.currentLevel));
      cleanupGroups(gced, state.document.elements, before, after);
      // Remove deleted IDs from selection (match both prefixed and raw)
      const nextSelected = new Set(state.selectedIds);
      for (const sid of state.selectedIds) {
        if (deletedRawSet.has(toElementId(sid))) nextSelected.delete(sid);
      }

      return {
        ...state,
        document: { ...state.document, elements: gced },
        history: pushCommand(state.history, createCommand('Delete elements', before, after)),
        documentVersion: state.documentVersion + 1,
        lastMutation: { version: state.documentVersion + 1, keys: collectMutationKeys(before) },
        selectedIds: nextSelected,
        editMode: false,
      };
    }

    case 'DUPLICATE_ELEMENTS': {
      if (!state.document) return state;
      const { ids, offset } = action;
      if (Math.hypot(offset.dx, offset.dy) < 1e-3 * metre()) return action.preview ? state : refuse(state, 'notice.alreadyThere');
      const elements = state.document.elements;
      // Hosted children (doors / windows / openings on a wall, stair runs,
      // equipment ports), tags, dimensions between copies and group members
      // travel with a duplicated host, re-hosted on the copy.
      const selected = new Set(ids.map(toElementId).filter(id => elements.has(id)));
      if (selected.size === 0) return state;
      const set = expandCopySet(elements, selected);
      const taken = takenIds(state, state.document.levelId);
      const numbers = getModifyOptions().renumberCopies ? projectNumbers(state) : undefined;
      const { clones, idMap } = cloneElements(withGlobalHosts(state.project, state.document.levelId, elements), set, { taken, keepOutsideRefs: true, numbers });
      const moved = transformElements(clones, clones.keys(), translation(offset.dx, offset.dy));
      const next = new Map(elements);
      const before = new Map<string, CanonicalElement | null>();
      const after = new Map<string, CanonicalElement | null>();
      const newSelectionIds: string[] = [];
      /** Copies of doors and windows their wall has no room for. */
      const full = new Set<string>();
      for (const [rawId, newId] of idMap) {
        const el = elements.get(rawId)!;
        let cloned = (el.hostId && !set.has(el.hostId) ? undefined : moved.get(newId)) ?? clones.get(newId)!;
        if (el.hostId && !set.has(el.hostId)) {
          // Copied without its host: on the wall it lands on, else slid along its own.
          const seat = isInsert(cloned) ? seatTransformed(cloned, translation(offset.dx, offset.dy), withGlobalHosts(state.project, state.document.levelId, next)) : null;
          const slid = seat && 'el' in seat ? seat.el : slideOnHost(clones.get(newId)!, el, elements.get(el.hostId) ?? globalHostOf(state, el.hostId), offset, next);
          if (!slid) { full.add(newId); continue; }
          cloned = slid;
        }
        next.set(newId, cloned);
        before.set(newId, null);
        after.set(newId, cloned);
        // Selection IDs keep the level prefix (children are not selected)
        if (selected.has(rawId) || (el.attrs.group_id && selected.has(el.attrs.group_id))) {
          newSelectionIds.push(state.currentLevel ? toSelectionId(state.currentLevel, newId) : newId);
        }
      }
      // (their tags with them)
      if (full.size > 0) for (const [id, el] of after) if (el?.attrs.host_id && full.has(el.attrs.host_id)) { next.delete(id); before.delete(id); after.delete(id); }
      if (newSelectionIds.length === 0) return full.size > 0 && !action.preview ? refuse(state, 'notice.wallFull') : state;
      if (action.preview) return { ...state, document: { ...state.document, elements: next }, selectedIds: new Set(newSelectionIds) };
      return {
        ...state,
        document: { ...state.document, elements: next },
        history: pushCommand(state.history, createCommand('Duplicate elements', before, after)),
        documentVersion: state.documentVersion + 1,
        lastMutation: { version: state.documentVersion + 1, keys: collectMutationKeys(after) },
        selectedIds: new Set(newSelectionIds),
      };
    }

    case 'UPDATE_ATTRS': {
      if (!state.document) return state;
      const rawId = toElementId(action.id);
      const el = state.document.elements.get(rawId);
      if (!el) return state;
      // Emptied, a parameter of the type is the type's again, as it is when the file is read
      const emptied = Object.keys(action.attrs).filter(k => action.attrs[k] === '');
      if (emptied.length > 0) {
        const own = resolveTypeAttrs(el.tableName, { ...el.attrs, ...action.attrs }, state.project?.types);
        const back = emptied.filter(k => own[k]);
        if (back.length > 0) return editorReducer(state, { ...action, attrs: { ...action.attrs, ...Object.fromEntries(back.map(k => [k, own[k]])) } });
      }
      // A flat roof's build-up is not for the pitched one it becomes, nor the other way round.
      // With a thickness (or material) set by hand the roof keeps both that and its type.
      if (action.attrs.roof_type && action.attrs.roof_type !== el.attrs.roof_type && !('type_id' in action.attrs)) {
        const types = state.project?.types, next = { ...el.attrs, ...action.attrs }, other = typeForShape(el.tableName, next, types);
        const byHand = typeParamKeys(el.tableName).some(k => typeParamState(el.tableName, next, k, types) === 'override');
        if (other && !byHand) {
          const done = editorReducer(state, { ...action, attrs: retypeAttrs(el.tableName, action.attrs, other, types) });
          return refuse(done, 'notice.roofType', { type: findType(types, other) });
        }
      }
      // Module rules may add dependent attrs (e.g. furniture sizes follow a new family).
      const ruled = getElementModule(el.tableName)?.attrChangeRules?.(el.attrs, action.attrs);
      if (ruled && Object.keys(ruled).some(k => !(k in action.attrs))) {
        return editorReducer(state, { ...action, attrs: { ...ruled, ...action.attrs } });
      }
      // A wall or column is as high as its top is over its base; one with no height is refused
      const level = state.project?.levels.find(l => l.id === state.document!.levelId);
      if (level && VERTICAL.has(el.tableName)) {
        const levels = state.project!.levels;
        if ('height' in action.attrs) return editorReducer(state, { ...action, attrs: withHeight(el, action.attrs, level, levels) });
        // Tied to another level it ends there; back on its own level it keeps its height
        const top = action.attrs.top_level_id, was = el.attrs.top_level_id || '';
        if (top && top !== was && Object.keys(action.attrs).length === 1) {
          const h = spanHeight(el, level, levels);
          if (top === level.id && h !== undefined) return editorReducer(state, { ...action, attrs: withHeight(el, { top_level_id: top, height: String(h) }, level, levels) });
          if (was === level.id && parseFloat(el.attrs.top_offset ?? '')) return editorReducer(state, { ...action, attrs: { top_level_id: top, top_offset: '0' } });
        }
        if (SPAN_KEYS.some(k => k in action.attrs)) {
          const h = spanHeight({ ...el, attrs: { ...el.attrs, ...action.attrs } } as CanonicalElement, level, levels);
          if (h !== undefined && h <= 1e-6) return refuse(state, 'notice.topBelowBase');
        }
      }
      // What a run's end is on goes up or down with it
      if (!action.alone && isMepLineTable(el.tableName) && ('start_z' in action.attrs || 'end_z' in action.attrs)) {
        return editorReducer(state, { type: 'UPDATE_ATTRS_MANY', ids: [rawId], attrs: action.attrs });
      }
      const before = new Map<string, CanonicalElement | null>([[rawId, el]]);
      const updated = { ...el, attrs: { ...el.attrs, ...action.attrs } };

      // Sync plan-size attrs (size_x/size_y; foundation width/length) → PointElement width/height
      if (updated.geometry === 'point') {
        const pt = updated as PointElement;
        const [sx, sy] = pointSizeAttrsForTable(updated.tableName);
        if (sx in action.attrs) pt.width = parseFloat(action.attrs[sx]) || pt.width;
        if (sy in action.attrs) pt.height = parseFloat(action.attrs[sy]) || pt.height;
      }

      // Sync the plan-width attr (thickness; strip footing width) → strokeWidth.
      // Without this, wall/beam/duct geometry stays at the old thickness even
      // though the CSV row shows the new value.
      const widthAttr = lineWidthAttrForTable(updated.tableName);
      if ((updated.geometry === 'line' || updated.geometry === 'spatial_line') && widthAttr in action.attrs) {
        const t = parseFloat(action.attrs[widthAttr]);
        if (Number.isFinite(t) && t > 0) (updated as LineElement).strokeWidth = t;
      }
      // Same for a section's plan width (duct / pipe / beam size_x, diameter).
      if ((updated.geometry === 'line' || updated.geometry === 'spatial_line') && 'size_x' in action.attrs && !updated.hostId) {
        const w = resolveLineStrokeWidth(updated.tableName, updated.attrs);
        if (w != null) (updated as LineElement).strokeWidth = w;
      }

      // Sync start_z/end_z attrs → SpatialLineElement startZ/endZ fields.
      // The 3D renderer + serializer read the fields (not attrs), so without
      // this an edited slope (start_z ≠ end_z) would still render/save flat.
      if (updated.geometry === 'spatial_line') {
        const sp = updated as SpatialLineElement;
        const at = (key: 'start_z' | 'end_z', was: number) => { const z = parseFloat(action.attrs[key] ?? ''); return Number.isFinite(z) ? z : was; };
        Object.assign(sp, withEndHeights(sp, at('start_z', sp.startZ), at('end_z', sp.endZ)));
      }

      // Re-resolve hosted geometry when position, width, or host_id changes
      let atWallEnd = false;
      if (updated.hostId && updated.geometry === 'line' && ('position' in action.attrs || 'width' in action.attrs || 'host_id' in action.attrs)) {
        const hostWall = state.document.elements.get(action.attrs.host_id ?? updated.hostId ?? '') ?? globalHostOf(state, action.attrs.host_id ?? updated.hostId ?? '');
        if (hostWall && (hostWall.geometry === 'line' || hostWall.geometry === 'spatial_line')) {
          const width = lengthOr(updated.attrs.width, 0.9);
          const typed = parseFloat(updated.attrs.position ?? '0.5');
          // It stays on its wall: past an end it stops there, and the row says where it is
          const len = wallLength(hostWall as LineElement), half = Math.min(width, len) / 2;
          const pos = Number.isFinite(typed) ? Math.max(half, Math.min(len - half, typed)) : typed;
          if (Math.abs(pos - typed) > 1e-4 * metre()) {
            updated.attrs = { ...updated.attrs, position: String(Number(pos.toFixed(6))) };
            atWallEnd = 'position' in action.attrs;
          }
          const { start, end } = resolveHostedGeometry(hostWall as LineElement, pos, width);
          (updated as LineElement).start = start;
          (updated as LineElement).end = end;
          (updated as LineElement).locationParam = pos;
        }
      }

      const after = new Map<string, CanonicalElement | null>([[rawId, updated]]);
      const next = new Map(state.document.elements);
      next.set(rawId, updated);

      // Branch propagation: when the edit changes system_type on an MEP curve,
      // walk the connected branch (same table, same OLD system_type) via the
      // from/to port-ref topology and re-tag every curve in one atomic command.
      if (
        'system_type' in action.attrs
        && action.attrs.system_type !== (el.attrs.system_type ?? '')
        && isMepLineTable(updated.tableName)
      ) {
        const oldSys = el.attrs.system_type ?? '';
        const newSys = action.attrs.system_type ?? '';
        const branchIds = collectMepBranch(state.document.elements, updated, oldSys);
        for (const branchId of branchIds) {
          if (branchId === rawId) continue;
          const bel = state.document.elements.get(branchId);
          if (!bel) continue;
          before.set(branchId, bel);
          const bnext = { ...bel, attrs: { ...bel.attrs, system_type: newSys } };
          after.set(branchId, bnext);
          next.set(branchId, bnext);
        }
      }

      // Stairs: runs share one riser, landings follow the runs (spec stair.yaml).
      if (Object.keys(action.attrs).some(k => STAIR_Z_KEYS.has(k))) {
        for (const id of applyStairConsistency(next, stairsTouchedBy([updated]), state.project?.levels ?? [], state.document.levelId)) {
          if (!before.has(id)) before.set(id, state.document.elements.get(id) ?? null);
          after.set(id, next.get(id) ?? null);
        }
      }

      // Auto-migrate to globalLayers when top_level_id skips levels
      if ('top_level_id' in action.attrs && isVerticalSpanTable(updated.tableName) && state.project) {
        const moved = skipsLevels(updated, state.currentLevel, state.project.levels)
          // (its base level was the one it stood on; global/ has to name it)
          ? withRenamed({ ...updated, attrs: { ...updated.attrs, base_level_id: state.currentLevel } } as CanonicalElement, globalIdFor(updated, state)) : null;
        if (moved) {
          next.delete(rawId);
          after.set(rawId, null);
          // Its doors, tags and dimensions stay on the level and follow a new id
          for (const [id, el] of next) {
            const follows = withRenamed(el, new Map([[rawId, moved.id]]));
            if (follows === el || moved.id === rawId) continue;
            if (!before.has(id)) before.set(id, state.document.elements.get(id) ?? null);
            next.set(id, follows);
            after.set(id, follows);
          }
          return {
            ...state,
            document: { ...state.document, elements: next },
            project: inGlobal(state.project, moved, true),
            history: pushCommand(state.history, { ...createCommand('Migrate to global', before, after), toGlobal: [moved] }),
            documentVersion: state.documentVersion + 1,
            lastMutation: { version: state.documentVersion + 1, keys: [...collectMutationKeys(before, after), `__global__/${updated.tableName}`] },
            // Still selected, so that its base and top can be set again
            selectedIds: new Set([...state.selectedIds].map(id => (idOnLevel(id, state.document!.levelId) === rawId ? `global:${moved.id}` : id))),
          };
        }
      }

      const edited = {
        ...state,
        document: { ...state.document, elements: next },
        history: pushCommand(state.history, createCommand('Update properties', before, after)),
        documentVersion: state.documentVersion + 1,
        lastMutation: { version: state.documentVersion + 1, keys: collectMutationKeys(before, after) }
      };
      return atWallEnd ? refuse(edited, 'notice.atWallEnd') : edited;
    }

    case 'UPDATE_ATTRS_MANY': {
      // Apply UPDATE_ATTRS per element (keeps all its syncing rules), then
      // fold the commands it pushed into one undo step.
      const original = new Set(state.history.undoStack);
      const keys = new Set<string>();
      const elements = state.document?.elements;
      const runs = elements && ('start_z' in action.attrs || 'end_z' in action.attrs)
        ? action.ids.flatMap(id => elements.get(toElementId(id)) ?? []).filter(el => isMepLineTable(el.tableName)) : [];
      const followed = runs.length > 0 ? followEnds(elements!, runs.map(el => endEditOf(el, action.attrs)), state.project, state.document!.levelId) : null;
      const ids = followed ? action.ids.filter(id => !followed.held.has(toElementId(id))) : action.ids;
      let s = state;
      for (const id of ids) {
        s = editorReducer(s, { type: 'UPDATE_ATTRS', id, attrs: action.attrs, ...(followed ? { alone: true } : {}) });
        if (s.lastMutation && s.lastMutation !== state.lastMutation) for (const k of s.lastMutation.keys) keys.add(k);
      }
      const added = s.history.undoStack.filter(c => !original.has(c));
      if (added.length === 0) return followed ? sayFollowed(s, followed, runs.length) : s;
      const before = new Map<string, CanonicalElement | null>();
      const after = new Map<string, CanonicalElement | null>();
      for (const c of added) {
        for (const [id, el] of c.before) if (!before.has(id)) before.set(id, el);
        for (const [id, el] of c.after) after.set(id, el);
      }
      const along = followed && withFollowed(followed, id => s.document!.elements.get(id));
      if (along && along.size > 0) {
        for (const [id, el] of along) {
          if (!before.has(id)) before.set(id, elements!.get(id) ?? null);
          after.set(id, el);
        }
        s = { ...s, document: { ...s.document!, elements: new Map([...s.document!.elements, ...along]) } };
        for (const k of collectMutationKeys(along)) keys.add(k);
      }
      const toGlobal = added.flatMap(c => c.toGlobal ?? []);
      const kept = s.history.undoStack.filter(c => original.has(c));
      const done = {
        ...s,
        history: { undoStack: [...kept, { ...createCommand('Update properties', before, after), ...(toGlobal.length ? { toGlobal } : {}) }], redoStack: [] },
        lastMutation: { version: s.documentVersion, keys: [...keys] },
      };
      return followed ? sayFollowed(done, followed, runs.length) : done;
    }

    case 'RESIZE_ELEMENT': {
      if (!state.document) return state;
      const rawId = toElementId(action.id);
      const el = state.document.elements.get(rawId);
      if (!el || isPinned(el)) return state;
      let resized = applyResize(el, action.changes);

      // Keep a hosted element (door/window/opening) on its host wall when its
      // own endpoints are dragged: project both ends onto the host, then derive
      // parametric position + width and re-resolve geometry. Without this, the
      // default line-endpoint handles would pull it off the wall.
      if (
        el.hostId
        && (resized.geometry === 'line' || resized.geometry === 'spatial_line')
        && ('start' in action.changes || 'end' in action.changes)
        && isLineHostedChild(el.tableName)
      ) {
        const host = state.document.elements.get(el.hostId) ?? globalHostOf(state, el.hostId);
        if (host && (host.geometry === 'line' || host.geometry === 'spatial_line')) {
          const ln = resized as LineElement;
          const tA = computeHostedPosition(host as LineElement, ln.start);
          const tB = computeHostedPosition(host as LineElement, ln.end);
          // A non-finite drag (NaN snap target) must not write width / position "NaN"
          if (!Number.isFinite(tA) || !Number.isFinite(tB)) return state;
          const width = Math.max(0.05 * metre(), Math.abs(tB - tA));
          const position = (tA + tB) / 2;
          const { start, end } = resolveHostedGeometry(host as LineElement, position, width);
          resized = {
            ...ln, start, end, locationParam: position,
            attrs: { ...ln.attrs, position: String(position), width: String(width) },
          };
        }
      }

      const next = new Map(state.document.elements);
      next.set(rawId, resized);

      // Re-resolve hosted elements when their host wall is resized: each keeps
      // its distance from the end that stayed put.
      if ((resized.geometry === 'line' || resized.geometry === 'spatial_line') && el.tableName !== 'stair') {
        rehostChildren(next, el as LineElement, resized as LineElement, action.hostedBefore);
      }
      // Wall joins: corner neighbours follow a dragged end, tees stay on the body.
      const joins = action.preview ? action.wallJoins ?? [] : action.wallJoins ?? findWallJoins(state.document.elements, [rawId]);
      const holder = comesOff(state.document.elements, resized, joins);
      if (holder) return refuse(state, 'notice.heldByPinned', { wall: holder.attrs.number || holder.id });
      const joinTouched = applyReshapeJoins(
        state.document.elements, next, el, joins.filter(j => !isPinned(next.get(j.otherId))), action.hostedBefore,
      );
      const lost = joinTouched.find(id => vanished(state.document!.elements.get(id), next.get(id)));
      if (lost !== undefined) return refuse(state, 'notice.wouldVanish', { id: state.document.elements.get(lost)!.attrs.number || lost });

      // Topology cascade (reverse of MOVE_ELEMENTS' host case):
      // When a pipe/duct/conduit/cable_tray's endpoint moves, drag the
      // connected mep_node along with it AND every other pipe sharing that
      // node. Equipment/terminal hosts are intentionally NOT dragged this way
      // (they're authored, not derived); only passive mep_node hosts cascade.
      const partialMoved = new Set<string>(joinTouched);
      const MEP_TABLES = new Set(['duct', 'pipe', 'conduit', 'cable_tray']);
      if (MEP_TABLES.has(el.tableName)
          && (el.geometry === 'line' || el.geometry === 'spatial_line')
          && (resized.geometry === 'line' || resized.geometry === 'spatial_line')) {
        const original = el as LineElement;
        const after = resized as LineElement;
        const startChanged = original.start.x !== after.start.x || original.start.y !== after.start.y;
        const endChanged = original.end.x !== after.end.x || original.end.y !== after.end.y;

        const parsePortRef = (ref: string | undefined): string | null => {
          if (!ref) return null;
          const colon = ref.indexOf(':');
          return colon < 0 ? ref : ref.substring(0, colon);
        };

        for (const [portRefAttr, dragged, changed] of [
          ['from', { dx: after.start.x - original.start.x, dy: after.start.y - original.start.y }, startChanged],
          ['to',   { dx: after.end.x   - original.end.x,   dy: after.end.y   - original.end.y   }, endChanged],
        ] as const) {
          if (!changed) continue;
          const nodeIdRaw = parsePortRef(original.attrs[portRefAttr]);
          // (pulled off it, the joint and what else is on it stay)
          if (!nodeIdRaw || nodeIdRaw !== parsePortRef(after.attrs[portRefAttr])) continue;
          // Match prefixed and unprefixed; nodes may live with or without level prefix.
          const colonIdx = rawId.indexOf(':');
          const prefix = colonIdx >= 0 ? rawId.substring(0, colonIdx + 1) : '';
          const prefixedNodeId = prefix && !nodeIdRaw.includes(':') ? prefix + nodeIdRaw : nodeIdRaw;
          const node = next.get(prefixedNodeId) ?? next.get(nodeIdRaw);
          if (!node || node.tableName !== 'mep_node' || node.geometry !== 'point') continue;
          const movedNode = moveElement(node, dragged.dx, dragged.dy);
          next.set(node.id, movedNode);
          partialMoved.add(node.id);
          // Drag every other pipe sharing this node by the same delta on its
          // matching endpoint.
          const nodeRaw = node.id;
          const nodeUnpref = nodeRaw.includes(':') ? nodeRaw.substring(nodeRaw.indexOf(':') + 1) : nodeRaw;
          const otherTargets = (ref: string | undefined): boolean =>
            portRefTargetsHost(ref, nodeRaw) || portRefTargetsHost(ref, nodeUnpref);
          for (const other of state.document.elements.values()) {
            if (other.id === rawId) continue;
            if (!MEP_TABLES.has(other.tableName)) continue;
            if (other.geometry !== 'line' && other.geometry !== 'spatial_line') continue;
            const sMatch = otherTargets(other.attrs.from);
            const eMatch = otherTargets(other.attrs.to);
            if (!sMatch && !eMatch) continue;
            const cur = next.get(other.id) ?? other;
            if (cur.geometry !== 'line' && cur.geometry !== 'spatial_line') continue;
            const ln = cur as LineElement;
            const newStart = sMatch ? { x: ln.start.x + dragged.dx, y: ln.start.y + dragged.dy } : ln.start;
            const newEnd   = eMatch ? { x: ln.end.x   + dragged.dx, y: ln.end.y   + dragged.dy } : ln.end;
            next.set(other.id, { ...ln, start: newStart, end: newEnd });
            partialMoved.add(other.id);
          }
        }
      }

      // Up or down the same, whatever is on the node with it
      const heights = action.changes as Partial<SpatialLineElement>;
      let followed: FollowedEnds | null = null;
      if (isMepLineTable(el.tableName) && (heights.startZ !== undefined || heights.endZ !== undefined)) {
        const refs = heights.attrs ?? {};
        const kept = (ref: 'from' | 'to') => refs[ref] === undefined || refs[ref] === (el.attrs[ref] ?? '');
        followed = followEnds(state.document.elements, [{ id: rawId, start: kept('from') ? heights.startZ : undefined, end: kept('to') ? heights.endZ : undefined }], state.project, state.document.levelId);
        if (followed.held.size > 0) return sayFollowed(state, followed, 1);
        for (const [id, along] of withFollowed(followed, id => next.get(id))) { next.set(id, along); partialMoved.add(id); }
      }

      if (action.preview) {
        return { ...state, document: { ...state.document, elements: next } };
      }
      const before = new Map<string, CanonicalElement | null>();
      const after = new Map<string, CanonicalElement | null>();
      before.set(rawId, el);
      after.set(rawId, resized);
      // Include re-resolved hosted elements in undo history
      for (const [id, hosted] of next) {
        if (id !== rawId && hosted.hostId === rawId) {
          before.set(id, state.document.elements.get(id) ?? null);
          after.set(id, hosted);
        }
      }
      // Topology-cascaded elements (mep_node + other connected pipes) in undo too.
      for (const id of partialMoved) {
        before.set(id, state.document.elements.get(id) ?? null);
        after.set(id, next.get(id) ?? null);
      }
      const done = {
        ...state,
        document: { ...state.document, elements: next },
        history: pushCommand(state.history, createCommand('Resize element', before, after)),
        documentVersion: state.documentVersion + 1,
        lastMutation: { version: state.documentVersion + 1, keys: collectMutationKeys(before, after) }
      };
      return followed ? sayFollowed(done, followed, 1) : done;
    }

    case 'COMMIT_PREVIEW': {
      if (!state.document) return state;
      // Back where it began, but for the noise of adding up small moves
      if (state.preview && [...state.preview].every(([id, el]) => sameElement(el, state.document!.elements.get(id) ?? null))) return coreReducer(state, { type: 'CANCEL_PREVIEW' });
      // Endpoint bonding: when the preview that's being committed includes
      // MEP curves, run a bonding pass against the LIVE document state
      // (which already reflects the preview's mutations) so coincident
      // endpoints get welded with a passive mep_node — and merge the
      // resulting patches into THIS history entry for clean undo.
      // All the drag changed, what followed it included, whatever the caller knows of it
      const before = new Map(state.preview ?? action.before);
      const after = new Map((!state.preview && action.after) || [...before.keys()].map(id => [id, state.document!.elements.get(id) ?? null]));
      if (before.size === 0) return state;
      // Dragged back, or held in place by what it joins: nothing to undo
      if ([...before].every(([id, el]) => JSON.stringify(el) === JSON.stringify(after.get(id)))) return { ...state, preview: null };
      const candidatePipeIds: string[] = [];
      for (const [id, el] of after) {
        if (el && isMepLineTable(el.tableName)) candidatePipeIds.push(id);
      }
      // Runs at another height: the dragged one, and those that went along with its end
      const raised = [...after].filter(([id, el]) => {
        const was = before.get(id);
        return el?.geometry === 'spatial_line' && was?.geometry === 'spatial_line' && isMepLineTable(el.tableName) && (Math.abs(el.startZ - was.startZ) > 1e-6 || Math.abs(el.endZ - was.endZ) > 1e-6);
      }).length;
      let nextElements = state.document.elements;
      if (candidatePipeIds.length > 0) {
        const bonded = applyEndpointBonding(new Map(state.document.elements), candidatePipeIds, before, after, state);
        if (bonded !== state.document.elements) nextElements = bonded;
      }
      // Always run the passive-node GC: pipe endpoint drags can leave a node
      // with < 2 references even without a bonding pass.
      const gced = cleanupOrphanMepNodes(new Map(nextElements), before, after, externalNodeRefs(state.project, state.currentLevel));
      if (gced !== nextElements) nextElements = gced;
      const documentChanged = nextElements !== state.document.elements;
      return sayFollowed({
        ...state,
        document: documentChanged ? { ...state.document, elements: nextElements } : state.document,
        history: pushCommand(state.history, createCommand(action.description, before, after)),
        documentVersion: state.documentVersion + 1,
        lastMutation: { version: state.documentVersion + 1, keys: collectMutationKeys(before, after) }
      }, { held: new Map(), runs: Math.max(0, raised - 1) }, 1);
    }

    case 'CANCEL_PREVIEW': {
      if (!state.document || !state.preview) return state;
      return {
        ...state,
        preview: null,
        document: settledDocument(state),
      };
    }

    case 'RECORD_UNDERLAY_EDIT': {
      const { edit, mergeKey } = action;
      const top = state.history.undoStack.at(-1);
      const merged = mergeKey && top?.underlay && top.mergeKey === mergeKey ? top.underlay : null;
      const history = merged ? { ...state.history, undoStack: state.history.undoStack.slice(0, -1) } : state.history;
      const underlay = merged ? {
        ...edit, before: merged.before,
        also: edit.also?.map(a => ({ ...a, before: merged.also?.find(m => m.after?.id === a.after?.id)?.before ?? a.before })),
      } : edit;
      return { ...state, history: pushCommand(history, { ...createCommand('Edit underlay', new Map(), new Map()), underlay, mergeKey }) };
    }

    case 'UNDO':
    case 'REDO':
      return stepHistory(state, action.type === 'UNDO');

    case 'HOST_BUSY':
      return { ...state, hostBusy: true };

    case 'HOST_STEP': {
      const { undoStack, redoStack } = state.history;
      const own = (c: EditCommand) => c.host === action.id;
      const known = undoStack.some(own) || redoStack.some(own);
      const next = state.hostBusy ? { ...state, hostBusy: false } : state;
      if (state.readonly || !(known || action.add) || (action.undone === false && undoStack.some(own)) || (action.undone && redoStack.some(own))) return next;
      const step: EditCommand = { ...createCommand('AI run', new Map(), new Map()), host: action.id, external: true };
      const without = { undoStack: undoStack.filter(c => !own(c)), redoStack: redoStack.filter(c => !own(c)) };
      return {
        ...next,
        history: action.undone === null ? without
          : action.undone ? { ...without, redoStack: [...without.redoStack, step] }
          : { ...without, undoStack: [...without.undoStack, step] },
      };
    }

    case 'SET_EDIT_MODE':
      return { ...state, editMode: action.active };

    case 'SET_DRAWING_STATE':
      return { ...state, drawingState: action.state };

    case 'SET_DRAWING_TARGET': {
      const attrs = action.target ? startingAttrs(state, action.target) : {};
      return { ...state, drawingTarget: action.target, drawingAttrs: attrs };
    }

    case 'SET_DRAWING_ATTRS':
      return { ...state, drawingAttrs: action.attrs };

    case 'RELOAD_ELEMENTS': {
      if (!state.document) return state;
      const next = new Map(state.document.elements);
      for (const el of action.elements) {
        next.set(el.id, el);
      }
      return {
        ...state,
        document: { ...state.document, elements: next },
      };
    }

    case 'EXTERNAL_LAYER_UPDATE': {
      if (!state.project) return state;
      const { levelId, tableName, layer } = action;
      let base = state;
      if (layer) base = editorReducer(state, { type: 'UPDATE_LAYER', levelId, layer });
      else {
        const floor = state.project.floors.get(levelId);
        if (floor) {
          const floors = new Map(state.project.floors);
          floors.set(levelId, { ...floor, layers: floor.layers.filter(l => l.tableName !== tableName) });
          base = { ...state, project: { ...state.project, floors } };
        }
      }
      // Only merge into document if the update is for the currently viewed level
      if (!state.document || levelId !== state.document.levelId) return afterExternal(state, base);

      const key = `${TABLE_TO_DISCIPLINE[tableName]}/${tableName}`;
      // Hosted elements are copied: seatHosted moves them onto the walls as they are now
      const elements = [...settledDocument(state)!.elements.values()]
        .filter(el => `${el.discipline}/${el.tableName}` !== key)
        .map(el => (el.hostId ? { ...el } : el));
      if (layer) elements.push(...parseLayer(layer));
      seatHosted(elements, globalHosts(base.project));

      return afterExternal(state, {
        ...base,
        document: createDocument(levelId, elements),
        documentVersion: state.documentVersion + 1,
        // Don't set lastMutation — this is not a user edit, should not trigger auto-persist
      });
    }

    case 'ADD_LEVEL': {
      if (!state.project) return state;
      const levels = [...state.project.levels, action.level];
      levels.sort((a, b) => a.elevation - b.elevation);
      const floor = { levelId: action.level.id, levelName: action.level.name, layers: [] };
      const added = pushLevelCommand(state, 'Add level',
        { levels: state.project.levels, levelId: action.level.id, floor: null },
        { levels, levelId: action.level.id, floor });
      // A new storey is drawn over the one below: show it (the view option, as if switched on)
      if (levels[0] === action.level || state.viewOptions.showLevelBelow) return added;
      const viewOptions = { ...state.viewOptions, showLevelBelow: true };
      saveViewOptions(viewOptions);
      return { ...added, viewOptions };
    }

    case 'REMOVE_LEVEL': {
      if (!state.project || !state.project.levels.some(l => l.id === action.levelId)) return state;
      const levels = state.project.levels.filter(l => l.id !== action.levelId);
      return pushLevelCommand(state, 'Remove level',
        { levels: state.project.levels, levelId: action.levelId, floor: currentFloor(state, action.levelId) },
        { levels, levelId: action.levelId, floor: null });
    }

    case 'RENAME_LEVEL': {
      if (!state.project) return state;
      const old = state.project.levels.find(l => l.id === action.levelId);
      if (!old) return state;
      const delta = action.elevation - old.elevation;
      const levels = state.project.levels.map(l => {
        if (l.id === action.levelId) return { ...l, name: action.name, elevation: action.elevation, number: action.number ?? l.number };
        // Storey heights above stay: every higher level moves by the same amount
        if (action.moveAbove && delta !== 0 && l.elevation > old.elevation) return { ...l, elevation: Math.round((l.elevation + delta) * 1e6) / 1e6 };
        return l;
      });
      levels.sort((a, b) => a.elevation - b.elevation);
      return pushMultiLevel(state, delta !== 0 ? 'Change level elevation' : 'Rename level', new Map(), levels);
    }

    case 'DUPLICATE_LEVEL': {
      if (!state.project || !state.project.levels.some(l => l.id === action.levelId)) return state;
      const levels = [...(action.others ?? state.project.levels), ...action.copies].sort((a, b) => a.elevation - b.elevation);
      const missed: Missed[] = [], blocked: NumberBlocked[] = [];
      const next = pushMultiLevel(state, 'Duplicate level', duplicateLevelPatches(state, action.levelId, action.copies, levels, missed, blocked), levels);
      if (missed.length > 0) return refuse(next, 'notice.insertsLeftOut');
      // Numbers people gave stay where they are, also on a level that moved up: say why the new ones skip them
      const at = blocked[0] && levelOfNumber(state, blocked[0]), now = levels.find(l => l.id === at?.id);
      return now ? refuse(next, 'notice.numbersKept', { number: blocked[0].number, levels: [now] }) : next;
    }

    case 'COPY_TO_LEVELS': {
      if (!state.document || !state.project) return state;
      const targets = action.levelIds.filter(id => id !== state.document!.levelId && state.project!.levels.some(l => l.id === id));
      if (targets.length === 0) return state;
      const numbers = getModifyOptions().renumberCopies ? projectNumbers(state) : undefined;
      const ids = levelCopyIds(state, action.ids.map(toElementId));
      const stacked: string[] = [];
      const patches = copyToLevelsPatches(state, state.document.elements, ids, state.document.levelId, targets, undefined, numbers, action.roofOnTop, undefined, stacked);
      const copied = pushMultiLevel(state, 'Copy to levels', patches);
      return stacked.length > 0 ? refuse(copied, 'notice.alreadyThere') : copied;
    }

    case 'APPLY_LEVEL_EDITS': {
      if (!state.project) return state;
      const next = pushMultiLevel(state, action.description, action.patches, action.levels);
      return action.select ? { ...next, selectedIds: new Set(action.select) } : next;
    }

    case 'START_GROUP_EDIT': {
      if (!state.document) return state;
      const groupId = toElementId(action.groupId);
      const row = state.document.elements.get(groupId);
      if (!row || row.tableName !== GROUP_TABLE) return state;
      const snapshot = new Map<string, CanonicalElement>([[groupId, row]]);
      for (const id of instanceElements(state.document.elements, groupId)) snapshot.set(id, state.document.elements.get(id)!);
      return { ...state, groupEdit: { groupId, levelId: state.document.levelId, snapshot }, selectedIds: new Set(), editMode: false };
    }

    case 'CANCEL_GROUP_EDIT': {
      const ge = state.groupEdit;
      if (!ge || !state.document || state.document.levelId !== ge.levelId) return { ...state, groupEdit: null };
      // Restore the instance: snapshot members back, members added since removed
      const patches = new Map<string, CanonicalElement | null>();
      for (const id of instanceElements(state.document.elements, ge.groupId)) if (!ge.snapshot.has(id)) patches.set(id, null);
      for (const [id, el] of ge.snapshot) {
        const now = state.document.elements.get(id);
        // Deleted by someone else since: stays deleted
        if (now !== el && (now || !ge.external)) patches.set(id, el);
      }
      const cleared: EditorState = { ...state, groupEdit: null, selectedIds: new Set<string>() };
      return patches.size ? editorReducer(cleared, { type: 'APPLY_PATCH', description: 'Cancel group edit', patches }) : cleared;
    }

    case 'FINISH_GROUP_EDIT': {
      const ge = state.groupEdit;
      if (!ge || !state.document || !state.project || state.document.levelId !== ge.levelId) return { ...state, groupEdit: null };
      const row = state.document.elements.get(ge.groupId);
      const done: EditorState = { ...state, groupEdit: null, selectedIds: new Set<string>() };
      if (!row) return done;
      const name = row.attrs.name ?? '';
      const edited = levelElements(state, ge.levelId);
      const patches: LevelPatches = new Map();
      for (const level of state.project.levels) {
        const els = level.id === ge.levelId ? edited : levelElements(state, level.id);
        const patch = new Map<string, CanonicalElement | null>();
        const taken = takenIds(state, level.id);
        for (const el of els.values()) {
          if (el.tableName !== GROUP_TABLE || (level.id === ge.levelId && el.id === ge.groupId) || (el.attrs.name ?? '') !== name) continue;
          for (const [id, v] of propagateGroupEdit(edited, ge.groupId, ge.snapshot, { levelId: level.id, elements: els, rowId: el.id, taken })) {
            patch.set(id, v);
            if (v) taken.add(id);
          }
        }
        if (patch.size) patches.set(level.id, patch);
      }
      if (patches.size === 0) return done;
      return pushMultiLevel(done, `Edit group ${name}`, patches);
    }

    case 'SAVE_SELECTION_SET': {
      const name = action.name.trim();
      if (!name || state.selectedIds.size === 0) return state;
      const sets = (state.selectionSets ?? []).filter(s => s.name !== name);
      return { ...state, selectionSets: [...sets, { name, levelId: state.currentLevel, ids: [...state.selectedIds] }] };
    }

    case 'DELETE_SELECTION_SET':
      return { ...state, selectionSets: (state.selectionSets ?? []).filter(s => s.name !== action.name) };

    default:
      return state;
  }
}

// ─── Undo / redo ─────────────────────────────────────────────────────────────

/**
 * One history for the whole project, in the order things were done. A step
 * made on another level is taken there, and that level is opened: what
 * changes is in view. `historyStep` tells the user what happened (ModifyHost).
 */
function stepHistory(state: EditorState, undo: boolean): EditorState {
  const { history } = state;
  const stack = undo ? history.undoStack : history.redoStack;
  // Steps on a level someone else has deleted since have nothing to act on
  let n = stack.length - 1;
  while (n >= 0 && isLost(state, stack[n]) && !bringsBack(stack[n], undo).some(id => onlyOnLevels(stack[n]).includes(id))) n--;
  if (n < 0) return stack.length === 0 ? state : { ...state, history: { ...history, [undo ? 'undoStack' : 'redoStack']: [] } };
  const steps = withFreeIds(state, stack, n, undo);
  const cmd = steps[n];
  const taken = takeStep(state, withoutLost(state, cmd, undo), undo);
  if (!taken) return state;
  // What others have made of it stays theirs on the way back too
  const made = taken.cmd ?? cmd;
  const back = made.external && !made.host && !made.underlay ? realizedStep(made, state, taken.next, undo) : made;
  const { left, notice } = leftOut(state, taken.next, cmd, undo);
  const done = back ? [undo && left.length > 0 ? { ...back, left } : back] : [];
  const rest = steps.slice(0, n);
  // What the step took away is no longer selected
  const { document: doc, selectedIds } = taken.next;
  const kept = doc ? [...selectedIds].filter(id => doc.elements.has(toElementId(id)) || (toLevelId(id) ?? doc.levelId) !== doc.levelId) : [...selectedIds];
  return {
    ...(notice ? refuse(taken.next, notice.key, notice.values) : taken.next),
    selectedIds: kept.length === selectedIds.size ? selectedIds : new Set(kept),
    history: undo
      ? { undoStack: rest, redoStack: [...history.redoStack, ...done] }
      : { undoStack: [...history.undoStack, ...done], redoStack: rest },
    historyStep: { seq: (state.historyStep?.seq ?? 0) + 1, undo, cmd, moved: taken.next.currentLevel !== state.currentLevel },
  };
}

const isGridOnly = (cmd: EditCommand) => cmd.before.size > 0 && [...cmd.before].every(([id, el]) => (el ?? cmd.after.get(id))?.tableName === 'grid');
/** Grids and types belong to the whole project, whatever level they were edited on. */
const isElementStep = (cmd: EditCommand) => !cmd.level && !cmd.multi && !cmd.underlay && !cmd.part;

/** The levels a step acts on when they are all it acts on; none for a step that reaches further. */
function onlyOnLevels(cmd: EditCommand): string[] {
  if (cmd.types || cmd.toGlobal || cmd.fromGlobal || isGridOnly(cmd)) return [];
  if (cmd.multi && !cmd.level) return [...cmd.multi.floors.keys()];
  return isElementStep(cmd) && cmd.levelId ? [cmd.levelId] : [];
}

/** Someone else has deleted the level(s) of the step: it has nothing to act on. */
function isLost(state: EditorState, cmd: EditCommand): boolean {
  const on = cmd.external ? onlyOnLevels(cmd) : [];
  return on.length > 0 && !on.some(id => state.project?.levels.some(l => l.id === id));
}

/** The levels a step brings back when it is undone, or done again. */
function bringsBack(cmd: EditCommand, undo: boolean): string[] {
  const lists = cmd.multi?.levels ?? (cmd.level && { before: cmd.level.before.levels, after: cmd.level.after.levels });
  if (!lists) return [];
  const [from, to] = undo ? [lists.after, lists.before] : [lists.before, lists.after];
  return to.map(l => l.id).filter(id => !from.some(l => l.id === id));
}

/** The history without lost steps, but for those whose level a step can bring back. */
function dropLost(state: EditorState, history: EditorState['history']): EditorState['history'] {
  const back = new Set([...history.undoStack.flatMap(c => bringsBack(c, true)), ...history.redoStack.flatMap(c => bringsBack(c, false))]);
  const keep = (c: EditCommand) => !isLost(state, c) || onlyOnLevels(c).some(id => back.has(id));
  return { undoStack: history.undoStack.filter(keep), redoStack: history.redoStack.filter(keep) };
}

/** The state with `cmd` taken back or done again; `cmd` when the step changes on the way to the other stack. */
function takeStep(state: EditorState, cmd: EditCommand, undo: boolean): { next: EditorState; cmd?: EditCommand } | null {
  if (cmd.host) return { next: { ...state, hostBusy: true, hostReplay: { seq: (state.hostReplay?.seq ?? 0) + 1, id: cmd.host, undo } } };
  if (cmd.level) return stepLevel(state, cmd, undo);
  if (cmd.multi) {
    let next = settleRebased((undo ? undoMulti : redoMulti)(state, cmd, openLevel), cmd, state.project?.types);
    next = stepGlobal(next, cmd, undo);
    // Seen from a level it touched, or the one it was made on
    const seen = [...cmd.multi.floors.keys()].filter(id => next.project?.levels.some(l => l.id === id));
    return { next: seen.length === 0 || seen.includes(next.currentLevel) ? next : goToLevel(next, cmd.levelId) };
  }
  if (cmd.part) return { next: stepPart(state, cmd, undo) };
  if (cmd.underlay) {
    const { before, after, also } = cmd.underlay;
    const edit = undo ? { before: after, after: before, also: also?.map(a => ({ before: a.after, after: a.before, of: a })) } : { ...cmd.underlay, also: also?.map(a => ({ ...a, of: a })) };
    return { next: { ...goToLevel(state, (before ?? after)?.levelId), underlayReplay: queueUnderlayReplay(state, { ...edit, of: cmd.underlay }) } };
  }
  const everywhere = !!cmd.types || isGridOnly(cmd);
  const there = !cmd.levelId || state.document?.levelId === cmd.levelId || isGridOnly(cmd);
  if (there && !state.document) return null;
  let next = there ? stepHere(state, cmd, undo) : stepElsewhere(state, cmd, undo);
  next = stepGlobal(next, cmd, undo);
  return { next: everywhere ? next : goToLevel(next, cmd.levelId) };
}

/** An element step on the open document. */
function stepHere(state: EditorState, cmd: EditCommand, undo: boolean): EditorState {
  const doc = state.document!;
  const [from, to] = undo ? [cmd.after, cmd.before] : [cmd.before, cmd.after];
  const elements = new Map(doc.elements);
  const patch = stepPatch(state, cmd, doc.levelId, from, to);
  for (const [id, el] of patch) if (el) elements.set(id, el); else elements.delete(id);
  const t = cmd.types && (undo ? [cmd.types.after, cmd.types.before] : [cmd.types.before, cmd.types.after]);
  return settleRebased({
    ...state,
    // A type edit: restore the catalog; other levels re-resolve against it
    // (the document's elements come back from the command's snapshots).
    project: t && state.project ? reresolveProject(state.project, stepTypes(state, cmd, t[0], t[1])) : state.project,
    document: { ...doc, elements },
    documentVersion: state.documentVersion + 1,
    lastMutation: { version: state.documentVersion + 1, keys: collectMutationKeys(cmd.before, cmd.after, patch) },
  }, cmd, state.project?.types);
}

/** An element step on a level that is not open: on its layers in the project. */
function stepElsewhere(state: EditorState, cmd: EditCommand, undo: boolean): EditorState {
  if (!state.project) return state;
  const levelId = cmd.levelId!;
  const [from, to] = undo ? [cmd.after, cmd.before] : [cmd.before, cmd.after];
  let next = state;
  if (cmd.types) {
    const types = stepTypes(state, cmd, undo ? cmd.types.after : cmd.types.before, undo ? cmd.types.before : cmd.types.after);
    next = {
      ...state,
      project: reresolveProject(state.project, types),
      document: state.document && { ...state.document, elements: reresolveElements(state.document.elements, state.project.types, types).next },
      documentVersion: state.documentVersion + 1,
    };
  }
  return applyLevelPatches(next, new Map([[levelId, new Map(stepPatch(next, cmd, levelId, from, to))]]));
}

/** Open a level for the step that was made on it. */
function goToLevel(state: EditorState, levelId: string | undefined): EditorState {
  if (!levelId || levelId === state.currentLevel || !state.project?.levels.some(l => l.id === levelId)) return state;
  const next = openLevel(state, levelId);
  // The 3D view of the whole building stays as it is, layers switched off included
  return state.viewMode === '3d' && state.floor3DMode === 'all' ? { ...next, visibleLayers: state.visibleLayers } : next;
}

// ─── Multi-level edits (levelEdits.ts) ───────────────────────────────────────

function openLevel(state: EditorState, levelId: string): EditorState {
  return editorReducer(state, { type: 'SET_LEVEL', levelId });
}

/** Apply per-level patches (+ level list) and push them as one undo step. */
function pushMultiLevel(state: EditorState, description: string, patches: LevelPatches, levels?: import('../types.ts').Level[]): EditorState {
  if (!state.project) return state;
  const before = beforeOf(state, patches);
  const levelChange = levels ? { before: state.project.levels, after: [...levels].sort((a, b) => a.elevation - b.elevation) } : undefined;
  if (!levelChange && [...patches.values()].every(p => p.size === 0)) return state;
  // New levels must exist before their elements land
  let next = levels ? applyLevelPatches(state, new Map(), levels) : state;
  next = applyLevelPatches(next, patches);
  // An element patch on the open level also shows its layers
  const doc = next.document;
  const docPatch = doc ? patches.get(doc.levelId) : undefined;
  if (docPatch) {
    const visibleLayers = new Set(next.visibleLayers);
    for (const el of docPatch.values()) if (el) visibleLayers.add(`${el.discipline}/${el.tableName}`);
    next = { ...next, visibleLayers };
  }
  return { ...next, history: pushCommand(state.history, multiLevelCommand(description, before, patches, levelChange)) };
}

/** While a group is edited, elements drawn on its level join it. */
function joinEditedGroup(state: EditorState, el: CanonicalElement): CanonicalElement {
  const ge = state.groupEdit;
  if (!ge || state.document?.levelId !== ge.levelId || el.attrs.group_id || !isGroupable(el)) return el;
  return { ...el, attrs: { ...el.attrs, group_id: ge.groupId } };
}

/** A picked section line is let go once another level, 3D or another view is looked at: Delete must not take it unseen. */
function sectionSeen(prev: EditorState, next: EditorState): EditorState {
  const { section, open } = next.views;
  if (!section) return next;
  const elsewhere = !!open && open !== prev.views.open && !(open.kind === 'section' && open.id === section);
  return elsewhere || next.viewMode === '3d' || next.currentLevel !== prev.currentLevel ? noSection(next) : next;
}

/** What is picked is no section line any more. */
const noSection = (state: EditorState): EditorState => (state.views.section ? { ...state, views: { ...state.views, section: null } } : state);

/** Selection ids widened to whole model group instances (row + members) and dimension chains, each on its own level. */
function expandGroupSelection(state: EditorState, ids: string[]): string[] {
  const out = new Set<string>();
  const groupsOf = new Map<string, Map<string, string[]>>();
  /** Group id of a row, from the open document or the level's stored rows. */
  const groupId = (id: string, table: string, attrs: Record<string, string>) => (table === GROUP_TABLE ? id : attrs.group_id);
  for (const sid of ids) {
    out.add(sid);
    const level = toLevelId(sid) ?? state.document?.levelId ?? '';
    const doc = state.document?.levelId === level ? state.document : null;
    const layers = doc ? [] : state.project?.floors.get(level)?.layers ?? [];
    const raw = toElementId(sid);
    const el = doc?.elements.get(raw), layer = layers.find(l => l.csvRows.has(raw));
    if (el?.tableName === 'dimension') for (const m of dimensionChain(doc!.elements, raw)) out.add(sid.includes(':') ? toSelectionId(level, m) : m);
    const gid = el ? groupId(raw, el.tableName, el.attrs) : layer && groupId(raw, layer.tableName, layer.csvRows.get(raw)!);
    if (!gid || (state.groupEdit?.groupId === gid && state.groupEdit.levelId === level)) continue;
    let groups = groupsOf.get(level);
    if (!groups) {
      groupsOf.set(level, groups = new Map());
      const add = (id: string, g: string | undefined) => { if (g) groups!.set(g, [...(groups!.get(g) ?? []), id]); };
      if (doc) for (const e of doc.elements.values()) add(e.id, groupId(e.id, e.tableName, e.attrs));
      for (const l of layers) for (const [id, row] of l.csvRows) add(id, groupId(id, l.tableName, row));
    }
    const prefixed = sid.includes(':');
    for (const m of groups.get(gid) ?? []) out.add(prefixed ? toSelectionId(level, m) : m);
  }
  return [...out];
}

// ─── Level commands (undoable add / remove / rename) ─────────────────────────

/** Put the project's levels (and the affected floor) into `snap`'s shape. */
function applyLevelSnapshot(state: EditorState, snap: LevelSnapshot): EditorState {
  if (!state.project) return state;
  const floors = new Map(state.project.floors);
  let next: EditorState = state;
  if (snap.floor === null) {
    floors.delete(snap.levelId);
    // A fresh array: an undo back to the list read from disk is still an edit to save (isLoadedLevels)
    next = { ...state, project: { ...state.project, levels: [...snap.levels], floors } };
    if (state.currentLevel === snap.levelId) {
      // The open level is gone: drop its document (EditorShell must not save
      // it back into the removed folder) and open the first remaining level.
      next = closeLevel(next);
      const first = snap.levels[0]?.id;
      if (first) next = editorReducer(next, { type: 'SET_LEVEL', levelId: first });
    }
    return next;
  }
  if (snap.floor) floors.set(snap.levelId, snap.floor);
  next = { ...state, project: { ...state.project, levels: [...snap.levels], floors } };
  // A level that (re)appears is opened, like Add Level does.
  if (snap.floor && state.currentLevel !== snap.levelId) {
    next = editorReducer(next, { type: 'SET_LEVEL', levelId: snap.levelId });
  }
  return next;
}

function pushLevelCommand(state: EditorState, description: string, before: LevelSnapshot, after: LevelSnapshot): EditorState {
  const cmd: EditCommand = { ...createCommand(description, new Map(), new Map()), level: { before, after } };
  const done = after.floor === null ? withoutLevelViews(withKept(applyLevelSnapshot(state, after), cmd, keptWithout(state, after.levelId)), after.levelId) : { next: applyLevelSnapshot(state, after), cmd };
  return { ...done.next, history: pushCommand(state.history, done.cmd) };
}

/** A deleted level's plans leave the sheets with it. */
function withoutLevelViews(done: { next: EditorState; cmd: EditCommand }, levelId: string): { next: EditorState; cmd: EditCommand } {
  const { next, edits } = withoutViewports(done.next, 'plan', levelId);
  return { next, cmd: { ...done.cmd, also: edits.length > 0 ? edits : undefined } };
}

/** The snapshot `to` of a level step, on the levels as they are now (stepLevels). */
function stepSnapshot(state: EditorState, cmd: EditCommand, from: LevelSnapshot, to: LevelSnapshot): LevelSnapshot {
  if (!state.project) return to;
  // (a level added here stays once others have made something that starts or ends at it)
  const added = to.floor === null && !cmd.level!.before.levels.some(l => l.id === to.levelId);
  const levels = cmd.external && added && isNamed(state, to.levelId) ? state.project.levels : stepLevels(state, cmd, from.levels, to.levels);
  const there = state.project.levels.some(l => l.id === to.levelId), stays = levels.some(l => l.id === to.levelId);
  // Not removed after all, or back already: its content stays as it is
  return { levels, levelId: to.levelId, ...(there === stays ? {} : { floor: to.floor }) };
}

/** Take a level step back or do it again; the way back must bring what the level holds now, not what it held then. */
function stepLevel(state: EditorState, cmd: EditCommand, undo: boolean): { next: EditorState; cmd: EditCommand } {
  const { before, after } = cmd.level!;
  const [from, to] = undo ? [after, before] : [before, after];
  const now = from.floor ? { ...from, floor: currentFloor(state, from.levelId) ?? from.floor } : from;
  const next = applyLevelSnapshot(state, stepSnapshot(state, cmd, from, to));
  const step: EditCommand = { ...cmd, level: undo ? { before, after: now } : { before: now, after } };
  const had = state.project?.levels.some(l => l.id === to.levelId), has = next.project?.levels.some(l => l.id === to.levelId);
  if (after.floor !== null || had === has) return { next, cmd: step };
  return undo ? { next: stepPart(undoKept(next, cmd), cmd, true), cmd: step } : withoutLevelViews(withKept(next, step, keptWithout(state, to.levelId)), to.levelId);
}

/** Several undos can land before the store reads them: queue, don't overwrite. */
function queueUnderlayReplay(state: EditorState, edit: UnderlayEdit): EditorState['underlayReplay'] {
  const seq = (state.underlayReplay?.seq ?? 0) + 1;
  return { seq, edits: [...(state.underlayReplay?.edits ?? []).slice(-99), { ...edit, seq }] };
}

/** What a drawing tool starts with: the defaults, what the open model suggests and the type used last. */
export function startingAttrs(state: Pick<EditorState, 'currentLevel' | 'project' | 'document'>, { tableName, variantId }: { tableName: string; variantId?: string }): Record<string, string> {
  const levels = state.project?.levels;
  const attrs = { ...getDefaultDrawingAttrs(tableName, state.currentLevel, levels, variantId), ...rememberedWallOptions(tableName) };
  if (state.document) {
    const { elements } = state.document;
    // Modules opt in to sequential defaults: each placement bumps the next value
    Object.assign(attrs, autoFillFor(tableName, elements),
      getElementModule(tableName)?.placementDefaults?.({ elements, levels: levels ?? [], levelId: state.currentLevel, variantId }));
  }
  return withDefaultDrawingType(tableName, attrs, state.project?.types);
}

/** A module's `autoFillOnPlace` defaults for the next placement of `tableName`. */
function autoFillFor(tableName: string, elements: ReadonlyMap<string, CanonicalElement>): Record<string, string> {
  const mod = getElementModule(tableName);
  if (!mod?.autoFillOnPlace) return {};
  const existing: CanonicalElement[] = [];
  for (const el of elements.values()) if (el.tableName === tableName) existing.push(el);
  return mod.autoFillOnPlace(existing);
}

/**
 * A hosted element (door / window / wall opening) duplicated on its own:
 * keep it on the original host at the projected position, but never on top
 * of the original — then it goes right next to it (side picked by the offset,
 * flipped when the wall is too short).
 */
function slideOnHost(
  clone: CanonicalElement,
  original: CanonicalElement,
  host: CanonicalElement | undefined,
  offset: { dx: number; dy: number },
  elements: ReadonlyMap<string, CanonicalElement>,
): CanonicalElement | null {
  if (!host || (host.geometry !== 'line' && host.geometry !== 'spatial_line')) return clone;
  if (original.geometry !== 'line' || !('position' in original.attrs)) return clone;
  const wall = host as LineElement;
  const width = parseFloat(original.attrs.width ?? '') || Math.hypot(original.end.x - original.start.x, original.end.y - original.start.y);
  const pos = parseFloat(original.attrs.position ?? '') || computeHostedPosition(wall, midpoint(original));
  const len = wall.arc ? arcLength(wall.start, wall.end, wall.arc) : Math.hypot(wall.end.x - wall.start.x, wall.end.y - wall.start.y);
  const moved = midpoint(original);
  let next = computeHostedPosition(wall, { x: moved.x + offset.dx, y: moved.y + offset.dy });
  if (Math.abs(next - pos) < width) {
    const gap = width + 0.1 * metre();
    const side = next >= pos ? 1 : -1;
    next = pos + side * gap;
    if (next + width / 2 > len || next - width / 2 < 0) next = pos - side * gap;
  }
  next = Math.max(width / 2, Math.min(len - width / 2, next));
  if (isInsert(original)) {
    const { sill, height } = insertSill(original.tableName, original.attrs);
    const free = nearestFree(occupiedSpans(wall, elements), next, width, len, sill, height, 0.005 * metre());
    if (free === null) return null;
    next = free;
  }
  const { start, end } = resolveHostedGeometry(wall, next, width);
  return { ...clone, start, end, locationParam: next, attrs: { ...clone.attrs, position: next.toFixed(3) } } as CanonicalElement;
}

function midpoint(el: LineElement): { x: number; y: number } {
  return { x: (el.start.x + el.end.x) / 2, y: (el.start.y + el.end.y) / 2 };
}

function moveElement(el: CanonicalElement, dx: number, dy: number): CanonicalElement {
  switch (el.geometry) {
    case 'line':
      return {
        ...el,
        start: { x: el.start.x + dx, y: el.start.y + dy },
        end: { x: el.end.x + dx, y: el.end.y + dy },
      };
    case 'spatial_line':
      return {
        ...el,
        start: { x: el.start.x + dx, y: el.start.y + dy },
        end: { x: el.end.x + dx, y: el.end.y + dy },
        ...(el.via && { via: el.via.map(p => ({ ...p, x: p.x + dx, y: p.y + dy })) }),
      };
    case 'point': {
      const newPos = { x: el.position.x + dx, y: el.position.y + dy };
      // Sync x/y attrs for tables that persist position via CSV columns (space).
      const attrs = { ...el.attrs };
      if ('x' in attrs) attrs.x = cleanNumber(String(newPos.x));
      if ('y' in attrs) attrs.y = cleanNumber(String(newPos.y));
      return { ...el, position: newPos, attrs };
    }
    case 'polygon':
      return {
        ...el,
        vertices: el.vertices.map(v => ({ x: v.x + dx, y: v.y + dy })),
        ...(el.holes ? { holes: el.holes.map(h => h.map(v => ({ x: v.x + dx, y: v.y + dy }))) } : {}),
      };
  }
}

/** The id an element of the open level takes in global/, when its own is in use there or on another level it could stand on. */
function globalIdFor(element: CanonicalElement, state: EditorState): Map<string, string> {
  if (!takenAnywhere(state, state.document!.levelId).has(element.id)) return new Map();
  return new Map([[element.id, generateId(element.tableName, takenAnywhere(state))]]);
}

/** Round to mm so resized sizes don't persist float noise. */
function r3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

function applyResize(el: CanonicalElement, changes: Partial<CanonicalElement>): CanonicalElement {
  // Optional attrs merge — callers (e.g. MEP endpoint snap) may need to
  // co-update `from`/`to` along with the geometry change. We don't allow
  // wholesale replacement here, only key-by-key merging.
  const mergedAttrs = 'attrs' in changes && changes.attrs
    ? { ...el.attrs, ...changes.attrs }
    : el.attrs;
  switch (el.geometry) {
    case 'line': {
      const lc = changes as Partial<LineElement>;
      return {
        ...el,
        start: 'start' in lc ? lc.start! : el.start,
        end: 'end' in lc ? lc.end! : el.end,
        strokeWidth: 'strokeWidth' in lc ? lc.strokeWidth! : el.strokeWidth,
        arc: 'arc' in lc ? lc.arc : el.arc,
        attrs: mergedAttrs,
      };
    }
    case 'spatial_line': {
      const sc = changes as Partial<SpatialLineElement>;
      const spEl = el as SpatialLineElement;
      return {
        ...el,
        start: 'start' in sc ? sc.start! : el.start,
        end: 'end' in sc ? sc.end! : el.end,
        startZ: 'startZ' in sc ? sc.startZ! : spEl.startZ,
        endZ: 'endZ' in sc ? sc.endZ! : spEl.endZ,
        strokeWidth: 'strokeWidth' in sc ? sc.strokeWidth! : el.strokeWidth,
        arc: 'arc' in sc ? sc.arc : el.arc,
        attrs: mergedAttrs,
      };
    }
    case 'point': {
      const newW = 'width' in changes ? (changes as Partial<PointElement>).width! : el.width;
      const newH = 'height' in changes ? (changes as Partial<PointElement>).height! : el.height;
      const newPos = 'position' in changes ? (changes as Partial<PointElement>).position! : el.position;
      // Sync size_x/size_y/x/y attrs so property panel + CSV stay in sync with geometry.
      // For CSV-only tables like `space`, x/y *are* the persisted position columns —
      // without this sync the element re-loads at (0,0) after refresh.
      const pointAttrs = { ...el.attrs };
      const [sx, sy] = pointSizeAttrsForTable(el.tableName);
      if ('width' in changes && sx in pointAttrs) pointAttrs[sx] = String(r3(newW));
      if ('height' in changes && sy in pointAttrs) pointAttrs[sy] = String(r3(newH));
      if ('position' in changes && 'x' in pointAttrs) pointAttrs.x = String(newPos.x);
      if ('position' in changes && 'y' in pointAttrs) pointAttrs.y = String(newPos.y);
      return {
        ...el,
        position: newPos,
        width: newW,
        height: newH,
        attrs: pointAttrs,
      };
    }
    case 'polygon':
      return {
        ...el,
        vertices: 'vertices' in changes ? (changes as Partial<PolygonElement>).vertices! : el.vertices,
      };
  }
}

/** A multi-storey wall of global/ a door of the open level names in host_id (not shadowed by a wall of the level). */
function globalHostOf(state: EditorState, id: string): CanonicalElement | undefined {
  if (!id) return undefined;
  return globalHosts(state.project).find(w => w.id === id);
}
