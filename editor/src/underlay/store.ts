// Underlay state outside the editor reducer: the rows of global/underlay.csv,
// decoded assets (image URLs, rendered PDF pages, parsed DXF), the selected
// underlay and the active place/calibrate/rotate interaction. Every committed
// change is written back through the DataSource.

import type { Point } from '../model/elements.ts';
import type { DataSource } from '../utils/dataSource.ts';
import { fetchBinaryFile } from '../utils/dataSource.ts';
import { saveQueue } from '../utils/saveQueue.ts';
import type { ProjectUnit } from '../types.ts';
import type { UnderlayEdit } from '../model/history.ts';
import { applyChange } from '../model/rebase.ts';
import type { TypedInput } from '../state/editorTypes.ts';
import type { ExternalSnapTarget } from '../utils/snap.ts';
import { IMAGE_MIME, MAX_UNDERLAY_BYTES, UNDERLAY_CSV, underlayKind, type Underlay, type UnderlayKind } from './types.ts';
import { nextUnderlayId, parseUnderlayCsv, serializeUnderlayCsv, underlayFileName } from './csv.ts';
import { calibrate, localToWorld, moveBy, placeInView, rotateAbout, sweepDeg, worldBounds, type Bounds, type Placement } from './transform.ts';
import type { DxfDrawing } from './dxf.ts';
import { dxfUnitToMeters } from './dxfUnits.ts';
import { SegmentIndex } from './snapIndex.ts';

export type AssetState =
  | { status: 'loading' }
  | { status: 'error'; message: string; missing?: boolean }
  | { status: 'ready'; kind: 'image' | 'pdf'; url: string; width: number; height: number; pageCount?: number }
  | { status: 'ready'; kind: 'dxf'; drawing: DxfDrawing };

export type UnderlayMode =
  | { kind: 'calibrate'; id: string; points: Point[] }
  | { kind: 'move'; id: string; base: Point | null }
  | { kind: 'rotate'; id: string; center: Point | null; ref: Point | null };

export interface PendingCalibration { id: string; p1: Point; p2: Point }

export interface UnderlaySnapshot {
  underlays: readonly Underlay[];
  /** Keyed by assetKey(underlay) */
  assets: ReadonlyMap<string, AssetState>;
  selectedId: string | null;
  mode: UnderlayMode | null;
  cursor: Point | null;
  calibration: PendingCalibration | null;
  importing: boolean;
  /** Distance / angle typed for the running move (Revit's listening dimension). */
  typed?: TypedInput;
}

export type ImportError = 'unsupported' | 'too_large' | 'read_only' | 'damaged' | 'other_kind' | 'failed';

export class UnderlayImportError extends Error {
  readonly reason: ImportError;
  constructor(reason: ImportError, detail?: string) {
    super(detail ?? reason);
    this.reason = reason;
  }
}

/** Image/PDF assets are per page; DXF and images per file. */
export function assetKey(u: Pick<Underlay, 'file' | 'page'>): string {
  return underlayKind(u.file) === 'pdf' ? `${u.file}#${u.page}` : u.file;
}

// global/underlay.csv written by someone else (an AI agent, another tab):
// useLiveProject reports it here and every mounted store reloads.
const csvListeners = new Set<() => void>();

export function notifyUnderlayCsvChanged(): void {
  for (const fn of csvListeners) fn();
}

export function onUnderlayCsvChanged(fn: () => void): () => void {
  csvListeners.add(fn);
  return () => csvListeners.delete(fn);
}

const UNIT_TO_M: Record<ProjectUnit, number> = { m: 1, mm: 0.001, ft: 0.3048, in: 0.0254 };
const PERSIST_DELAY_MS = 250;

/** Local-coordinate bounds of a ready asset (raster: bottom-left origin). */
export function localBounds(asset: AssetState): Bounds | null {
  if (asset.status !== 'ready') return null;
  if (asset.kind === 'dxf') return asset.drawing.bounds;
  return { minX: 0, minY: 0, maxX: asset.width, maxY: asset.height };
}

/** Whether a drawing's own coordinates put it with the model (50 m of play), or near the origin (1 km) of an empty plan. */
function isNear(b: Bounds, content: Bounds | null, perMetre: number): boolean {
  const c = content ?? { minX: 0, minY: 0, maxX: 0, maxY: 0 };
  const play = (content ? 50 : 1000) * perMetre;
  return b.minX <= c.maxX + play && b.maxX >= c.minX - play && b.minY <= c.maxY + play && b.maxY >= c.minY - play;
}

