import type { EditorState } from '../state/editorTypes.ts';
import type { ViewsAction } from './viewTypes.ts';
import { editPart, removeSection, setPart } from '../state/projectParts.ts';

/** Reads of these files again (without `persist`): someone else's change. */
export const PART_ACTIONS = new Set<string>(['UPDATE_SECTIONS', 'UPDATE_SHEETS', 'UPDATE_VIEW_ANNOTATIONS', 'UPDATE_METADATA']);

const VIEW_ACTIONS = new Set<string>([
  'OPEN_VIEW', 'TOGGLE_VIEW_PANE_MAX', 'SET_SECTION_BOX', 'SET_PLAN_CUT',
  'SET_ABOVE_CUT_STYLE', 'TOGGLE_RCP', 'UPDATE_SECTIONS', 'REMOVE_SECTION', 'SELECT_SECTION',
  'SET_PLAN_SCALE', 'UPDATE_SHEETS', 'UPDATE_VIEW_ANNOTATIONS', 'UPDATE_METADATA', 'SET_NUMBERING',
]);

export function isViewsAction(action: { type: string }): action is ViewsAction {
  return VIEW_ACTIONS.has(action.type);
}

/** View-state slice of the editor reducer (elevations, sections, section box, plan view range). */
export function viewsReducer(state: EditorState, action: ViewsAction): EditorState {
  const views = state.views;
  switch (action.type) {
    case 'OPEN_VIEW':
      return { ...state, views: { ...views, open: action.view, paneMaximized: action.view ? views.paneMaximized : false } };
    case 'TOGGLE_VIEW_PANE_MAX':
      return { ...state, views: { ...views, paneMaximized: !views.paneMaximized } };
    case 'SET_SECTION_BOX':
      return {
        ...state,
        views: {
          ...views,
          sectionBox: {
            enabled: action.enabled ?? views.sectionBox.enabled,
            bounds: action.bounds !== undefined ? action.bounds : views.sectionBox.bounds,
          },
        },
      };
    case 'SET_PLAN_CUT':
      return { ...state, views: { ...views, planCut: { ...views.planCut, [action.levelId]: action.height } } };
    case 'SET_ABOVE_CUT_STYLE':
      return { ...state, views: { ...views, aboveCut: action.style } };
    case 'TOGGLE_RCP':
      return { ...state, views: { ...views, rcp: !views.rcp } };
    case 'UPDATE_SECTIONS':
      return action.persist ? editPart(state, 'sections', action.sections, 'Edit sections') : setPart(state, 'sections', action.sections, false);
    case 'REMOVE_SECTION':
      return removeSection(state, action.id);
    case 'SELECT_SECTION':
      return { ...state, selectedIds: new Set(), editMode: false, views: { ...views, section: action.id } };
    case 'SET_PLAN_SCALE':
      return action.scale > 0 ? { ...state, views: { ...views, planScale: action.scale } } : state;
    case 'UPDATE_SHEETS':
      return action.persist ? editPart(state, 'sheets', action.sheets, 'Edit sheets') : setPart(state, 'sheets', action.sheets, false);
    case 'UPDATE_VIEW_ANNOTATIONS':
      return action.persist ? editPart(state, 'viewAnnotations', action.layers, 'Edit view annotations') : setPart(state, 'viewAnnotations', action.layers, false);
    case 'SET_NUMBERING': {
      if (!state.project || (action.persist && state.readonly)) return state;
      return {
        ...state, project: { ...state.project, metadata: { ...state.project.metadata, numbering: action.numbering } },
        views: { ...views, metadataSaveSeq: views.metadataSaveSeq + (action.persist ? 1 : 0) },
      };
    }
    case 'UPDATE_METADATA': {
      if (!state.project || (action.persist && state.readonly)) return state;
      const metadata = { ...state.project.metadata };
      for (const [k, v] of Object.entries(action.fields)) {
        const key = k as keyof typeof action.fields;
        if (v && v.trim()) metadata[key] = v.trim(); else delete metadata[key];
      }
      return action.persist ? editPart(state, 'metadata', metadata, 'Edit project information') : setPart(state, 'metadata', metadata, false);
    }
  }
}
