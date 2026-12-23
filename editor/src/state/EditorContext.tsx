import { createContext, useContext, useEffect, useReducer, useMemo, useRef, type ReactNode, type Dispatch } from 'react';
import type { EditorState, EditorAction } from './editorTypes.ts';
import { editorReducer, initialState } from './editorReducer.ts';
import { syncAnnotations } from '../annotation/sync.ts';
import { toElementId } from '../model/ids.ts';
import { loadViewModePref, saveViewModePref } from './startViewMode.ts';
import { StartView, type KeptView } from './keptView.ts';

/** Selection-only slice — changes here do NOT trigger re-renders in document consumers. */
interface SelectionState {
  /** Raw selection IDs (may carry a "levelId:" prefix in multi-floor mode). */
  selectedIds: Set<string>;
  /** Raw element IDs after stripping level prefix — for fast per-element
   *  `selectedRawIds.has(element.id)` checks in render paths. */
  selectedRawIds: Set<string>;
  hoveredId: string | null;
  /** Raw hovered element ID (level prefix stripped), or null. */
  hoveredRawId: string | null;
}

const StateContext = createContext<EditorState>(initialState);
const CoreStateContext = createContext<EditorState>(initialState);
const SelectionContext = createContext<SelectionState>({
  selectedIds: new Set(), selectedRawIds: new Set(), hoveredId: null, hoveredRawId: null,
});
const DispatchContext = createContext<Dispatch<EditorAction>>(() => {});

/** The editor reducer plus the annotation associativity pass. */
const MUTATION_LOG_SIZE = 64;

export function rootReducer(state: EditorState, action: EditorAction): EditorState {
  const next = syncAnnotations(state, editorReducer(state, action), action);
  // Keep every mutation, not only the last: two dispatched in one event (or
  // before the autosave effect runs) must both reach the file writer.
  if (action.type === 'INIT_DOCUMENT') return next.mutationLog?.length ? { ...next, mutationLog: [] } : next;
  if (next.lastMutation && next.lastMutation !== state.lastMutation) {
    // Counted over all documents: `version` starts again with each one, so the
    // same number can mean an edit saved long ago on another level.
    const seq = (state.mutationSeq ?? 0) + 1;
    return { ...next, mutationSeq: seq, mutationLog: [...(state.mutationLog ?? []).slice(-(MUTATION_LOG_SIZE - 1)), { seq, keys: next.lastMutation.keys }] };
  }
  return next;
}

/** Keys of every logged mutation newer than `after` (the last one handed to the save), and the newest one. */
export function unsavedMutationKeys(state: Pick<EditorState, 'mutationLog' | 'mutationSeq'>, after: number): { keys: Set<string>; seq: number } {
  const keys = new Set<string>();
  for (const m of state.mutationLog ?? []) if (m.seq > after) for (const k of m.keys) keys.add(k);
  return { keys, seq: Math.max(after, state.mutationSeq ?? 0) };
}

/**
 * `viewModeKey`: names the model so the 2D / 3D view the user picks is remembered for it.
 * `startView`: open it as it was looked at elsewhere (keptView.ts).
 */
export function EditorProvider({ children, readonly, viewModeKey, startView }: { children: ReactNode; readonly?: boolean; viewModeKey?: string; startView?: KeptView | null }) {
  const [state, dispatch] = useReducer(rootReducer, viewModeKey, key => ({
    ...initialState, readonly: readonly ?? false, viewModePref: startView?.mode ?? loadViewModePref(key), startAt: startView ?? undefined,
  }));
  useEffect(() => { saveViewModePref(viewModeKey, state.viewModePref ?? null); }, [viewModeKey, state.viewModePref]);

  // Stable selection reference — only changes when selectedIds/hoveredId actually change.
  // selectedRawIds is pre-computed here so per-element render paths can do an
  // O(1) `has(element.id)` check without rebuilding the raw set per node.
  const selection = useMemo<SelectionState>(() => {
    const selectedRawIds = new Set<string>();
    for (const sid of state.selectedIds) selectedRawIds.add(toElementId(sid));
    return {
      selectedIds: state.selectedIds,
      selectedRawIds,
      hoveredId: state.hoveredId,
      hoveredRawId: state.hoveredId !== null ? toElementId(state.hoveredId) : null,
    };
  }, [state.selectedIds, state.hoveredId]);

  // Core state — excludes hoveredId so high-frequency hover events don't trigger
  // re-renders in heavy components like Canvas.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const coreState = useMemo(() => state, [
    state.modelName, state.project, state.grids, state.loading,
    state.currentLevel, state.viewMode, state.floor3DMode,
    state.readonly, state.visibleLayers, state.hiddenLayers, state.showGrid, state.showMinimap, state.disabledSnapTypes,
    state.activeTool, state.previousTool, state.activeFilter, state.activeDiscipline, state.showArchContext, state.viewOptions, state.spaceHeld,
    state.selectedIds, state.marquee,
    state.document, state.history, state.editMode,
    state.drawingTarget, state.drawingAttrs, state.drawingState,
    state.documentVersion, state.lastMutation, state.views, state.preview,
  ]);

  // Full state for useEditorState(): a hover-only change keeps the previous
  // object, so panels and toolbars don't re-render as the pointer crosses
  // elements (hover readers use useSelectionState()).
  const fullRef = useRef(state);
  if (fullRef.current !== state && !onlyHoverChanged(fullRef.current, state)) fullRef.current = state;
  const fullState = fullRef.current;

  return (
    <StartView.Provider value={startView ?? null}>
    <DispatchContext.Provider value={dispatch}>
      <StateContext.Provider value={fullState}>
        <CoreStateContext.Provider value={coreState}>
          <SelectionContext.Provider value={selection}>
            {children}
          </SelectionContext.Provider>
        </CoreStateContext.Provider>
      </StateContext.Provider>
    </DispatchContext.Provider>
    </StartView.Provider>
  );
}

/**
 * Its children see the state as it was before a drag in progress: the panels
 * and toolbars beside the drawing have nothing to show of it until it ends.
 */
export function WhileSettled({ children }: { children: ReactNode }) {
  const full = useContext(StateContext), core = useContext(CoreStateContext);
  const held = useRef({ full, core });
  if (!full.preview) held.current = { full, core };
  return (
    <StateContext.Provider value={held.current.full}>
      <CoreStateContext.Provider value={held.current.core}>{children}</CoreStateContext.Provider>
    </StateContext.Provider>
  );
}

/** Also when the pointer has left again: the state is then another object with the same in it. */
export function onlyHoverChanged(a: EditorState, b: EditorState): boolean {
  for (const k of Object.keys(b) as (keyof EditorState)[]) if (k !== 'hoveredId' && a[k] !== b[k]) return false;
  return Object.keys(a).length === Object.keys(b).length;
}

/** Full editor state — re-renders on any state change except hover-only ones (use useSelectionState() for hover).
 *  Prefer useCoreEditorState() for heavy render trees, or useSelectionState()
 *  for components that only need highlight info. */
export function useEditorState() {
  return useContext(StateContext);
}

/** Core editor state — same as useEditorState() but does NOT re-render on hoveredId changes.
 *  Use this in expensive components (Canvas, etc.) and handle hover via useSelectionState(). */
export function useCoreEditorState() {
  return useContext(CoreStateContext);
}

/** Selection-only state — only re-renders when selectedIds or hoveredId changes. */
export function useSelectionState() {
  return useContext(SelectionContext);
}

export function useEditorDispatch() {
  return useContext(DispatchContext);
}
