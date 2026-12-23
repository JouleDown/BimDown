import { createContext, useContext } from 'react';
import { placeName } from '../model/displayNames.ts';
import { useEditorState } from './EditorContext.tsx';

/** What the host app calls the project while its own metadata has no name. */
export const HostProjectName = createContext<string | undefined>(undefined);

/** The project's name as people know it: the one it was given, else the host app's; '' when it has none. */
export function useProjectTitle(): string {
  const { project } = useEditorState();
  const host = useContext(HostProjectName);
  return placeName(project?.metadata.project_name ?? '') || host || '';
}

/** The project's name for file names: the one it was given, else the host app's. */
export function useProjectName(): string {
  const { modelName } = useEditorState();
  return useProjectTitle() || modelName || 'project';
}

/** What the title block says about the project, with its labels. */
export const PROJECT_FIELDS = [
  ['project_name', 'sheets.projectName'], ['project_number', 'sheets.projectNumber'], ['client', 'sheets.client'], ['address', 'sheets.address'],
] as const;
