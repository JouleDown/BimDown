import { fetchBinaryFile, type DataSource, type FileBase, type FileSave, type MergeClash } from './dataSource.ts';
import { parseCsv } from './csv.ts';

/**
 * Every write of the editor waits here until the data source has taken it. A
 * failed one is tried again; until then reads through the wrapped source
 * (queuedDataSource) see it, so nothing read from outside can put an older
 * version over an edit. One write per file: a newer one replaces a waiting one.
 * A queue with something waiting outlives its editor: a project opened again
 * goes on with it (queuedDataSource), and the host can show it (unsavedQueues).
 *
 * A source that answers 401 (signed out) puts the queue on hold: nothing is
 * sent any more, reads give what was last read, edits go on waiting. The host
 * signs the user in again, asks `changedOutside`, then calls `release` or `discard`.
 *
 * What the editor shows can be older than the files: an AI run or another tab
 * writes them too. A save of what is shown (`savingShown`) therefore says which
 * version it was made from, and goes into the newer one when there is one
 * (`DataSource.saveTable`). The .csv and the .geojson of a table wait, are sent
 * and are read as one: a new half never meets an old one.
 */
interface Entry {
  send: () => Promise<void>;
  /** Files of one table that wait together, by path. */
  parts?: Map<string, Part>;
  /** `send` has begun: what is saved from now on is the next entry's. */
  sent?: boolean;
  promise: Promise<void>;
  /** What the file holds once this is written (null: deleted), from what is on the server. */
  file?: { read: (server: () => Promise<string | null>) => Promise<string | null>; bytes?: ArrayBuffer };
  running?: Promise<void>;
  timer?: ReturnType<typeof setTimeout>;
  tries: number;
  /** Not tried again by itself: the source refused it. */
  stopped: boolean;
  /** Told of the first outcome (files) or of success (steps). */
  done: () => void;
}

interface Part {
  text: string | null;
  /** Made from what the editor shows; else it takes the file's place whatever that holds. */
  shown: boolean;
  through?: boolean;
}

/** `retrying` / `stopped`: something could not be saved, and is / isn't tried again by itself. `held`: it waits for a sign-in. */
export type SaveStatus = 'ok' | 'retrying' | 'stopped' | 'held';

/** A waiting write as data, for a host that keeps it over a reload. */
export interface UnsentFile {
  path: string;
  /** null: deleted */
  text: string | null;
  /** What the server may hold without anybody else having changed the file (null: never read). */
  base: (string | null)[] | null;
}

/** Whether writing `file` would replace a change made elsewhere, the server holding `now`. */
export function changedSince({ text, base }: Omit<UnsentFile, 'path'>, now: string | null): boolean {
  if (now === text) return false;
  return base ? !base.includes(now) : now !== null && text !== null;
}

/** The version of a file that is shown in the editor. */
interface Shown {
  /** As it was read, or last saved */
  text: string | null;
  /** Saved since it was read: what the editor sent (the text itself, or what went into a newer version, until that is read) */
  was?: string | null;
  /** Sent without an answer: the server may hold these */
  sent: (string | null)[];
}
const UNDERLAYS = 'global/underlay.csv';
const tableOf = (path: string) => /^(.+)\.(csv|geojson)$/.exec(path)?.[1];

/** Whether both files of a table hold the same elements. */
function sameIds(csv: string | null, geo: string | null): boolean {
  let features: { properties?: { id?: string } }[] | undefined;
  try { features = JSON.parse(geo || '{}').features; } catch { return true; }
  const rows = new Set(parseCsv(csv ?? '').map(r => r.id)), shapes = new Set(features?.map(f => f.properties?.id));
  return rows.size === shapes.size && [...rows].every(id => shapes.has(id));
}

const signedOut = (err: unknown) => (err as { status?: unknown } | null)?.status === 401;

const FIRST_RETRY_MS = 500;
const MAX_RETRY_MS = 30_000;
/** Answers of the server (5xx, 409) that don't go away: about two minutes. */
const MAX_REFUSALS = 8;

