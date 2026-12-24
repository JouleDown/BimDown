import { createDocument } from '../model/document.ts';
import { parseLevelLayers } from '../model/globalHosts.ts';
import type { DataSource } from './dataSource.ts';
import { loadGrids, loadProject } from './loader.ts';
import { parseUnderlayCsv, serializeUnderlayCsv } from '../underlay/csv.ts';
import { persistDocument, persistGlobalLayer, persistGrids, persistLevels, persistMepSystems, persistSections, persistSheets, persistTypes } from './persist.ts';

/**
 * The files of `table` (`lv-1/wall`) as the editor writes them when nothing was
 * edited: it leaves out what a type says anyway, rounds, adds what it works
 * out. What a save has otherwise than this is what the user changed.
 */
export async function savedForm(files: ReadonlyMap<string, string>, table: string): Promise<ReadonlyMap<string, string>> {
  const out = new Map<string, string>();
  const ds: DataSource = {
    fetchText: async path => files.get(path) ?? null,
    listFiles: async () => [...files.keys()],
    saveFile: async (path, text) => { out.set(path, text); },
    deleteFile: async () => {},
    resolveUrl: async path => path,
    watchChanges: () => () => {},
  };
  if (table === 'global/underlay') return new Map([[`${table}.csv`, serializeUnderlayCsv(parseUnderlayCsv(files.get(`${table}.csv`) ?? null))]]);
  const project = await loadProject(ds);
  const [folder, name] = table.split('/');
  if (folder !== 'global') {
    const layer = project.floors.get(folder!)?.layers.find(l => l.tableName === name);
    const level = project.levels.find(l => l.id === folder);
    if (layer && level) await persistDocument(createDocument(level.id, parseLevelLayers(project, [layer])), ds, undefined, level.elevation, project.types);
    return out;
  }
  const layer = project.globalLayers.find(l => l.tableName === name);
  const view = project.viewAnnotations?.find(l => l.tableName === name);
  if (name === 'grid') await persistGrids(await loadGrids(ds), ds);
  else if (layer) await persistGlobalLayer(layer, ds, project.types);
  else if (view) await persistGlobalLayer(view, ds);
  else if (name === 'level') await persistLevels(project.levels, ds);
  else if (name === 'mep_system') await persistMepSystems(project.mepSystems ?? [], ds);
  else if (name === 'view') await persistSections(project.sections ?? [], ds);
  else if (name === 'sheet' || name === 'sheet_viewport') { if (project.sheets) await persistSheets(project.sheets, ds); }
  else if (project.types?.fromDisk) await persistTypes(project.types, ds);
  return out;
}
