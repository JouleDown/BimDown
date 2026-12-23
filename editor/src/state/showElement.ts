/** Elements named by their id from outside the canvas (the AI chat): what they are called, and selecting and showing one. */
import { useCallback, useEffect, useRef } from 'react';
import { snapElements } from '../model/globalHosts.ts';
import { toSelectionId } from '../model/ids.ts';
import { placeName } from '../model/displayNames.ts';
import { elementBounds } from '../schedule/quantities.ts';
import type { ProjectData } from '../types.ts';
import { REVEAL_EVENT } from '../utils/fitView.ts';
import { useEditorDispatch, useEditorState } from './EditorContext.tsx';

export interface ElementEntry {
  tableName: string;
  /** Its level; null: it belongs to the whole building */
  levelId: string | null;
  /** Its name or number, as the panels show it; empty when it has neither */
  name: string;
}

/** Every element of the project by id; levels use the same ids for their own. */
export function elementIndex(project: ProjectData | null | undefined): Map<string, ElementEntry[]> {
  const out = new Map<string, ElementEntry[]>();
  const add = (levelId: string | null, layers: { tableName: string; csvRows: Map<string, Record<string, string>> }[]) => {
    for (const l of layers) {
      for (const [id, row] of l.csvRows) {
        const entry = { tableName: l.tableName, levelId, name: row.name ? placeName(row.name) : row.number ?? '' };
        const there = out.get(id);
        if (there) there.push(entry); else out.set(id, [entry]);
      }
    }
  };
  for (const [levelId, floor] of project?.floors ?? []) add(levelId, floor.layers);
  add(null, project?.globalLayers ?? []);
  return out;
}

/** Select an element, opening its level in the plan, and bring it into view. */
export function useShowElement(): (id: string, levelId: string | null) => void {
  const state = useEditorState();
  const dispatch = useEditorDispatch();
  const wanted = useRef<string | null>(null);

  const reveal = useCallback(() => {
    const id = wanted.current;
    if (!id) return;
    const { project, currentLevel, document: doc, viewMode } = state;
    if (viewMode === '3d') {
      wanted.current = null;
      requestAnimationFrame(() => window.dispatchEvent(new Event('zoom-to-selection-3d')));
      return;
    }
    const el = snapElements({ project, currentLevel, document: doc })?.get(id);
    if (!el) return; // its level is still opening
    wanted.current = null;
    const detail = elementBounds(el);
    requestAnimationFrame(() => window.dispatchEvent(new CustomEvent(REVEAL_EVENT, { detail })));
  }, [state]);
  useEffect(reveal, [reveal]);

  return useCallback((id, levelId) => {
    const plan = state.viewMode === '2d';
    if (plan && levelId && levelId !== state.currentLevel) dispatch({ type: 'SET_LEVEL', levelId });
    const selected = toSelectionId(levelId ?? 'global', id);
    dispatch({ type: 'SELECT', ids: [plan && levelId ? id : selected] });
    wanted.current = plan && levelId ? id : selected;
  }, [state.viewMode, state.currentLevel, dispatch]);
}
