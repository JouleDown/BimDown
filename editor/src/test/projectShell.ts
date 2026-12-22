/**
 * A project open in the reducer with what EditorShell's effects do around it,
 * without React: a level switch saves and syncs the old document and opens the
 * new one, and every kind of edit is written to its files.
 */
import '../elements/registerAll.ts';
import { createDocument } from '../model/document.ts';
import { parseLevelLayers } from '../model/globalHosts.ts';
import type { CanonicalElement } from '../model/elements.ts';
import { rootReducer, unsavedMutationKeys } from '../state/EditorContext.tsx';
import { initialState } from '../state/editorReducer.ts';
import type { EditorAction, EditorState } from '../state/editorTypes.ts';
import { levelElements } from '../state/levelEdits.ts';
import { elementsToGrids, gridsToElements } from '../utils/gridBridge.ts';
import { isLoadedLevels, loadGrids, loadProject } from '../utils/loader.ts';
import {
  persistDocument, persistGlobalLayer, persistGrids, persistLevels, persistMepSystems, persistMetadataFields, persistSections, persistSheets,
  persistTypes, removeLevelFiles, restoreLevelFiles,
} from '../utils/persist.ts';
import { memoryDataSource } from './memoryDataSource.ts';

export class ProjectShell {
  state: EditorState = initialState;
  readonly ds: ReturnType<typeof memoryDataSource>;
  private saved = 0;
  private floorsSaved = 0;
  private readonly removed = new Map<string, Record<string, string>>();

  constructor(files: Record<string, string>) { this.ds = memoryDataSource(files); }

  static async open(files: Record<string, string>): Promise<ProjectShell> {
    const shell = new ProjectShell(files);
    const [project, grids] = await Promise.all([loadProject(shell.ds), loadGrids(shell.ds)]);
    await shell.dispatch({ type: 'SET_PROJECT', model: 'm', project, grids, viewMode: '2d' });
    return shell;
  }

  async dispatch(...actions: EditorAction[]): Promise<EditorState> {
    for (const action of actions) {
      const prev = this.state;
      this.state = rootReducer(prev, action);
      await this.effects(prev);
    }
    return this.state;
  }

  private async save(s: EditorState): Promise<void> {
    const doc = s.document;
    const { keys, version } = unsavedMutationKeys(s, this.saved);
    this.saved = version;
    if (!doc || keys.size === 0) return;
    await persistDocument(doc, this.ds, keys, s.project?.levels.find(l => l.id === doc.levelId)?.elevation ?? 0, s.project?.types);
    if (keys.has('reference/grid')) {
      const grids = elementsToGrids([...doc.elements.values()]);
      await persistGrids(grids, this.ds);
      this.state = rootReducer(this.state, { type: 'UPDATE_GRIDS', grids });
    }
    for (const key of keys) {
      const gl = key.startsWith('__global__/') && s.project?.globalLayers.find(l => l.tableName === key.slice('__global__/'.length));
      if (gl) await persistGlobalLayer(gl, this.ds, s.project?.types);
    }
  }

