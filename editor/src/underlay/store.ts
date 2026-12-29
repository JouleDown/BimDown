// Underlay state outside the editor reducer: the rows of global/underlay.csv,
// decoded assets (image URLs, rendered PDF pages, parsed DXF), the selected
// underlay and the active place/calibrate/rotate interaction. Every committed
// change is written back through the DataSource.

import type { Point } from '../model/elements.ts';
import type { DataSource } from '../utils/dataSource.ts';
import { fetchBinaryFile } from '../utils/dataSource.ts';
import { saveQueue, savingShown } from '../utils/saveQueue.ts';
import type { ProjectUnit } from '../types.ts';
import type { UnderlayEdit } from '../model/history.ts';
import { isUntouched, near, stepOn } from '../model/rebase.ts';
import type { TypedInput } from '../state/editorTypes.ts';
import type { ExternalSnapTarget } from '../utils/snap.ts';
import { IMAGE_MIME, MAX_UNDERLAY_BYTES, UNDERLAY_CSV, underlayKind, type Underlay, type UnderlayKind } from './types.ts';
import { nextUnderlayId, parseUnderlayCsv, serializeUnderlayCsv, underlayFileName } from './csv.ts';
import { calibrate, cornersOf, localToWorld, moveBy, placeInView, rotateAbout, scaleAbout, steppedTurn, worldBounds, type Bounds, type Placement } from './transform.ts';
import type { DxfDrawing } from './dxf.ts';
import { dxfUnitToMeters } from './dxfUnits.ts';
import { typedFrom } from '../tools/typedPoint.ts';
import type { PdfPageInfo } from './pdf.ts';
import { scaleOfRatio } from './pdfScale.ts';
import { showNotice } from '../state/modifyUi.ts';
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

/** A PDF waiting for the user: which page goes to which level, and at what scale. */
export interface PendingPdf {
  name: string;
  data: ArrayBuffer;
  pages: PdfPageInfo[];
  /** The underlay whose file it is, when pages are added to it: they take its place and scale. */
  of?: Underlay;
}

/** The answer: `ratio` N of 1:N; `measure`: pick two points on the plan instead. */
export interface PdfChoice { ratio: number | null; measure?: boolean; pages: { page: number; levelId: string }[] }

export interface PendingCalibration { id: string; p1: Point; p2: Point }

/** A drag of an underlay: as it was, where it was taken, and at which corner. */
export interface UnderlayGrab { u: Underlay; from: Point; corner?: Point; opposite?: Point }

export interface UnderlaySnapshot {
  underlays: readonly Underlay[];
  /** Keyed by assetKey(underlay) */
  assets: ReadonlyMap<string, AssetState>;
  selectedId: string | null;
  /** The selected one can be dragged with the select tool: just picked, nothing else since. */
  loose?: boolean;
  /** Where a drag has it now. */
  dragged?: { id: string; placement: Placement } | null;
  mode: UnderlayMode | null;
  cursor: Point | null;
  calibration: PendingCalibration | null;
  importing: boolean;
  pdf?: PendingPdf | null;
  /** Distance / angle typed for the running move (Revit's listening dimension). */
  typed?: TypedInput;
  /** Degrees the running rotation has turned (once its reference direction is picked). */
  turn?: number;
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
  /** Edits an undo or redo left as others have made them: nothing to take the other way either. */
  private readonly nothing = new WeakSet<object>();
  private answerPdf: ((choice: PdfChoice | null) => void) | null = null;
  /** Moved without the other pages of its PDF (this session). */
  private readonly alone = new Set<string>();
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