async function imageSize(url: string): Promise<{ width: number; height: number }> {
  const img = new Image();
  img.src = url;
  await img.decode();
  return { width: img.naturalWidth, height: img.naturalHeight };
}

export class UnderlayStore {
  private ds: DataSource;
  private readonly isReadonly: boolean;
  private snap: UnderlaySnapshot = {
    underlays: [], assets: new Map(), selectedId: null, mode: null, cursor: null, calibration: null, importing: false,
  };
  private readonly listeners = new Set<() => void>();
  private readonly bytes = new Map<string, ArrayBuffer>(); // PDF sources, to render other pages
  private readonly indexes = new Map<string, { sig: string; index: SegmentIndex | null }>();
  private persistTimer: ReturnType<typeof setTimeout> | null = null;
  private loadToken = 0;
  private disposed = false;
  /** Mounted providers using this store (see UnderlayProvider). */
  private attached = 0;
  levelId = '';
  private unit: ProjectUnit = 'm';
  /** Visible plan rectangle, supplied by the 2D canvas (for placing imports). */
  private viewport: (() => Bounds | null) | null = null;
  /** Extent of what is drawn on the plan; null when it is empty. */
  private content: (() => Bounds | null) | null = null;
  /** Zoom to fit on the 2D canvas (after a rescale). */
  private fitView: (() => void) | null = null;
  private onEdit: ((edit: UnderlayEdit, mergeKey?: string) => void) | null = null;
  /** Gone with their level: they come back with it. */
  private readonly pruned = new Map<string, Underlay>();
  /** Rows and files deleted this session, for undo; their ids and names stay taken. */
  private readonly deletedRows = new Map<string, Underlay>();
  private readonly deletedFiles = new Map<string, ArrayBuffer>();
  private fileOps: Promise<void> = Promise.resolve();

  constructor(ds: DataSource, isReadonly = false) {
    this.ds = ds;
    this.isReadonly = isReadonly;
  }