/** Whether trying again by itself makes sense. No `status` = no answer (offline): always. */
function retryable(err: unknown, tries: number): boolean {
  const status = (err as { status?: unknown } | null)?.status;
  if (typeof status !== 'number') return true;
  if (status >= 400 && status < 500 && status !== 408 && status !== 409 && status !== 429) return false;
  return tries < MAX_REFUSALS;
}

export class SaveQueue {
  private readonly entries = new Map<string, Entry>();
  private readonly listeners = new Set<() => void>();
  /** The source as last opened. */
  ds: DataSource;
  private steps = 0;
  /** Per file: what the server holds as far as known here, and what was sent since without an answer. */
  private readonly known = new Map<string, (string | null)[]>();
  private listed: string[] | undefined;
  private held = false;
  /** The files behind what is shown; undefined until a project was read (useLiveProject). */
  private shown: Map<string, Shown> | undefined;
  /** Tables of which the server may hold more than is shown: saved into a newer version, or read as they waited. */
  private readonly unread = new Set<string>();
  /** Such a table can be read now: nothing of it waits any more. */
  onUnread: (path: string) => void = () => {};
  /** The editor's own way of writing these files, unedited (utils/savedForm.ts). */
  savedForm: (files: ReadonlyMap<string, string>, table: string) => Promise<ReadonlyMap<string, string>> = async files => files;
  /** Someone else had changed the same thing as a save; the save stands. */
  onClash: (table: string, clashes: MergeClash[]) => void = () => {};
  /** Hands over edits still waiting for the autosave (EditorShell). */
  flushEdits: () => void = () => {};

  constructor(ds: DataSource) {
    this.ds = ds;
  }

  /** `shown`: made from what the editor shows, so it must not replace what someone else has written since. */
  save(path: string, content: string, shown = false): Promise<void> {
    return this.put(path, { text: content, shown });
  }

  delete(path: string, shown = false): Promise<void> {
    return this.put(path, { text: null, shown });
  }

  /** Joins what else waits of its table. */
  private put(path: string, part: Part): Promise<void> {
    const table = tableOf(path) ?? path;
    const prev = this.entries.get(table);
    if (prev?.parts && !prev.sent) { prev.parts.set(path, part); return prev.promise; }
    const parts = new Map([...prev?.parts ?? [], [path, part] as const]);
    return this.add(table, async () => {
      if (part.shown && tableOf(path)) await null; // (the other file of the table comes in the same moment)
      this.entries.get(table)!.sent = true;
      const send = async (p: string, x: Part) => { await this.write(p, x.text); x.through = true; };
      const left = (only: (x: Part) => boolean) => [...parts].filter(([, x]) => !x.through && only(x));
      await Promise.all(left(x => !x.shown).map(([p, x]) => send(p, x)));
      const rest = left(() => true);
      if (!rest.length) return;
      if (!this.shown || !this.ds.saveTable || !tableOf(path)) { await Promise.all(rest.map(([p, x]) => send(p, x))); return; }
      await this.saveTable(table, new Map(rest));
      for (const [, x] of rest) x.through = true;
    }, undefined, parts);
  }

  /** What waits for `path`; undefined: nothing. */
  private waits(path: string): Part | undefined {
    return this.entries.get(tableOf(path) ?? path)?.parts?.get(path);
  }

