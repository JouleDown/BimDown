/**
 * A project open in the editor's own provider, with the hook that opens
 * documents and writes files (hooks/useProjectSaving.ts), without the rest of
 * the UI. Needs `// @vitest-environment happy-dom`.
 */
import '../elements/registerAll.ts';
import { act, createElement, type Dispatch } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach } from 'vitest';
import type { CanonicalElement } from '../model/elements.ts';
import { parseLayer } from '../model/parse.ts';
import { EditorProvider, useEditorDispatch, useEditorState } from '../state/EditorContext.tsx';
import { initialState } from '../state/editorReducer.ts';
import type { EditorAction, EditorState } from '../state/editorTypes.ts';
import { levelElements } from '../state/levelEdits.ts';
import { useLiveProject } from '../hooks/useLiveProject.ts';
import { useProjectSaving } from '../hooks/useProjectSaving.ts';
import { UnderlayProvider, useUnderlayStore } from '../underlay/UnderlayContext.tsx';
import type { UnderlayStore } from '../underlay/store.ts';
import { DataSourceProvider, useDataSource } from '../utils/DataSourceContext.tsx';
import type { DataSource } from '../utils/dataSource.ts';
import { elementsToGrids } from '../utils/gridBridge.ts';
import { loadGrids, loadProject } from '../utils/loader.ts';
import { saveQueue } from '../utils/saveQueue.ts';
import { memoryDataSource } from './memoryDataSource.ts';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const open = new Set<Root>();
afterEach(async () => {
  for (const root of open) await act(async () => root.unmount());
  open.clear();
});

export class ProjectShell {
  state: EditorState = initialState;
  underlays!: UnderlayStore;
  readonly ds: ReturnType<typeof memoryDataSource>;
  private emit!: Dispatch<EditorAction>;
  private queued!: DataSource;

  private constructor(files: Record<string, string>) {
    this.ds = memoryDataSource(files);
    this.ds.listFiles = async () => Object.keys(files);
  }

  /** `live`: read through this source instead, and followed as in the app (hooks/useLiveProject.ts). */
  static async open(files: Record<string, string>, live?: DataSource): Promise<ProjectShell> {
    const shell = new ProjectShell(files);
    function Probe() {
      shell.state = useEditorState();
      shell.emit = useEditorDispatch();
      shell.queued = useDataSource();
      shell.underlays = useUnderlayStore()!;
      useProjectSaving();
      if (live) useLiveProject('m');
      return null;
    }
    const root = createRoot(document.createElement('div'));
    open.add(root);
    await act(async () => root.render(createElement(DataSourceProvider, { ds: live ?? shell.ds, children: createElement(EditorProvider, { children: createElement(UnderlayProvider, { children: createElement(Probe) }) }) })));
    if (live) while (!shell.state.document) await act(async () => { await new Promise(r => setTimeout(r, 5)); });
    else await shell.dispatch({ type: 'SET_PROJECT', model: 'm', project: await loadProject(shell.ds), grids: await loadGrids(shell.ds), viewMode: '2d' });
    return shell;
  }

  /** Each action by itself, as events come, then everything saved. */
  async dispatch(...actions: EditorAction[]): Promise<EditorState> {
    for (const action of actions) await this.send(action);
    return this.saved();
  }

  /** Actions of one event, with the autosave still to come. */
  async send(...actions: EditorAction[]): Promise<void> {
    await act(async () => { for (const action of actions) this.emit(action); });
  }

  /** Time passes, with what the app does in it. */
  async wait(ms: number): Promise<void> {
    await act(async () => { await new Promise(r => setTimeout(r, ms)); });
  }

  /** Something done to the underlays, then everything saved. */
  async underlay(edit: (store: UnderlayStore) => unknown): Promise<EditorState> {
    await act(async () => { await edit(this.underlays); });
    return this.saved();
  }

  /** What the autosave does a moment after an edit, then every write done. */
  async saved(): Promise<EditorState> {
    const queue = saveQueue(this.queued);
    await act(async () => {
      queue.flushEdits();
      this.underlays.flush();
      while (queue.waiting) await new Promise(r => setTimeout(r));
    });
    return this.state;
  }
}

/** The project as its files read, in the form of `modelOf`. */
export async function modelOnDisk(files: Record<string, string>): Promise<Record<string, unknown>> {
  const ds = memoryDataSource({ ...files });
  return modelOf({ ...initialState, project: await loadProject(ds), grids: await loadGrids(ds) });
}

const round = (_: string, v: unknown) => (typeof v === 'number' ? Math.round(v * 1000) / 1000 + 0 : v);
const num = (v: string) => (v.trim() !== '' && Number.isFinite(Number(v)) ? String(Math.round(Number(v) * 1000) / 1000 + 0) : v);

function plain(el: CanonicalElement): unknown {
  const { start, end, via, position, vertices, startZ, endZ, strokeWidth } = el as unknown as Record<string, unknown>;
  const attrs = Object.fromEntries(Object.entries(el.attrs).filter(([k, v]) => v !== '' && v != null && k !== 'id').map(([k, v]) => [k, num(v)]).sort(([a], [b]) => (a! < b! ? -1 : 1)));
  return { table: el.tableName, start, end, via, position, vertices, startZ, endZ, strokeWidth, attrs };
}

/** Everything a project holds, in a form two states can be compared by. */
export function modelOf(s: EditorState): Record<string, unknown> {
  const p = s.project!;
  const grids = s.document ? elementsToGrids([...s.document.elements.values()]) : s.grids;
  const byId = <T extends { id: string }>(rows: readonly T[]) => Object.fromEntries([...rows].sort((a, b) => (a.id < b.id ? -1 : 1)).map(r => [r.id, r]));
  return JSON.parse(JSON.stringify({
    levels: p.levels,
    elements: Object.fromEntries(p.levels.map(l => [l.id, Object.fromEntries([...levelElements(s, l.id).values()].sort((a, b) => (a.id < b.id ? -1 : 1)).map(el => [el.id, plain(el)]))])),
    global: Object.fromEntries(p.globalLayers.flatMap(l => parseLayer(l)).map(el => [el.id, plain(el)])),
    grids: byId(grids),
    sections: byId(p.sections ?? []), sheets: byId(p.sheets?.sheets ?? []), viewports: byId(p.sheets?.viewports ?? []), systems: byId(p.mepSystems),
    types: byId((p.types?.types ?? []).filter(t => t.id.startsWith('wt-'))),
    name: p.metadata.project_name ?? '',
  }, round));
}