  private async effects(prev: EditorState): Promise<void> {
    const s = this.state;
    const { project } = s;
    if (project && s.currentLevel && s.document?.levelId !== s.currentLevel) {
      const left = s.documentVersion > 0 && s.document;
      const grids = left ? elementsToGrids([...left.elements.values()]) : s.grids;
      this.state = rootReducer(s, { type: 'SYNC_DOCUMENT' });
      await this.save(s);
      this.saved = 0;
      this.state = rootReducer(this.state, { type: 'INIT_DOCUMENT', document: createDocument(s.currentLevel, [
        ...parseLevelLayers(project, project.floors.get(s.currentLevel)?.layers ?? []), ...gridsToElements(grids),
      ]) });
    } else await this.save(s);
    const was = prev.project;
    if (!project || !was) return;
    if (project.levels !== was.levels && !isLoadedLevels(project.levels)) {
      await persistLevels(project.levels, this.ds);
      const files = () => { this.ds.listFiles = async () => Object.keys(this.ds.files); };
      files();
      for (const { id } of was.levels) if (!project.levels.some(l => l.id === id)) this.removed.set(id, await removeLevelFiles(this.ds, id));
      for (const { id } of project.levels) {
        if (was.levels.some(l => l.id === id)) continue;
        await restoreLevelFiles(this.ds, this.removed.get(id) ?? {});
        this.removed.delete(id);
      }
    }
    const writes = (s.floorWrites?.writes ?? []).filter(w => w.seq > this.floorsSaved);
    this.floorsSaved = s.floorWrites?.seq ?? 0;
    for (const { levelId, keys } of writes) {
      const level = project.levels.find(l => l.id === levelId);
      if (!level || s.document?.levelId === levelId) continue;
      const doc = createDocument(levelId, parseLevelLayers(project, project.floors.get(levelId)?.layers ?? []));
      await persistDocument(doc, this.ds, new Set(keys), level.elevation, project.types);
    }
    if (project.types !== was.types && project.types?.saved && !project.types.fromDisk) await persistTypes(project.types, this.ds, was.types?.saved ? was.types : undefined);
    const v = s.views, w = prev.views;
    if (v.sectionsSaveSeq !== w.sectionsSaveSeq) await persistSections(project.sections ?? [], this.ds);
    if (v.sheetsSaveSeq !== w.sheetsSaveSeq) await persistSheets(project.sheets!, this.ds);
    if (v.mepSystemsSaveSeq !== w.mepSystemsSaveSeq) await persistMepSystems(project.mepSystems, this.ds);
    if (v.metadataSaveSeq !== w.metadataSaveSeq) {
      const { project_name = '', project_number = '', client = '', address = '' } = project.metadata;
      await persistMetadataFields({ project_name, project_number, client, address }, this.ds, project.metadata.numbering ?? {});
    }
  }
}

const round = (_: string, v: unknown) => (typeof v === 'number' ? Math.round(v * 1000) / 1000 + 0 : v);
const num = (v: string) => (v.trim() !== '' && Number.isFinite(Number(v)) ? String(Math.round(Number(v) * 1000) / 1000 + 0) : v);

function plain(el: CanonicalElement): unknown {
  const { start, end, position, vertices, startZ, endZ, strokeWidth } = el as unknown as Record<string, unknown>;
  const attrs = Object.fromEntries(Object.entries(el.attrs).filter(([k, v]) => v !== '' && v != null && k !== 'id').map(([k, v]) => [k, num(v)]).sort(([a], [b]) => (a! < b! ? -1 : 1)));
  return { table: el.tableName, start, end, position, vertices, startZ, endZ, strokeWidth, attrs };
}

/** Everything a project holds, in a form two states can be compared by. */
export function modelOf(s: EditorState): Record<string, unknown> {
  const p = s.project!;
  const grids = s.document ? elementsToGrids([...s.document.elements.values()]) : s.grids;
  const byId = <T extends { id: string }>(rows: readonly T[]) => Object.fromEntries([...rows].sort((a, b) => (a.id < b.id ? -1 : 1)).map(r => [r.id, r]));
  return JSON.parse(JSON.stringify({
    levels: p.levels,
    elements: Object.fromEntries(p.levels.map(l => [l.id, Object.fromEntries([...levelElements(s, l.id).values()].sort((a, b) => (a.id < b.id ? -1 : 1)).map(el => [el.id, plain(el)]))])),
    grids: byId(grids),
    sections: byId(p.sections ?? []), sheets: byId(p.sheets?.sheets ?? []), viewports: byId(p.sheets?.viewports ?? []), systems: byId(p.mepSystems),
    types: byId((p.types?.types ?? []).filter(t => t.id.startsWith('wt-'))),
    name: p.metadata.project_name ?? '',
  }, round));
}