  /**
   * `ds` for reading what is to be shown, and `take` once it is. A table that
   * waits shows what waits, as it is now, both files alike; what the server
   * holds of it is read when it is through (onUnread).
   */
  reading(ds: DataSource): { ds: DataSource; take: (all: boolean) => void } {
    const read = new Map<string, string | null>();
    const waiting = new Map([...this.entries].flatMap(([table, e]) => (e.parts ? [[table, new Map(e.parts)] as const] : [])));
    const served = new Set<string>();
    const out: DataSource = Object.create(ds);
    out.fetchText = async path => {
      const table = tableOf(path) ?? path, part = waiting.get(table)?.get(path);
      if (part) { served.add(table); return part.text; }
      const text = await ds.fetchText(path);
      read.set(path, text);
      return text;
    };
    return {
      ds: out,
      take: all => {
        const waited = (path: string) => waiting.has(tableOf(path) ?? path);
        // (underlays are read by their own store)
        const shown = new Map(all ? [...this.shown ?? []].filter(([path]) => waited(path) || path === UNDERLAYS) : this.shown);
        for (const [path, text] of read) if (!waited(path)) { shown.set(path, { text, sent: [] }); this.unread.delete(tableOf(path) ?? path); }
        this.shown = shown;
        for (const table of served) { this.unread.add(table); if (!this.entries.has(table)) this.onUnread(table); }
      },
    };
  }

  /**
   * Raw bytes (an underlay): in line with the other writes of the path, taking
   * the place of a waiting delete. Not kept when it fails: the caller is told.
   */
  async saveBinary(path: string, data: ArrayBuffer): Promise<void> {
    let failed: { err: unknown } | undefined;
    await this.add(path, async () => {
      try { await this.ds.saveBinary!(path, data); } catch (err) { failed = { err }; }
    }, { read: server => server(), bytes: data });
    if (failed) throw failed.err;
  }

  /** Change a file from what it holds then (null: missing) — other writers' parts of it stay. */
  update(path: string, change: (text: string | null) => string): Promise<void> {
    const waits = this.waits(path);
    if (waits) return this.put(path, { ...waits, through: undefined, text: change(waits.text) });
    const before = this.entries.get(path)?.file?.read ?? (server => server());
    const read: NonNullable<Entry['file']>['read'] = async server => change(await before(server));
    return this.add(path, async () => {
      let server: string | null = null;
      const next = (await read(async () => (server = await this.server(path))))!;
      if (next !== server) await this.write(path, next, this.ds.saveTable && [server]);
    }, { read });
  }

  /** A step that reads and writes several files: repeated as a whole until it succeeds. */
  run(step: () => Promise<void>): Promise<void> {
    return this.add(`step:${++this.steps}`, step);
  }

  /** The text of `path` with a waiting write in it. */
  read(path: string): Promise<string | null> {
    const server = () => this.server(path);
    const part = this.waits(path);
    return part ? Promise.resolve(part.text) : this.entries.get(path)?.file?.read(server) ?? server();
  }

  async readBinary(path: string): Promise<ArrayBuffer | null> {
    const file = this.entries.get(path)?.file;
    if (this.waits(path)?.text === null) return null;
    return file?.bytes ?? fetchBinaryFile(this.ds, path);
  }

  async list(): Promise<string[]> {
    const paths = new Set(await this.serverList());
    for (const [path, e] of this.entries) {
      for (const [p, { text }] of e.parts ?? []) if (text === null) paths.delete(p); else paths.add(p);
      if (e.file) paths.add(path);
    }
    return [...paths];
  }

  private async server(path: string): Promise<string | null> {
    const before = this.known.get(path);
    if (this.held && before) return before[0]!;
    try {
      const text = await this.ds.fetchText(path);
      if (this.known.get(path) === before) this.known.set(path, [text]); // (not written meanwhile)
      return text;
    } catch (err) {
      if (signedOut(err)) this.hold();
      if (this.held && before) return before[0]!;
      throw err;
    }
  }

  private async serverList(): Promise<string[]> {
    if (this.held && this.listed) return this.listed;
    try {
      return this.listed = await this.ds.listFiles!();
    } catch (err) {
      if (signedOut(err)) this.hold();
      if (this.held && this.listed) return this.listed;
      throw err;
    }
  }