  async load(failures = 0): Promise<void> {
    const token = ++this.loadToken;
    this.flush(); // an edit not written yet is part of what is read
    const shown = this.snap.underlays;
    const reading = saveQueue(this.ds).reading(this.ds);
    let text: string | null;
    // Unreadable is not empty: keep what is shown, and try again as useLiveProject does
    try { text = await reading.ds.fetchText(UNDERLAY_CSV); } catch {
      if (failures < 4) setTimeout(() => { if (token === this.loadToken && !this.disposed) void this.load(failures + 1); }, 1000 * 2 ** failures);
      return;
    }
    if (token !== this.loadToken || this.disposed) return;
    if (this.snap.underlays !== shown) return this.load(); // edited meanwhile
    reading.take(false);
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

  /** Hands the rows to the save queue. Nobody waits for it: an import has to be recorded as a step before the next edit. */
  private writeCsv(): void {
    const list = this.snap.underlays;
    const ds = savingShown(this.ds);
    const write = list.length === 0 && ds.deleteFile ? ds.deleteFile(UNDERLAY_CSV) : ds.saveFile(UNDERLAY_CSV, serializeUnderlayCsv(list));
    write.catch(err => console.error('Persist underlays failed:', err));
  }

  // ── import ──

  /** Null when the user cancelled it. */
  async importFile(file: File): Promise<Underlay | null> {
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
      const level = this.levelId;
      let choice: PdfChoice = { ratio: null, pages: [{ page: 1, levelId: level }] };
      let asset: AssetState;
      let pages: PdfPageInfo[] | null = null;
      try {
        pages = kind === 'pdf' ? await (await import('./pdf.ts')).readPdfPages(data) : null;
      } catch (e) {
        throw new UnderlayImportError('damaged', (e as Error)?.message);
      }
      // One page with its scale on it needs no question
      if (pages?.length === 1 && pages[0].ratio) choice.ratio = pages[0].ratio;
      else if (pages) {
        const answer = await this.ask({ name: file.name, data, pages });
        if (!answer || answer.pages.length === 0) return null;
        choice = answer;
      }
      const first = choice.pages.find(p => p.levelId === this.levelId) ?? choice.pages[0];
      try {
        asset = await this.decode({ file: path, page: first.page }, data);
      } catch (e) {
        throw new UnderlayImportError('damaged', (e as Error)?.message);
      }
      const placement = this.initialPlacement(kind, asset, choice.ratio);
      await this.ds.saveBinary!(path, data);
      const name = file.name.replace(/\.[^.]+$/, '');
      const row: Omit<Underlay, 'id' | 'page' | 'levelId'> = {
        name,
        file: path,
        ...placement,
        opacity: kind === 'dxf' ? 0.8 : 0.5,
        visible: true,
        locked: false,
        hiddenLayers: asset.status === 'ready' && asset.kind === 'dxf'
          ? asset.drawing.layers.filter(l => l.offInFile).map(l => l.name)
          : [],
      };
      this.setAsset(assetKey({ file: path, page: first.page }), asset);
      const rows = this.addRows(row, choice.pages, (pages?.length ?? 1) > 1);
      const u = rows[choice.pages.indexOf(first)];
      this.set({ selectedId: u.levelId === this.levelId ? u.id : null, loose: true });
      if ((kind === 'dxf' || choice.ratio) && !this.inView(u, asset)) this.fitView?.();
      if (pages?.length === 1 && choice.ratio && pages[0].ratio) showNotice('underlay.scaleRead', { ratio: choice.ratio });
      if (choice.measure && u.levelId === this.levelId) this.startMode('calibrate', u.id);
      await this.writeCsv();
      this.recordAdded(u, rows);
      return u;
    } finally {
      this.set({ importing: false });
    }
  }

  /** A row for each page and level, named after the page when the file has several. */
  private addRows(row: Omit<Underlay, 'id' | 'page' | 'levelId'>, pages: PdfChoice['pages'], numbered: boolean): Underlay[] {
    const rows: Underlay[] = [];
    for (const p of pages) {
      const id = nextUnderlayId([...this.snap.underlays, ...this.deletedRows.values(), ...rows]);
      rows.push({ ...row, id, page: p.page, levelId: p.levelId, name: numbered ? `${row.name} p.${p.page}` : row.name });
    }
    this.set({ underlays: [...this.snap.underlays, ...rows] });
    this.ensureAssets();
    return rows;
  }

