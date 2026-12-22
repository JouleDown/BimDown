import type { CanonicalElement } from './elements.ts';
import type { FloorData, Level } from '../types.ts';
import type { TypeCatalog } from './types/catalog.ts';
import type { Underlay } from '../underlay/types.ts';
import { rebaseStep } from './rebase.ts';

/** One underlay before and after a scale / move / rotate / delete (null = deleted). */
export interface UnderlayEdit { before: Underlay | null; after: Underlay | null }

/** Project level list around a level add / remove / rename, plus the
 *  affected level's content when it is added or removed. */
export interface LevelSnapshot {
  levels: Level[];
  levelId: string;
  /** undefined = untouched (rename), null = the level doesn't exist. */
  floor?: FloorData | null;
}

export interface EditCommand {
  description: string;
  before: Map<string, CanonicalElement | null>;  // null = element didn't exist
  after: Map<string, CanonicalElement | null>;   // null = element was deleted
  /** Set for level commands (element maps are then empty). Unlike element
   *  commands these survive switching levels. */
  level?: { before: LevelSnapshot; after: LevelSnapshot };
  /** Consecutive commands with the same key fold into one undo step
   *  (typing a value into a multi-selection's field). */
  mergeKey?: string;
  /** Set when the command edited the project's element types (undo restores `before`). */
  types?: { before: TypeCatalog; after: TypeCatalog };
  /** Edits on several levels (copy to levels, duplicate level, elevation
   *  changes, propagated group edits): per-level element patches and the
   *  level list; the element maps above are then empty. Survives level switches. */
  multi?: import('../state/levelEdits.ts').MultiLevelEdit;
  /** Set for underlay edits (element maps are then empty). Underlays live in
   *  their own store, which replays the edit from `EditorState.underlayReplay`. */
  underlay?: UnderlayEdit;
  /** Someone else changed the model since: undo / redo touch only what the step changed (model/rebase.ts). */
  external?: boolean;
}

/** The step from one side of `cmd` to the other as a patch on the elements there now. */
export function stepPatch(
  cmd: EditCommand,
  now: ReadonlyMap<string, CanonicalElement>,
  from: ReadonlyMap<string, CanonicalElement | null>,
  to: ReadonlyMap<string, CanonicalElement | null>,
): ReadonlyMap<string, CanonicalElement | null> {
  return cmd.external ? rebaseStep(now, from, to) : to;
}

export interface HistoryState {
  undoStack: EditCommand[];
  redoStack: EditCommand[];
}

const MAX_HISTORY = 100;

export const emptyHistory: HistoryState = {
  undoStack: [],
  redoStack: [],
};

export function pushCommand(history: HistoryState, command: EditCommand): HistoryState {
  return {
    undoStack: [...history.undoStack, command].slice(-MAX_HISTORY),
    redoStack: [],  // clear redo on new edit
  };
}

export function applyUndo(
  history: HistoryState,
  elements: Map<string, CanonicalElement>,
): { history: HistoryState; elements: Map<string, CanonicalElement> } | null {
  if (history.undoStack.length === 0) return null;

  const command = history.undoStack[history.undoStack.length - 1];
  const newElements = new Map(elements);

  // Restore "before" state
  for (const [id, el] of stepPatch(command, elements, command.after, command.before)) {
    if (el === null) {
      newElements.delete(id);
    } else {
      newElements.set(id, el);
    }
  }

  return {
    history: {
      undoStack: history.undoStack.slice(0, -1),
      redoStack: [...history.redoStack, command],
    },
    elements: newElements,
  };
}

export function applyRedo(
  history: HistoryState,
  elements: Map<string, CanonicalElement>,
): { history: HistoryState; elements: Map<string, CanonicalElement> } | null {
  if (history.redoStack.length === 0) return null;

  const command = history.redoStack[history.redoStack.length - 1];
  const newElements = new Map(elements);

  // Apply "after" state
  for (const [id, el] of stepPatch(command, elements, command.before, command.after)) {
    if (el === null) {
      newElements.delete(id);
    } else {
      newElements.set(id, el);
    }
  }

  return {
    history: {
      undoStack: [...history.undoStack, command],
      redoStack: history.redoStack.slice(0, -1),
    },
    elements: newElements,
  };
}

/**
 * The command a user's own edit just pushed, else null: what followers of an
 * edit (floors on their walls, beam systems, dimensions and tags) go by. Not
 * undo or redo, which replay what was stored, and not a change from outside:
 * that comes complete, and deriving from it would write over it.
 */
export function pushedCommand(prev: HistoryState, next: HistoryState, action: { type: string }): EditCommand | null {
  if (action.type === 'UNDO' || action.type === 'REDO') return null;
  const top = next.undoStack[next.undoStack.length - 1];
  return top && !top.external && !prev.undoStack.includes(top) ? top : null;
}

/**
 * Create a command from before/after element snapshots.
 */
export function createCommand(
  description: string,
  beforeElements: Map<string, CanonicalElement | null>,
  afterElements: Map<string, CanonicalElement | null>,
): EditCommand {
  return { description, before: beforeElements, after: afterElements };
}