  private async saveTable(table: string, parts: ReadonlyMap<string, Part>): Promise<void> {
    const shown = this.shown!;
    const files = [['csv', `${table}.csv`], ['geo', `${table}.geojson`]] as const;
    const mine = files.flatMap(([part, path]) => {
      const now = parts.get(path)?.text;
      if (now === undefined) return [];
      let from = shown.get(path);
      if (!from) shown.set(path, from = { text: null, sent: [] });
      return [{ part, path, now, from }];
    });
    // Nothing changed since it was read or sent
    if (mine.every(({ now, from }) => !from.sent.length && (from.was !== undefined ? from.was : from.text) === now)) return;
    // Half of an element is there, the other half not yet: the editor does not show it, so its files must not take the place of these
    const halves = mine.length === 2 && mine.every(({ from }) => from.was === undefined) && !sameIds(mine[0]!.from.text, mine[1]!.from.text);
    const save: Partial<Record<'csv' | 'geo', FileSave>> = {};
    for (const { part, now, from } of mine) save[part] = { now, from: halves ? [] : [from.text, ...from.sent] };
    const lost = (err: unknown) => {
      // (no answer, or the server fell over half way; a refusal stored nothing)
      const status = (err as { status?: unknown } | null)?.status;
      if (typeof status !== 'number' || status >= 500 || status === 408) for (const { now, from } of mine) if (!from.sent.includes(now)) from.sent.push(now);
      throw err;
    };
    const through = (path: string, from: Shown, next: Shown) => { if (this.shown!.get(path) === from) this.shown!.set(path, next); };
    // Each version sent without an answer is kept and sent along: only once the server can be reached is another one risked
    if (mine.some(({ from }) => from.sent.length)) await this.ds.fetchText(mine[0]!.path);
    if (!halves) try {
      await this.ds.saveTable!(table, save).catch(lost);
      for (const { path, now, from } of mine) {
        through(path, from, { text: now, was: now, sent: [] });
        this.holds(path, now);
      }
      return;
    } catch (err) {
      if ((err as { code?: unknown } | null)?.code !== 'changed') throw err;
    }
    const saved = await this.savedForm(new Map([...shown].flatMap(([p, s]) => (s.text === null ? [] : [[p, s.text] as const]))), table);
    const base: Partial<Record<'csv' | 'geo', FileBase>> = {};
    for (const { part, path, from } of mine) {
      base[part] = { base: from.text, was: from.was !== undefined ? from.was : from.text === null ? null : saved.get(path) ?? from.text, sent: from.sent };
    }
    const { files: stored, clashes } = await this.ds.saveTable!(table, save, base).catch(lost);
    for (const { path, now, from } of mine) {
      through(path, from, stored ? { text: from.text, was: now, sent: [] } : { text: now, was: now, sent: [] });
      this.holds(path, stored ? stored[path] ?? null : now);
    }
    if (stored) this.unread.add(table);
    if (clashes.length) this.onClash(table, clashes);
  }

  private holds(path: string, text: string | null) {
    this.known.set(path, [text]);
    if (this.listed) this.listed = [...this.listed.filter(p => p !== path), ...(text === null ? [] : [path])];
  }

  /** `base`: see DataSource.saveFile */
  private async write(path: string, text: string | null, base?: (string | null)[]): Promise<void> {
    // The answer can get lost with the write done
    const before = this.known.get(path);
    if (before && !before.includes(text)) this.known.set(path, [...before, text]);
    await (text === null ? this.ds.deleteFile!(path) : this.ds.saveFile(path, text, base));
    if (this.shown?.has(path)) this.shown.set(path, { text, sent: [] });
    this.holds(path, text);
  }

  private hold() {
    if (this.held) return;
    this.held = true;
    held.add(this);
    this.changed();
  }

  /** Signed in again: send what waits. */
  release = (): void => {
    this.held = false;
    held.delete(this);
    this.retry();
  };

  /** Whether a waiting write would replace a change made elsewhere. */
  async changedOutside(): Promise<boolean> {
    const asked = new Set<string>();
    for (;;) {
      const files = [...this.entries.values()].flatMap(e => [...e.parts ?? []]).filter(([path]) => !asked.has(path));
      if (files.length === 0) return false;
      const changed = await Promise.all(files.map(async ([path, { text }]) => {
        asked.add(path);
        const base = this.known.get(path) ?? null;
        if (text === null && !base) return false; // (never read as text: an underlay's file)
        return changedSince({ text, base }, await this.ds.fetchText(path));
      }));
      if (changed.includes(true)) return true;
    }
  }