  // ── subscription ──

  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };

  getSnapshot = (): UnderlaySnapshot => this.snap;

  private set(patch: Partial<UnderlaySnapshot>) {
    this.snap = { ...this.snap, ...patch };
    for (const fn of this.listeners) fn();
  }

  get canEdit(): boolean {
    return !this.isReadonly && typeof this.ds.saveBinary === 'function';
  }

  setUnit(unit: ProjectUnit) {
    this.unit = unit;
  }

  setViewport(fn: (() => Bounds | null) | null, fitView: (() => void) | null = null, content: (() => Bounds | null) | null = null) {
    this.viewport = fn;
    this.content = content;
    this.fitView = fitView;
  }

  /** Told of every import, change and delete, to record an undo step. */
  setOnEdit(fn: ((edit: UnderlayEdit, mergeKey?: string) => void) | null) {
    this.onEdit = fn;
  }

  /** Plan extent of the current level's visible underlays (Zoom to Fit). */
  visibleBounds(): Bounds | null {
    let out: Bounds | null = null;
    for (const u of this.snap.underlays) {
      const asset = u.levelId === this.levelId && u.visible ? this.snap.assets.get(assetKey(u)) : undefined;
      const local = asset && localBounds(asset);
      if (!local) continue;
      const b = worldBounds(u, local);
      out = out ? {
        minX: Math.min(out.minX, b.minX), minY: Math.min(out.minY, b.minY),
        maxX: Math.max(out.maxX, b.maxX), maxY: Math.max(out.maxY, b.maxY),
      } : b;
    }
    return out;
  }

  /** A provider mounted with this store. */
  attach() {
    this.attached++;
  }

  /** A provider unmounted; dispose unless re-attached right away (StrictMode re-runs effects). */
  detach() {
    this.flush();
    this.attached--;
    setTimeout(() => { if (this.attached === 0) this.dispose(); }, 0);
  }

  dispose() {
    this.disposed = true;
    this.flush();
    for (const a of this.snap.assets.values()) {
      if (a.status === 'ready' && a.kind !== 'dxf') URL.revokeObjectURL(a.url);
    }
    this.listeners.clear();
  }

  // ── loading ──

  async load(): Promise<void> {
    const token = ++this.loadToken;
    this.flush(); // an edit not written yet is part of what is read
    const shown = this.snap.underlays;
    let text: string | null;
    // Unreadable is not empty: keep what is shown
    try { text = await this.ds.fetchText(UNDERLAY_CSV); } catch { return; }
    if (token !== this.loadToken || this.disposed) return;
    if (this.snap.underlays !== shown) return this.load(); // edited meanwhile
    const underlays = parseUnderlayCsv(text);
    const selectedId = underlays.some(u => u.id === this.snap.selectedId) ? this.snap.selectedId : null;
    this.set({ underlays, selectedId });
    this.ensureAssets();
  }

  setLevel(levelId: string) {
    if (levelId === this.levelId) return;
    this.levelId = levelId;
    if (this.snap.mode) this.cancelMode();
    const sel = this.snap.underlays.find(u => u.id === this.snap.selectedId);
    if (sel && sel.levelId !== levelId) this.set({ selectedId: null });
    this.ensureAssets();
  }

  /** Underlays whose level was deleted go with it; with an undone delete they come back. */
  pruneLevels(levelIds: ReadonlySet<string>) {
    if (this.isReadonly || levelIds.size === 0) return;
    const gone = this.snap.underlays.filter(u => !levelIds.has(u.levelId));
    for (const u of gone) { this.drop(u.id); this.pruned.set(u.id, u); }
    for (const u of this.pruned.values()) if (levelIds.has(u.levelId)) { this.pruned.delete(u.id); this.restore(u); }
  }

  /** Load assets for the current level's underlays (lazily, once). */
  private ensureAssets() {
    for (const u of this.snap.underlays) {
      if (u.levelId !== this.levelId) continue;
      const key = assetKey(u);
      if (this.snap.assets.has(key)) continue;
      void this.loadAsset(u);
    }
  }

  private setAsset(key: string, state: AssetState) {
    const assets = new Map(this.snap.assets);
    const prev = assets.get(key);
    if (prev?.status === 'ready' && prev.kind !== 'dxf' && (state.status !== 'ready' || state.kind === 'dxf' || state.url !== prev.url)) {
      URL.revokeObjectURL(prev.url);
    }
    assets.set(key, state);
    this.set({ assets });
  }

  private async loadAsset(u: Underlay, preloaded?: ArrayBuffer): Promise<AssetState> {
    const key = assetKey(u);
    this.setAsset(key, { status: 'loading' });
    let state: AssetState;
    try {
      const data = preloaded ?? this.bytes.get(u.file) ?? await fetchBinaryFile(this.ds, u.file);
      state = data ? await this.decode(u, data)
        : { status: 'error', message: 'File not found', missing: await this.isMissing(u.file) };
    } catch (e) {
      state = { status: 'error', message: (e as Error)?.message || 'Could not read the file' };
    }
    if (!this.disposed) this.setAsset(key, state);
    return state;
  }

  /** Not in the project, as opposed to a read that failed (offline). */
  private async isMissing(file: string): Promise<boolean> {
    try { return !(await this.ds.listFiles?.() ?? [file]).includes(file); } catch { return false; }
  }

  private async decode(u: Pick<Underlay, 'file' | 'page'>, data: ArrayBuffer): Promise<AssetState> {
    const kind = underlayKind(u.file);
    if (kind === 'dxf') {
      const { decodeDxf, parseDxf } = await import('./dxf.ts');
      return { status: 'ready', kind, drawing: parseDxf(decodeDxf(data)) };
    }
    if (kind === 'pdf') {
      this.bytes.set(u.file, data);
      const { renderPdfPage } = await import('./pdf.ts');
      const page = await renderPdfPage(data, u.page);
      return { status: 'ready', kind, url: page.url, width: page.width, height: page.height, pageCount: page.pageCount };
    }
    if (kind === 'image') {
      const ext = u.file.slice(u.file.lastIndexOf('.')).toLowerCase();
      const url = URL.createObjectURL(new Blob([data], { type: IMAGE_MIME[ext] ?? 'image/png' }));
      try {
        const { width, height } = await imageSize(url);
        return { status: 'ready', kind, url, width, height };
      } catch (e) {
        URL.revokeObjectURL(url);
        throw e;
      }
    }
    throw new Error('Unsupported underlay type');
  }

  // ── persistence ──

  private schedulePersist() {
    if (this.isReadonly) return;
    if (this.persistTimer) clearTimeout(this.persistTimer);
    this.persistTimer = setTimeout(() => this.flush(), PERSIST_DELAY_MS);
  }

  /** Write global/underlay.csv now if a change is pending. */
  flush() {
    if (!this.persistTimer) return;
    clearTimeout(this.persistTimer);
    this.persistTimer = null;
    void this.writeCsv();
  }

  private async writeCsv() {
    const list = this.snap.underlays;
    try {
      if (list.length === 0 && this.ds.deleteFile) await this.ds.deleteFile(UNDERLAY_CSV);
      else await this.ds.saveFile(UNDERLAY_CSV, serializeUnderlayCsv(list));
    } catch (err) {
      console.error('Persist underlays failed:', err);
    }
  }

  // ── import ──

  async importFile(file: File): Promise<Underlay> {
    if (!this.canEdit) throw new UnderlayImportError('read_only');
    const kind = underlayKind(file.name);
    if (!kind) throw new UnderlayImportError('unsupported');
    if (file.size > MAX_UNDERLAY_BYTES) throw new UnderlayImportError('too_large');
    if (!this.levelId) throw new UnderlayImportError('failed', 'No level');
    this.set({ importing: true });
    try {
      const data = await file.arrayBuffer();
      const known = [...this.snap.underlays, ...this.deletedRows.values()];
      const taken = new Set(known.map(u => u.file));
      const path = underlayFileName(file.name, taken);
      const draft = { file: path, page: 1 };
      let asset: AssetState;
      try {
        asset = await this.decode(draft, data);
      } catch (e) {
        throw new UnderlayImportError('damaged', (e as Error)?.message);
      }
      const placement = this.initialPlacement(kind, asset);
      await this.ds.saveBinary!(path, data);
      const u: Underlay = {
        id: nextUnderlayId(known),
        name: file.name.replace(/\.[^.]+$/, ''),
        levelId: this.levelId,
        file: path,
        page: 1,
        ...placement,
        opacity: kind === 'dxf' ? 0.8 : 0.5,
        visible: true,
        locked: false,
        hiddenLayers: asset.status === 'ready' && asset.kind === 'dxf'
          ? asset.drawing.layers.filter(l => l.offInFile).map(l => l.name)
          : [],
      };
      this.setAsset(assetKey(u), asset);
      this.set({ underlays: [...this.snap.underlays, u], selectedId: u.id });
      if (kind === 'dxf' && !this.inView(u, asset)) this.fitView?.();
      await this.writeCsv();
      this.onEdit?.({ before: null, after: u });
      return u;
    } finally {
      this.set({ importing: false });
    }
  }

  /** Put a file back that the project lost (or that can't be read): the drawing keeps its place, scale and settings. */
  async replaceFile(id: string, file: File): Promise<void> {
    const u = this.snap.underlays.find(x => x.id === id);
    if (!u || !this.canEdit) throw new UnderlayImportError('read_only');
    const kind = underlayKind(file.name);
    if (!kind || kind !== underlayKind(u.file)) throw new UnderlayImportError('other_kind');
    if (file.size > MAX_UNDERLAY_BYTES) throw new UnderlayImportError('too_large');
    this.set({ importing: true });
    try {
      const data = await file.arrayBuffer();
      const ext = (name: string) => name.slice(name.lastIndexOf('.')).toLowerCase();
      // Under the name the project knows, unless the format changed (.png, now a .jpg)
      const path = ext(file.name) === ext(u.file) ? u.file
        : underlayFileName(file.name, new Set([...this.snap.underlays, ...this.deletedRows.values()].map(x => x.file)));
      const row = { ...u, file: path };
      const kept = this.bytes.get(path);
      let asset: AssetState;
      try {
        asset = await this.decode(row, data);
      } catch (e) {
        if (kept) this.bytes.set(path, kept); else this.bytes.delete(path);
        throw new UnderlayImportError('damaged', (e as Error)?.message);
      }
      await this.ds.saveBinary!(path, data);
      // Every underlay on this file (pages of one PDF, other levels) shows the new one
      const shared = this.snap.underlays.filter(x => x.file === u.file);
      const stale = new Set(shared.flatMap(x => [assetKey(x), assetKey({ ...x, file: path })]));
      this.set({
        assets: new Map([...this.snap.assets].filter(([key]) => !stale.has(key))),
        underlays: this.snap.underlays.map(x => (x.file === u.file ? { ...x, file: path } : x)),
      });
      this.setAsset(assetKey(row), asset);
      this.ensureAssets();
      if (path !== u.file) await this.writeCsv();
    } finally {
      this.set({ importing: false });
    }
  }

  /**
   * A DXF keeps its own units and coordinates, so it lines up with the model it
   * belongs to; one from somewhere else (survey coordinates) and rasters go in
   * the middle of the view.
   */
  private initialPlacement(kind: UnderlayKind, asset: AssetState) {
    const local = localBounds(asset)!;
    const view = this.viewport?.() ?? { minX: -10, minY: -10, maxX: 10, maxY: 10 };
    if (kind === 'dxf' && asset.status === 'ready' && asset.kind === 'dxf') {
      const scale = dxfUnitToMeters(asset.drawing.insUnits, asset.drawing.bounds) / UNIT_TO_M[this.unit];
      const own: Placement = { x: 0, y: 0, rotation: 0, scale };
      return isNear(worldBounds(own, local), this.content?.() ?? null, 1 / UNIT_TO_M[this.unit]) ? own : placeInView(local, view, scale);
    }
    return placeInView(local, view);
  }

  private inView(u: Underlay, asset: AssetState): boolean {
    const view = this.viewport?.();
    const b = worldBounds(u, localBounds(asset)!);
    return !view || (b.minX >= view.minX && b.maxX <= view.maxX && b.minY >= view.minY && b.maxY <= view.maxY);
  }

  // ── edits ──

  update(id: string, patch: Partial<Omit<Underlay, 'id'>>) {
    const prev = this.snap.underlays.find(u => u.id === id);
    if (!prev) return;
    const next = { ...prev, ...patch };
    this.set({ underlays: this.snap.underlays.map(u => (u.id === id ? next : u)) });
    if (patch.page !== undefined && patch.page !== prev.page && !this.snap.assets.has(assetKey(next))) {
      void this.loadAsset(next);
    }
    this.schedulePersist();
  }

  /** Change the placement as an undo step. */
  private place(id: string, placement: Placement, mergeKey?: string) {
    const before = this.snap.underlays.find(u => u.id === id);
    if (!before) return;
    this.update(id, placement);
    this.onEdit?.({ before, after: { ...before, ...placement } }, mergeKey);
  }

  /** Set the rotation, turning about the underlay's visual center. */
  setRotation(id: string, deg: number) {
    const u = this.snap.underlays.find(x => x.id === id);
    const asset = u && this.snap.assets.get(assetKey(u));
    const b = asset && localBounds(asset);
    if (!u || !b) return;
    const center = localToWorld(u, { x: (b.minX + b.maxX) / 2, y: (b.minY + b.maxY) / 2 });
    this.place(id, rotateAbout(u, center, deg - u.rotation));
  }

  /** What the panel sets, as an undo step (`mergeKey`: one step for a slider's whole drag). */
  change(id: string, patch: Partial<Omit<Underlay, 'id'>>, mergeKey?: string) {
    const before = this.snap.underlays.find(u => u.id === id);
    if (!before || Object.entries(patch).every(([k, v]) => before[k as keyof Underlay] === v)) return;
    this.update(id, patch);
    if (!this.isReadonly) this.onEdit?.({ before, after: { ...before, ...patch } }, mergeKey);
  }

  remove(id: string) {
    const u = this.drop(id);
    if (u) this.onEdit?.({ before: u, after: null });
  }

  /** Replay an undone / redone edit (`before` is the state now, `after` the one to go to). */
  replay({ before, after }: UnderlayEdit) {
    // Its level is gone too (undone at once): it comes back with the level as this step leaves it
    const kept = before && this.pruned.get(before.id);
    if (kept) {
      if (after) this.pruned.set(kept.id, { ...kept, ...applyChange(kept, before, after) });
      else this.pruned.delete(kept.id);
      return;
    }
    if (!after) {
      if (before) this.drop(before.id);
    } else if (!before) {
      this.restore(after);
    } else {
      const now = this.snap.underlays.find(u => u.id === after.id);
      if (now) this.update(after.id, applyChange(now, before, after));
      const { x, y, rotation, scale } = after;
      this.update(after.id, { x, y, rotation, scale });
      if (scale !== before.scale) this.fitView?.();
    }
  }

  private drop(id: string): Underlay | undefined {
    const u = this.snap.underlays.find(x => x.id === id);
    if (!u) return undefined;
    const underlays = this.snap.underlays.filter(x => x.id !== id);
    this.indexes.delete(id);
    this.set({
      underlays,
      selectedId: this.snap.selectedId === id ? null : this.snap.selectedId,
      mode: this.snap.mode?.id === id ? null : this.snap.mode,
      calibration: this.snap.calibration?.id === id ? null : this.snap.calibration,
    });
    if (this.persistTimer) clearTimeout(this.persistTimer);
    this.persistTimer = null;
    void this.writeCsv();
    this.deletedRows.set(u.id, u);
    this.queueFileOp(() => this.deleteUnusedFile(u.file));
    return u;
  }

  private restore(u: Underlay) {
    if (this.snap.underlays.some(x => x.id === u.id)) return;
    this.deletedRows.delete(u.id);
    this.set({ underlays: [...this.snap.underlays, u], selectedId: u.levelId === this.levelId ? u.id : this.snap.selectedId });
    this.queueFileOp(async () => {
      const data = this.deletedFiles.get(u.file);
      if (data) await this.ds.saveBinary?.(u.file, data);
      this.deletedFiles.delete(u.file);
      this.ensureAssets();
    });
    this.schedulePersist();
  }

  /** Deletes and restores of files run one after the other. */
  private queueFileOp(op: () => Promise<void>) {
    this.fileOps = this.fileOps.then(() => saveQueue(this.ds).run(op));
  }

  private async deleteUnusedFile(file: string) {
    const inUse = () => this.snap.underlays.some(x => x.file === file);
    if (inUse()) return;
    const data = this.bytes.get(file) ?? await fetchBinaryFile(this.ds, file);
    // Unreadable (offline?): an orphan file is better than one undo can't bring back
    if (!data || inUse()) return;
    this.deletedFiles.set(file, data);
    this.bytes.delete(file);
    await this.ds.deleteFile?.(file);
  }

  select(id: string | null) {
    if (this.snap.mode && this.snap.mode.id !== id) this.cancelMode();
    this.set({ selectedId: id });
  }

  // ── interactions (driven by tools/underlayTool.ts) ──

  startMode(kind: UnderlayMode['kind'], id: string) {
    const u = this.snap.underlays.find(x => x.id === id);
    if (!u || u.locked || this.isReadonly) return;
    const mode: UnderlayMode = kind === 'calibrate'
      ? { kind, id, points: [] }
      : kind === 'move' ? { kind, id, base: null } : { kind, id, center: null, ref: null };
    this.set({ mode, selectedId: id, cursor: null, calibration: null, typed: undefined });
  }

  cancelMode() {
    if (this.snap.mode || this.snap.cursor) this.set({ mode: null, cursor: null, typed: undefined });
  }

  setTyped(typed: TypedInput | undefined) {
    this.set({ typed });
  }

  /** The move's base point is being picked: it belongs on the underlay itself. */
  get pickingMoveBase(): boolean {
    const m = this.snap.mode;
    return m?.kind === 'move' && !m.base;
  }

  /** Kind of the underlay's asset (raster underlays have no snap points). */
  assetKind(id: string): 'image' | 'pdf' | 'dxf' | null {
    const u = this.snap.underlays.find(x => x.id === id);
    const a = u && this.snap.assets.get(assetKey(u));
    return a?.status === 'ready' ? a.kind : null;
  }

  pointerMove(p: Point) {
    if (this.snap.mode) this.set({ cursor: p });
  }

  /** A click in the active mode. Returns true when the interaction finished. */
  click(p: Point): boolean {
    const mode = this.snap.mode;
    if (!mode) return true;
    const u = this.snap.underlays.find(x => x.id === mode.id);
    if (!u) { this.cancelMode(); return true; }
    switch (mode.kind) {
      case 'calibrate': {
        const points = [...mode.points, p];
        if (points.length < 2) { this.set({ mode: { ...mode, points } }); return false; }
        if (Math.hypot(points[1].x - points[0].x, points[1].y - points[0].y) < 1e-9) return false;
        this.set({ mode: null, cursor: null, calibration: { id: u.id, p1: points[0], p2: points[1] } });
        return true;
      }
      case 'move': {
        if (!mode.base) { this.set({ mode: { ...mode, base: p }, typed: undefined }); return false; }
        this.set({ mode: null, cursor: null, typed: undefined });
        this.place(u.id, moveBy(u, p.x - mode.base.x, p.y - mode.base.y));
        return true;
      }
      case 'rotate': {
        if (!mode.center) { this.set({ mode: { ...mode, center: p } }); return false; }
        if (!mode.ref) {
          if (Math.hypot(p.x - mode.center.x, p.y - mode.center.y) < 1e-9) return false;
          this.set({ mode: { ...mode, ref: p } });
          return false;
        }
        this.set({ mode: null, cursor: null });
        this.place(u.id, rotateAbout(u, mode.center, sweepDeg(mode.center, mode.ref, p)));
        return true;
      }
    }
  }

  /** Longest side of the pending calibration's drawing if the picks are `distance` apart (project units). */
  calibratedSize(distance: number): number | null {
    const cal = this.snap.calibration;
    const u = cal && this.snap.underlays.find(x => x.id === cal.id);
    const asset = u && this.snap.assets.get(assetKey(u));
    const b = asset && localBounds(asset);
    const next = cal && u && calibrate(u, cal.p1, cal.p2, distance);
    return b && next ? Math.max(b.maxX - b.minX, b.maxY - b.minY) * next.scale : null;
  }

  /** Apply the pending two-point calibration with the real distance (project units), and show the result. */
  applyCalibration(distance: number): boolean {
    const cal = this.snap.calibration;
    const u = cal && this.snap.underlays.find(x => x.id === cal.id);
    if (!cal || !u) return false;
    const next = calibrate(u, cal.p1, cal.p2, distance);
    if (!next) return false;
    this.set({ calibration: null });
    this.place(u.id, next);
    this.fitView?.();
    return true;
  }

  cancelCalibration() {
    if (this.snap.calibration) this.set({ calibration: null });
  }

  /** Placement to draw, including a live move/rotate preview. */
  displayed(u: Underlay): Underlay {
    const { mode, cursor } = this.snap;
    if (!mode || mode.id !== u.id || !cursor) return u;
    if (mode.kind === 'move' && mode.base) return { ...u, ...moveBy(u, cursor.x - mode.base.x, cursor.y - mode.base.y) };
    if (mode.kind === 'rotate' && mode.center && mode.ref) {
      return { ...u, ...rotateAbout(u, mode.center, sweepDeg(mode.center, mode.ref, cursor)) };
    }
    return u;
  }

  // ── snapping ──

  /** DXF vertices / edges near `p` on the current level's visible underlays. */
  snapTargets = (p: Point, radius: number): ExternalSnapTarget[] => {
    const out: ExternalSnapTarget[] = [];
    const { mode } = this.snap;
    // While moving/rotating, don't snap the underlay onto itself; the move's
    // base point snaps to nothing but the moved underlay's own geometry.
    const moving = mode && ((mode.kind === 'move' && mode.base) || (mode.kind === 'rotate' && mode.center)) ? mode.id : null;
    const only = mode?.kind === 'move' && !mode.base ? mode.id : null;
    for (const u of this.snap.underlays) {
      if (u.levelId !== this.levelId || !u.visible || u.id === moving || (only && u.id !== only)) continue;
      const index = this.indexFor(u);
      if (index) index.query(p, radius, out);
    }
    return out;
  };

  private indexFor(u: Underlay): SegmentIndex | null {
    const asset = this.snap.assets.get(assetKey(u));
    if (asset?.status !== 'ready' || asset.kind !== 'dxf') return null;
    const sig = `${u.x},${u.y},${u.rotation},${u.scale},${u.hiddenLayers.join(';')}`;
    const cached = this.indexes.get(u.id);
    if (cached && cached.sig === sig) return cached.index;
    const { drawing } = asset;
    const hidden = new Set(u.hiddenLayers);
    const segs: number[] = [];
    const ox = drawing.origin.x, oy = drawing.origin.y;
    for (const [layer, list] of drawing.polylines) {
      if (hidden.has(layer)) continue;
      for (const pl of list) {
        let prev = localToWorld(u, { x: pl[0] + ox, y: pl[1] + oy });
        for (let i = 2; i < pl.length; i += 2) {
          const cur = localToWorld(u, { x: pl[i] + ox, y: pl[i + 1] + oy });
          segs.push(prev.x, prev.y, cur.x, cur.y);
          prev = cur;
        }
      }
    }
    const index = segs.length ? new SegmentIndex(new Float64Array(segs)) : null;
    this.indexes.set(u.id, { sig, index });
    return index;
  }
}