  /** What was put on the plan together is one step, on the level of `main`. */
  private recordAdded(main: Underlay, rows: Underlay[]) {
    const also = rows.filter(r => r !== main).map(after => ({ before: null, after }));
    this.onEdit?.({ before: null, after: main, ...(also.length ? { also } : {}) });
  }

  private ask(pdf: PendingPdf): Promise<PdfChoice | null> {
    this.answerPdf?.(null);
    return new Promise(resolve => {
      this.answerPdf = resolve;
      this.set({ pdf });
    });
  }

  /** The dialog's answer; null cancels. */
  choosePdf(choice: PdfChoice | null) {
    const answer = this.answerPdf;
    this.answerPdf = null;
    this.set({ pdf: null });
    answer?.(choice);
  }

  /** Put other pages of a PDF on levels, where this one is and at its scale. */
  async addPages(id: string): Promise<void> {
    const of = this.snap.underlays.find(x => x.id === id);
    const data = of && (this.bytes.get(of.file) ?? await fetchBinaryFile(this.ds, of.file));
    if (!of || !data || !this.canEdit) return;
    const pages = await (await import('./pdf.ts')).readPdfPages(data);
    const choice = await this.ask({ name: of.file.split('/').pop()!, data, pages, of });
    const now = this.snap.underlays.find(x => x.id === id);
    if (!choice || !now) return;
    const { id: _id, page, levelId: _level, ...row } = now;
    const suffix = ` p.${page}`;
    const rows = this.addRows({ ...row, name: row.name.endsWith(suffix) ? row.name.slice(0, -suffix.length) : row.name, visible: true, locked: false }, choice.pages, true);
    await this.writeCsv();
    if (rows.length > 0) this.recordAdded(rows.find(r => r.levelId === this.levelId) ?? rows[0], rows);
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
  private initialPlacement(kind: UnderlayKind, asset: AssetState, ratio: number | null = null) {
    const local = localBounds(asset)!;
    const view = this.viewport?.() ?? { minX: -10, minY: -10, maxX: 10, maxY: 10 };
    if (kind === 'dxf' && asset.status === 'ready' && asset.kind === 'dxf') {
      const scale = dxfUnitToMeters(asset.drawing.insUnits, asset.drawing.bounds) / UNIT_TO_M[this.unit];
      const own: Placement = { x: 0, y: 0, rotation: 0, scale };
      return isNear(worldBounds(own, local), this.content?.() ?? null, 1 / UNIT_TO_M[this.unit]) ? own : placeInView(local, view, scale);
    }
    return placeInView(local, view, ratio ? scaleOfRatio(ratio, 1 / UNIT_TO_M[this.unit]) : undefined);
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

  /** Pages of the same PDF on other levels that lie exactly where this one does: they are moved, turned and scaled with it. */
  pagesWith(id: string): Underlay[] {
    const u = this.snap.underlays.find(x => x.id === id);
    if (!u || underlayKind(u.file) !== 'pdf') return [];
    return this.snap.underlays.filter(x => x.id !== id && x.file === u.file && x.levelId !== u.levelId && !x.locked
      && x.x === u.x && x.y === u.y && x.rotation === u.rotation && x.scale === u.scale);
  }

  isAlone = (id: string): boolean => this.alone.has(id);

  /** Whether edits of this page's place leave the other pages where they are. */
  setAlone(id: string, alone: boolean) {
    if (alone) this.alone.add(id); else this.alone.delete(id);
    this.set({});
  }

  /** Draw it at 1:`ratio`, its middle staying where it is. */
  setRatio(id: string, ratio: number) {
    const u = this.snap.underlays.find(x => x.id === id);
    const asset = u && this.snap.assets.get(assetKey(u));
    const b = asset && localBounds(asset);
    if (!u || !b || !(ratio > 0)) return;
    const middle = { x: (b.minX + b.maxX) / 2, y: (b.minY + b.maxY) / 2 };
    const scaled = { ...u, scale: scaleOfRatio(ratio, 1 / UNIT_TO_M[this.unit]) };
    const was = localToWorld(u, middle), now = localToWorld(scaled, middle);
    this.place(id, moveBy(scaled, was.x - now.x, was.y - now.y));
    this.fitView?.();
  }

  /** Change the placement as an undo step. */
  private place(id: string, placement: Placement, mergeKey?: string) {
    const before = this.snap.underlays.find(u => u.id === id);
    if (!before) return;
    const also = this.alone.has(id) ? [] : this.pagesWith(id).map(p => ({ before: p, after: { ...p, ...placement } }));
    for (const p of [{ after: { ...before, ...placement } }, ...also]) this.update(p.after.id, placement);
    this.onEdit?.({ before, after: { ...before, ...placement }, ...(also.length ? { also } : {}) }, mergeKey);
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
  replay({ before, after, also, of }: UnderlayEdit) {
    for (const a of also ?? []) this.replay(a);
    if (of && this.nothing.has(of)) {
      // (said each time it is undone and still there)
      if (before === of.after && this.snap.underlays.some(u => u.id === before?.id)) showNotice('notice.othersKept', { count: 1 });
      return;
    }
    // Its level is gone too (undone at once): it comes back with the level as this step leaves it
    const kept = before && this.pruned.get(before.id);
    if (kept) {
      if (after) this.pruned.set(kept.id, stepOn(kept, before, after).next);
      else this.pruned.delete(kept.id);
      return;
    }
    // Someone else's drawing has taken the id since: it stays
    const { underlays } = this.snap, now = underlays.find(u => u.id === before?.id);
    if (now && before && (now.file === before.file ? now.page !== before.page && now.levelId !== before.levelId : now.name !== before.name)) { showNotice('notice.othersKept', { count: 1 }); if (of) this.nothing.add(of); return; }
    if (!after) {
      if (now && before && !isUntouched(now, before, () => near([now.x, now.y], [before.x, before.y]))) showNotice('notice.othersKept', { count: 1 });
      else if (before) this.drop(before.id);
    } else if (!before) {
      this.restore(after);
    } else {
      if (now) {
        const { next, left } = stepOn(now, before, after);
        this.update(after.id, next);
        if (left) showNotice('notice.othersKept', { count: 1 });
      }
      if (after.scale !== before.scale && after.levelId === this.levelId) this.fitView?.();
    }
    if (of && this.snap.underlays === underlays) this.nothing.add(of);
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
    if (this.snap.underlays.some(x => x.id === u.id)) { showNotice('notice.underlayNotBack', { name: u.name }); return; }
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
    if (inUse() || this.deletedFiles.has(file)) return; // (its other pages went with it)
    const data = this.bytes.get(file) ?? await fetchBinaryFile(this.ds, file);
    // Unreadable (offline?): an orphan file is better than one undo can't bring back
    if (!data || inUse()) return;
    this.deletedFiles.set(file, data);
    this.bytes.delete(file);
    await this.ds.deleteFile?.(file);
  }

  select(id: string | null) {
    if (this.snap.mode && this.snap.mode.id !== id) this.cancelMode();
    this.set({ selectedId: id, loose: id !== null, dragged: null });
  }

  /** Something else is worked on: the select tool leaves it where it is. */
  letGo() {
    if (this.snap.loose) this.set({ loose: false, dragged: null });
  }

  // ── dragged by hand (tools/selectTool.ts) ──

  /** The selected underlay on the plan, if it can be dragged. */
  private grabbable(): { u: Underlay; corners: Point[] } | null {
    const u = this.snap.loose && !this.isReadonly ? this.snap.underlays.find(x => x.id === this.snap.selectedId) : undefined;
    if (!u || u.locked || !u.visible || u.levelId !== this.levelId) return null;
    const asset = this.snap.assets.get(assetKey(u)), b = asset && localBounds(asset);
    return b ? { u, corners: cornersOf(u, b) } : null;
  }

  /** What a press at `p` takes: a corner within `reach`, which scales it about the one opposite, or the whole of it. */
  grabAt(p: Point, reach: number): UnderlayGrab | null {
    const g = this.grabbable();
    if (!g) return null;
    const { u, corners } = g;
    const i = corners.findIndex(c => Math.hypot(c.x - p.x, c.y - p.y) <= reach);
    if (i >= 0) return { u, from: p, corner: corners[i], opposite: corners[(i + 2) % 4] };
    const side = corners.map((a, k) => { const b = corners[(k + 1) % 4]; return Math.sign((b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x)); });
    return side.every(v => v >= 0) || side.every(v => v <= 0) ? { u, from: p } : null;
  }

  /** Show it where the pointer has taken it. */
  dragTo({ u, from, corner, opposite }: UnderlayGrab, p: Point, straight = false) {
    let placement: Placement;
    if (corner && opposite) {
      // Along the diagonal: it keeps its shape
      const d = { x: corner.x - opposite.x, y: corner.y - opposite.y }, at = { x: corner.x + p.x - from.x, y: corner.y + p.y - from.y };
      const k = ((at.x - opposite.x) * d.x + (at.y - opposite.y) * d.y) / (d.x * d.x + d.y * d.y || 1);
      placement = scaleAbout(u, opposite, Math.max(k, 0.02));
    } else {
      const dx = p.x - from.x, dy = p.y - from.y, alongX = Math.abs(dx) >= Math.abs(dy);
      placement = moveBy(u, straight && !alongX ? 0 : dx, straight && alongX ? 0 : dy);
    }
    this.set({ dragged: { id: u.id, placement } });
  }

  /** The drag ends: it stays there, as one undo step, or goes back. */
  dragEnd(keep: boolean) {
    const d = this.snap.dragged;
    if (!d) return;
    this.set({ dragged: null });
    if (keep) this.place(d.id, d.placement);
  }

  // ── interactions (driven by tools/underlayTool.ts) ──

  startMode(kind: UnderlayMode['kind'], id: string) {
    const u = this.snap.underlays.find(x => x.id === id);
    if (!u || u.locked || this.isReadonly) return;
    const mode: UnderlayMode = kind === 'calibrate'
      ? { kind, id, points: [] }
      : kind === 'move' ? { kind, id, base: null } : { kind, id, center: null, ref: null };
    this.set({ mode, selectedId: id, cursor: null, calibration: null, typed: undefined, turn: undefined });
  }

  cancelMode() {
    if (this.snap.mode || this.snap.cursor) this.set({ mode: null, cursor: null, typed: undefined, turn: undefined });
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

  /** `turn`: the degrees a rotation makes of it. */
  pointerMove(p: Point, turn?: number) {
    if (this.snap.mode) this.set({ cursor: p, turn });
  }

  /** A click in the active mode. Returns true when the interaction finished. */
  click(p: Point, turn?: number): boolean {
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
        const deg = turn ?? steppedTurn(mode.center, mode.ref, p);
        this.set({ mode: null, cursor: null, turn: undefined });
        if (deg !== 0) this.place(u.id, rotateAbout(u, mode.center, deg));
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
    const { mode, cursor, dragged } = this.snap;
    if (dragged?.id === u.id) return { ...u, ...dragged.placement };
    if (!mode || mode.id !== u.id || !cursor) return u;
    if (mode.kind === 'move' && mode.base) {
      const to = typedFrom(mode.base, cursor, this.snap.typed, this.unit);
      return { ...u, ...moveBy(u, to.x - mode.base.x, to.y - mode.base.y) };
    }
    if (mode.kind === 'rotate' && mode.center && mode.ref) {
      return { ...u, ...rotateAbout(u, mode.center, this.snap.turn ?? 0) };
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
