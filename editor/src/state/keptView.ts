/**
 * How the open model is looked at, as plain data: a host that opens the model
 * again elsewhere (a draft that became a cloud project, after signing in)
 * hands it to that EditorProvider as `startView`.
 */
import { createContext } from 'react';
import type { PlanView } from '../hooks/useCanvasTransform.ts';
import type { View3D } from '../three/SceneContent.tsx';
import type { ViewMode } from './editorTypes.ts';

export interface KeptView {
  mode: ViewMode;
  level: string;
  discipline: string | null;
  plan?: PlanView;
  camera?: View3D;
}

/** What the plan and the 3D view say of themselves while they are on screen. */
export const viewReaders: { shell?: () => Omit<KeptView, 'plan' | 'camera'> | null; plan?: () => PlanView | null; camera?: () => View3D | null } = {};

/** Null when nothing is drawn yet: an empty plan has no view worth keeping. */
export function currentView(): KeptView | null {
  const shell = viewReaders.shell?.();
  if (!shell) return null;
  const plan = viewReaders.plan?.(), camera = viewReaders.camera?.();
  // (whose view it is goes: the model gets another name where it is opened)
  return { ...shell, ...(plan && { plan: { ...plan, project: undefined } }), ...(camera && { camera: { ...camera, model: undefined } }) };
}

export const StartView = createContext<KeptView | null>(null);
