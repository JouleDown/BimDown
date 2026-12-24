import type { DocumentState } from '../model/document.ts';
import type { Level, GridData, SystemDef } from '../types.ts';
import { groupByLayer, serializeToGeoJson, serializeToCsv, isCsvOnlyTable } from '../model/serialize.ts';
import type { DataSource } from './dataSource.ts';
import { saveQueue, type SaveQueue } from './saveQueue.ts';
import type { CanonicalElement } from '../model/elements.ts';
import { pointInLoop } from '../geometry/pickBoundary.ts';
import { allTableNames } from '../model/tableRegistry.ts';
import { serializeTypeFiles, type TypeCatalog } from '../model/types/catalog.ts';
import { sectionsToCsv, VIEW_CSV_PATH } from '../views/sectionsIO.ts';
import type { SectionDef } from '../views/viewTypes.ts';
import { sheetsToCsv, viewportsToCsv, SHEET_CSV_PATH, VIEWPORT_CSV_PATH } from '../sheets/sheetsIO.ts';
import type { SheetSet } from '../sheets/sheetTypes.ts';

const EMPTY_FEATURE_COLLECTION = '{\n  "type": "FeatureCollection",\n  "features": []\n}\n';

/**
 * Persist document state via the data source.
 */
export async function persistDocument(
  doc: DocumentState,
  ds: DataSource,
  changedKeys?: Set<string>,
  /** Elevation of `doc.levelId`: spatial Z is written back as absolute (spec §4.2). */
  elevation = 0,
  /** Project types: values equal to an element's type are written empty. */
  types?: TypeCatalog,
): Promise<void> {
  const elements = Array.from(doc.elements.values()).filter(e => e.tableName !== 'grid');
  const groups = groupByLayer(elements);

  const keysToProcess = changedKeys ? new Set([...groups.keys(), ...changedKeys]) : new Set(groups.keys());

  const saves: Promise<void>[] = [];

  for (const key of keysToProcess) {
    if (changedKeys && !changedKeys.has(key)) continue;
    if (key.startsWith('__global__/')) continue; // persistGlobalLayer writes those, not this level

    const groupElements = groups.get(key) || [];
    const [, tableName] = key.split('/');
    const levelId = doc.levelId;

    // A layer whose last element was deleted (or a wall-opening layer with no
    // slab openings): remove its files (an empty CSV would fail validation)
    // when the data source can delete; otherwise geometry becomes an empty
    // FeatureCollection, never a 0-byte file.
    const write = (path: string, content: string) => {
      if (content !== '') return ds.saveFile(path, content);
      if (ds.deleteFile) return ds.deleteFile(path);
      return ds.saveFile(path, path.endsWith('.geojson') ? EMPTY_FEATURE_COLLECTION : content);
    };

    if (!isCsvOnlyTable(tableName)) {
      const geomPath = `${levelId}/${tableName}.geojson`;
      const geomContent = serializeToGeoJson(groupElements, elevation);
      saves.push(write(geomPath, geomContent));
    }

    if (tableName === 'space') saves.push(syncOutlines(`${levelId}/space.geojson`, groupElements, ds));

    const csvPath = `${levelId}/${tableName}.csv`;
    const csvContent = serializeToCsv(groupElements, tableName, types);
    saves.push(write(csvPath, csvContent));
  }

  await Promise.all(saves);
}

interface OutlineFile { features?: { properties?: { id?: string }; geometry?: { coordinates?: number[][][] } }[] }
/** Outlines of rooms deleted here, by file, for the room an undo brings back; and the file they were in. */
const droppedOutlines = new WeakMap<SaveQueue, Map<string, { file: OutlineFile; byId: Map<string, NonNullable<OutlineFile['features']>[number]> }>>();

