import { createContext, useContext } from 'react';
import { useEditorState } from './EditorContext.tsx';

/** What the host app calls the project while its own metadata has no name. */
export const HostProjectName = createContext<string | undefined>(undefined);

/** The project's name for file names: the one it was given, else the host app's. */
export function useProjectName(): string {
  const { project, modelName } = useEditorState();
  const host = useContext(HostProjectName);
  return project?.metadata.project_name || host || modelName || 'project';
}