  /** The waiting writes as data. Steps and raw bytes are not among them. */
  async unsent(): Promise<UnsentFile[]> {
    const out: UnsentFile[] = [];
    for (const [path, { file, parts }] of [...this.entries]) {
      for (const [p, { text }] of parts ?? []) out.push({ path: p, text, base: this.known.get(p) ?? null });
      const base = this.known.get(path) ?? null;
      if (!file || file.bytes || !base) continue;
      out.push({ path, text: await file.read(async () => base?.[0] ?? null), base });
    }
    return out;
  }

  /** Something waits that did not go through at once. */
  get stuck(): boolean {
    return this.waiting && (this.held || [...this.entries.values()].some(e => e.tries > 0));
  }

  /** Resolves once no step is under way: the files between its reads and writes make no sense. */
  async stepsDone(): Promise<void> {
    for (;;) {
      const e = [...this.entries.values()].find(x => !x.file && !x.parts && !x.stopped);
      if (!e) return;
      await new Promise<void>(resolve => {
        const off = this.subscribe(() => { if (e.stopped || ![...this.entries.values()].includes(e)) { off(); resolve(); } });
      });
    }
  }

  /** Everything edited so far is with the data source: true. False when a write did not go through (it goes on waiting). */
  async settled(): Promise<boolean> {
    this.flushEdits();
    while (this.waiting) {
      if (this.held || [...this.entries.values()].some(e => e.stopped || e.tries > 0)) return false;
      await new Promise<void>(resolve => { const off = this.subscribe(() => { off(); resolve(); }); });
    }
    return true;
  }

  /** Try everything that waits now, refused writes included. */
  retry = (): void => {
    if (this.held) return;
    for (const e of this.entries.values()) {
      if (e.running) continue;
      clearTimeout(e.timer);
      e.tries = 0;
      e.stopped = false;
      this.start(e);
    }
    this.changed();
  };

  /** Give up on everything that waits (its project is gone). */
  discard = (): void => {
    for (const e of this.entries.values()) clearTimeout(e.timer);
    this.entries.clear();
    this.held = false;
    held.delete(this);
    this.changed();
  };

  get size(): number {
    return this.entries.size;
  }

  get waiting(): boolean {
    return this.entries.size > 0;
  }

  status = (): SaveStatus => {
    if (this.held && this.waiting) return 'held';
    let out: SaveStatus = 'ok';
    for (const e of this.entries.values()) {
      if (e.stopped) return 'stopped';
      if (e.tries >= 2) out = 'retrying'; // one failure is a hiccup
    }
    return out;
  };

  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => { this.listeners.delete(fn); };
  };

  private changed() {
    trackUnsaved(this);
    for (const fn of [...this.listeners]) fn();
  }

  private add(key: string, send: () => Promise<void>, file?: Entry['file'], parts?: Entry['parts']): Promise<void> {
    const prev = this.entries.get(key);
    clearTimeout(prev?.timer);
    let done!: () => void;
    const promise = new Promise<void>(resolve => { done = resolve; });
    // (failures carry over: a file that keeps failing is not fine because it was edited again)
    const e: Entry = { send, file, parts, promise, tries: prev?.tries ?? 0, stopped: false, done };
    this.entries.set(key, e);
    prev?.done();
    // Never two writes of a file at once: the older could land last
    if (prev?.running) e.running = prev.running.then(() => { e.running = undefined; this.start(e); });
    else this.start(e);
    trackUnsaved(this);
    return promise;
  }

  private start(e: Entry) {
    const key = [...this.entries].find(([, x]) => x === e)?.[0];
    if (key === undefined) return; // replaced meanwhile
    const current = () => this.entries.get(key) === e;
    if (this.held && (e.parts || (e.file && !e.file.bytes))) {
      e.stopped = true;
      e.done();
      this.changed();
      return;
    }
    const heldBefore = this.held;
    const run = async () => {
      try {
        await e.send();
        if (current()) {
          this.entries.delete(key);
          if (this.unread.has(key)) this.onUnread(key);
        }
        e.done();
      } catch (err) {
        console.error(`Save failed (${key}):`, err);
        if (signedOut(err)) this.hold();
        // A step goes on with what was last read: its writes then wait as files
        if (this.held && !heldBefore && !e.file && !e.parts && current()) { e.running = undefined; this.start(e); return; }
        e.tries++;
        e.stopped = !retryable(err, e.tries);
        if (current() && !e.stopped) {
          e.timer = setTimeout(() => this.start(e), Math.min(FIRST_RETRY_MS * 2 ** (e.tries - 1), MAX_RETRY_MS));
        }
        if (e.file || e.parts) e.done();
      }
      e.running = undefined;
      this.changed();
    };
    e.running = run();
  }
}