/** Room outlines are written by `bimdown build`, not here: those of deleted rooms go with their rows, and come back with them. */
function syncOutlines(path: string, rooms: readonly CanonicalElement[], ds: DataSource): Promise<void> {
  const queue = saveQueue(ds);
  return queue.run(async () => {
    const files = droppedOutlines.get(queue) ?? new Map();
    droppedOutlines.set(queue, files);
    const text = await ds.fetchText(path);
    let fc: OutlineFile;
    try { fc = JSON.parse(text || '{}'); } catch { return; }
    const dropped = files.get(path) ?? { file: fc, byId: new Map() };
    const now = fc.features ?? [], ids = new Set(rooms.map(r => r.id)), have = new Set(now.map(f => f.properties?.id));
    const left = now.filter(f => ids.has(f.properties?.id ?? ''));
    // (another room may have taken the id since: only an outline around the room is its own)
    const back = rooms.flatMap(r => {
      const f = have.has(r.id) ? undefined : dropped.byId.get(r.id);
      const ring = f?.geometry?.coordinates?.[0]?.map(([x, y]: number[]) => ({ x: x!, y: y! }));
      return ring && r.geometry === 'point' && pointInLoop(r.position, ring) ? [f!] : [];
    });
    // (once back, an outline is the build's again: it may drop it)
    const settled = rooms.filter(r => have.has(r.id) || back.some(f => f.properties?.id === r.id));
    const forget = () => { for (const r of settled) dropped.byId.delete(r.id); };
    if (left.length === now.length && back.length === 0) return forget();
    if (fc.features) dropped.file = fc;
    for (const f of now) if (!left.includes(f) && f.properties?.id) dropped.byId.set(f.properties.id, f);
    files.set(path, dropped);
    const features = [...left, ...back];
    if (features.length === 0 && ds.deleteFile) await ds.deleteFile(path);
    else await ds.saveFile(path, JSON.stringify({ ...dropped.file, features }));
    forget();
  });
}

/**
 * Delete every file under `{levelId}/` and return their contents (path →
 * text), so undoing the level removal can put them back verbatim. Without
 * `listFiles` the known table files are probed. No-op without `deleteFile`.
 */
export async function removeLevelFiles(ds: DataSource, levelId: string): Promise<Record<string, string>> {
  const snapshot: Record<string, string> = {};
  if (!ds.deleteFile) return snapshot;
  const prefix = `${levelId}/`;
  const paths = ds.listFiles
    ? (await ds.listFiles()).filter(p => p.startsWith(prefix))
    : allTableNames().flatMap(t => [`${prefix}${t}.csv`, `${prefix}${t}.geojson`]);
  await Promise.all(paths.map(async path => {
    const text = await ds.fetchText(path);
    if (text == null) return;
    snapshot[path] = text;
    await ds.deleteFile!(path);
  }));
  return snapshot;
}

/** Write back files captured by `removeLevelFiles`. */
export async function restoreLevelFiles(ds: DataSource, snapshot: Record<string, string>): Promise<void> {
  await Promise.all(Object.entries(snapshot).map(([path, text]) => ds.saveFile(path, text)));
}

export async function persistLevels(levels: Level[], ds: DataSource): Promise<void> {
  const header = 'id,number,name,elevation';
  const rows = levels.map(l => `${l.id},${l.number},${csvEscape(l.name)},${l.elevation}`);
  await ds.saveFile('global/level.csv', [header, ...rows].join('\n') + '\n');
}

/**
 * Persist a global layer (cross-level elements) to global/{tableName}.geojson + .csv.
 */
export async function persistGlobalLayer(
  layer: { tableName: string; geojsonContent: string; csvRows: Map<string, Record<string, string>> },
  ds: DataSource,
  types?: TypeCatalog,
): Promise<void> {
  if (layer.csvRows.size === 0 && ds.deleteFile) {
    await Promise.all(['csv', 'geojson'].map(ext => ds.deleteFile!(`global/${layer.tableName}.${ext}`)));
    return;
  }
  const elements = parseLayerToElements(layer);
  const saves: Promise<void>[] = [];

  if (!isCsvOnlyTable(layer.tableName)) {
    saves.push(ds.saveFile(`global/${layer.tableName}.geojson`, layer.geojsonContent));
  }

  const csvContent = serializeToCsv(elements, layer.tableName, types);
  saves.push(ds.saveFile(`global/${layer.tableName}.csv`, csvContent));

  await Promise.all(saves);
}

/** Reconstruct minimal CanonicalElements from LayerData for CSV serialization. */
function parseLayerToElements(layer: { tableName: string; csvRows: Map<string, Record<string, string>> }) {
  const elements: Array<{ id: string; tableName: string; discipline: string; attrs: Record<string, string> }> = [];
  for (const [id, attrs] of layer.csvRows) {
    elements.push({ id, tableName: layer.tableName, discipline: '', attrs });
  }
  return elements as import('../model/elements.ts').CanonicalElement[];
}

export async function persistGrids(grids: GridData[], ds: DataSource): Promise<void> {
  const pinned = grids.some(g => g.pinned);
  const header = 'id,number,start_x,start_y,end_x,end_y' + (pinned ? ',pinned' : '');
  // Model precision (as the GeoJSON layers): an arrayed axis is 25.2, not 25.200000000000003
  const r = (n: number) => Number(n.toFixed(3));
  const rows = grids.map(g => `${g.id},${g.number},${r(g.x1)},${r(g.y1)},${r(g.x2)},${r(g.y2)}` + (pinned ? `,${g.pinned ? 'true' : ''}` : ''));
  await ds.saveFile('global/grid.csv', [header, ...rows].join('\n') + '\n');
}

