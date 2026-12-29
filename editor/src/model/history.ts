import type { CanonicalElement } from './elements.ts';
import type { FloorData, Level } from '../types.ts';
import type { TypeCatalog } from './types/catalog.ts';
import type { Underlay } from '../underlay/types.ts';

/**
 * One underlay before and after a scale / move / rotate / delete (null = deleted); `also`: pages of the same PDF
 * that came, went or changed with it. `of`: when replayed, the edit of the history that is undone or done again.
 */
export interface UnderlayEdit { before: Underlay | null; after: Underlay | null; also?: Omit<UnderlayEdit, 'also'>[]; of?: Omit<UnderlayEdit, 'also' | 'of'> }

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
  /** The level that was open: undo / redo go back to it (state/editorReducer.ts, stepHistory). */
  levelId?: string;
  before: Map<string, CanonicalElement | null>;  // null = element didn't exist
  after: Map<string, CanonicalElement | null>;   // null = element was deleted
  /** Set for level commands (element maps are then empty). */
  level?: { before: LevelSnapshot; after: LevelSnapshot };
  /** Consecutive commands with the same key fold into one undo step
   *  (typing a value into a multi-selection's field). */
  mergeKey?: string;
  /** Set when the command edited the project's element types (undo restores `before`). */
  types?: { before: TypeCatalog; after: TypeCatalog };
  /** Edits on several levels (copy to levels, duplicate level, elevation
   *  changes, propagated group edits): per-level element patches and the
   *  level list; the element maps above are then empty. */
  multi?: import('../state/levelEdits.ts').MultiLevelEdit;
  /** Elements this edit moved from their level to global/ (their top skips a level). */
  toGlobal?: CanonicalElement[];
  /** Those it took out of global/, as they were; one in both lists was edited there. */
  fromGlobal?: CanonicalElement[];
  /** Set for underlay edits (element maps are then empty). Underlays live in
   *  their own store, which replays the edit from `EditorState.underlayReplay`. */
  underlay?: UnderlayEdit;
  /** Set for edits of what the project keeps beside its elements: sections, sheets … (element maps are then empty). */
  part?: import('../state/projectParts.ts').PartEdit;
  /** Other parts that went with it: the views on sheets of a deleted section or level, the notes of a section. */
  also?: import('../state/projectParts.ts').PartEdit[];
  /** A step the host takes back and does again itself, by its id: an AI run (web, `hostReplay`). The element maps are empty. */
  host?: string;
  /** Someone else changed the model since: undo / redo touch only what the step changed (model/rebase.ts). */
  external?: boolean;
  /** Walls the step left as they were, by id, that doors and windows it changed stand on: where those were on them. */
  hosts?: Map<string, CanonicalElement>;
  /** What undoing it has left so far, as others have changed it: keys of `leftOut` (state/levelEdits.ts). */
  left?: string[];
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