// ── Queues with something waiting, editor open or not ──

let unsaved: readonly SaveQueue[] = [];
const held = new Set<SaveQueue>();
/** The queues on hold until the user has signed in again. */
export const heldQueues = (): SaveQueue[] => [...held];
const unsavedListeners = new Set<() => void>();
const retryAll = () => { for (const q of unsaved) q.retry(); };
const holdPage = (e: Event) => { e.preventDefault(); };

function trackUnsaved(q: SaveQueue) {
  const others = unsaved.filter(x => x !== q);
  if (!q.waiting && others.length === unsaved.length) return;
  const had = unsaved.length > 0;
  unsaved = q.waiting ? [...others, q] : others;
  if (typeof window !== 'undefined' && had !== unsaved.length > 0) {
    if (had) {
      window.removeEventListener('online', retryAll);
      window.removeEventListener('beforeunload', holdPage);
    } else {
      window.addEventListener('online', retryAll);
      window.addEventListener('beforeunload', holdPage);
    }
  }
  for (const fn of [...unsavedListeners]) fn();
}

/** The queues with something waiting (a new array whenever one of them changes). */
export const unsavedQueues = (): readonly SaveQueue[] => unsaved;
export function onUnsavedChange(fn: () => void): () => void {
  unsavedListeners.add(fn);
  return () => { unsavedListeners.delete(fn); };
}

const queues = new WeakMap<DataSource, SaveQueue>();

/** The save queue of a data source (the wrapped one's own, or one made on demand). */
export function saveQueue(ds: DataSource): SaveQueue {
  let q = queues.get(ds);
  if (!q) queues.set(ds, q = new SaveQueue(ds));
  return q;
}

/**
 * `ds` with its writes going through a save queue, and its reads seeing what
 * waits there: the queue its project left behind (`saveKey`), or a new one.
 */
export function queuedDataSource(ds: DataSource): DataSource {
  const q = unsaved.find(x => x.ds === ds || (!!ds.saveKey && x.ds.saveKey === ds.saveKey)) ?? new SaveQueue(ds);
  q.ds = ds;
  const out: DataSource = Object.create(ds);
  out.fetchText = path => q.read(path);
  out.saveFile = (path, content) => q.save(path, content);
  if (ds.deleteFile) out.deleteFile = path => q.delete(path);
  if (ds.saveBinary) out.saveBinary = (path, data) => q.saveBinary(path, data);
  out.fetchBinary = path => q.readBinary(path);
  if (ds.listFiles) out.listFiles = () => q.list();
  queues.set(out, q);
  return out;
}

/** `ds` (of queuedDataSource) for saving what the editor shows: it goes into what others wrote meanwhile, instead of replacing it. */
export function savingShown(ds: DataSource): DataSource {
  const q = saveQueue(ds);
  const out: DataSource = Object.create(ds);
  out.saveFile = (path, content) => q.save(path, content, true);
  if (ds.deleteFile) out.deleteFile = path => q.delete(path, true);
  queues.set(out, q);
  return out;
}