/** Write the project-level MEP system list back to global/mep_system.csv.
 *  Mirrors the column order used by loadMepSystems() so the round-trip is
 *  loss-free. */
export async function persistMepSystems(systems: SystemDef[], ds: DataSource): Promise<void> {
  const header = 'id,system_type,name,color,discipline';
  const rows = systems.map(s => [
    s.id,
    s.system_type,
    csvEscape(s.name),
    s.color,
    s.discipline,
  ].join(','));
  await ds.saveFile('global/mep_system.csv', [header, ...rows].join('\n') + '\n');
}

/** Write the type files (global/*_type.csv + type_layer.csv): all of them, or those that differ from `before`. */
export async function persistTypes(types: TypeCatalog, ds: DataSource, before?: TypeCatalog): Promise<void> {
  const old = before ? serializeTypeFiles(before) : {};
  await Promise.all(Object.entries(serializeTypeFiles(types)).map(([path, content]) => (content === old[path] ? undefined : ds.saveFile(path, content))));
}

/** Write the saved section views back to global/view.csv. */
export async function persistSections(sections: SectionDef[], ds: DataSource): Promise<void> {
  await ds.saveFile(VIEW_CSV_PATH, sectionsToCsv(sections));
}

function csvEscape(value: string): string {
  if (value.includes(',') || value.includes('"') || value.includes('\n')) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

/** Write sheets (global/sheet.csv) and their viewports (global/sheet_viewport.csv). */
export async function persistSheets(set: SheetSet, ds: DataSource): Promise<void> {
  await Promise.all([
    ds.saveFile(SHEET_CSV_PATH, sheetsToCsv(set.sheets)),
    ds.saveFile(VIEWPORT_CSV_PATH, viewportsToCsv(set.viewports)),
  ]);
}

/** Change project_metadata.json on what it holds when written; other keys are kept. */
function updateMetadata(ds: DataSource, change: (meta: Record<string, unknown>) => void): Promise<void> {
  return saveQueue(ds).update('project_metadata.json', text => {
    let meta: Record<string, unknown> = { format_version: '3.0', units: 'm' };
    if (text) {
      try {
        const parsed = JSON.parse(text);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) meta = parsed;
      } catch { /* rewrite a broken file with defaults */ }
    }
    const before = JSON.stringify(meta);
    change(meta);
    return text && JSON.stringify(meta) === before ? text : JSON.stringify(meta, null, 2) + '\n';
  });
}

const METADATA_FIELDS = ['project_name', 'project_number', 'client', 'address'] as const;
type MetadataEdit = Partial<Record<(typeof METADATA_FIELDS)[number], string>> & { numbering?: Record<string, string> };

/** Title-block fields and numbering of project_metadata.json: those that `after` has otherwise than `before` (empty value = field removed); the rest is kept. */
export async function persistMetadata(before: MetadataEdit | undefined, after: MetadataEdit, ds: DataSource): Promise<void> {
  const clean = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
  const changes = (a: Record<string, unknown>, b: Record<string, unknown>) =>
    [...new Set([...Object.keys(a), ...Object.keys(b)])].filter(k => clean(a[k]) !== clean(b[k])).map(k => ({ k, was: clean(a[k]), now: clean(b[k]) }));
  const pick = (m: MetadataEdit = {}) => Object.fromEntries(METADATA_FIELDS.map(k => [k, m[k]]));
  const fields = changes(pick(before), pick(after)), numbering = changes(before?.numbering ?? {}, after.numbering ?? {});
  if (!fields.length && !numbering.length) return;
  const queue = saveQueue(ds);
  const told = new Set<string>();
  const apply = (to: Record<string, unknown>, list: typeof fields) => {
    for (const { k, was, now } of list) {
      const there = clean(to[k]);
      if (there !== was && there !== now && !told.has(k)) { told.add(k); queue.onClash('project_metadata', [{ id: k, how: 'changed', fields: [] }]); }
      if (now) to[k] = now; else delete to[k];
    }
  };
  await updateMetadata(ds, meta => {
    apply(meta, fields);
    if (!numbering.length) return;
    const n = { ...(meta.numbering as Record<string, string> | undefined) };
    apply(n, numbering);
    if (Object.keys(n).length > 0) meta.numbering = n; else delete meta.numbering;
  });
}

/**
 * Write `spatial_z: "absolute"` into project_metadata.json, keeping every other
 * key. Only call it for projects whose files are known to be spec-absolute
 * (ProjectData.spatialZMarkable) — never on unmigrated legacy projects.
 */
export async function stampSpatialZMarker(ds: DataSource): Promise<void> {
  await updateMetadata(ds, meta => { meta.spatial_z = 'absolute'; });
}
