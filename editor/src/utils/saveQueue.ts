import { fetchBinaryFile, type DataSource } from './dataSource.ts';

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
 */
interface Entry {
  send: () => Promise<void>;
  /** What the file holds once this is written (null: deleted), from what is on the server. */
  file?: { read: (server: () => Promise<string | null>) => Promise<string | null>; deletes: boolean; bytes?: ArrayBuffer; merges?: boolean };
  running?: Promise<void>;
  timer?: ReturnType<typeof setTimeout>;
  tries: number;
  /** Not tried again by itself: the source refused it. */
  stopped: boolean;
  /** Told of the first outcome (files) or of success (steps). */
  done: () => void;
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
  /** Hands over edits still waiting for the autosave (EditorShell). */
  flushEdits: () => void = () => {};

  constructor(ds: DataSource) {
    this.ds = ds;
  }

  save(path: string, content: string): Promise<void> {
    return this.add(path, () => this.write(path, content), { read: async () => content, deletes: false });
  }

  delete(path: string): Promise<void> {
    return this.add(path, () => this.write(path, null), { read: async () => null, deletes: true });
  }

  /**
   * Raw bytes (an underlay): in line with the other writes of the path, taking
   * the place of a waiting delete. Not kept when it fails: the caller is told.
   */
  async saveBinary(path: string, data: ArrayBuffer): Promise<void> {
    let failed: { err: unknown } | undefined;
    await this.add(path, async () => {
      try { await this.ds.saveBinary!(path, data); } catch (err) { failed = { err }; }
    }, { read: server => server(), deletes: false, bytes: data });
    if (failed) throw failed.err;
  }

  /** Change a file from what it holds then (null: missing) — other writers' parts of it stay. */
  update(path: string, change: (text: string | null) => string): Promise<void> {
    const before = this.entries.get(path)?.file?.read ?? (server => server());
    const read: NonNullable<Entry['file']>['read'] = async server => change(await before(server));
    return this.add(path, async () => {
      let server: string | null = null;
      const next = (await read(async () => (server = await this.server(path))))!;
      if (next !== server) await this.write(path, next);
    }, { read, deletes: false, merges: true });
  }

  /** A step that reads and writes several files: repeated as a whole until it succeeds. */
  run(step: () => Promise<void>): Promise<void> {
    return this.add(`step:${++this.steps}`, step);
  }

  /** The text of `path` with a waiting write in it. */
  read(path: string): Promise<string | null> {
    const server = () => this.server(path);
    return this.entries.get(path)?.file?.read(server) ?? server();
  }

  async readBinary(path: string): Promise<ArrayBuffer | null> {
    const file = this.entries.get(path)?.file;
    if (file?.deletes) return null;
    return file?.bytes ?? fetchBinaryFile(this.ds, path);
  }

  async list(): Promise<string[]> {
    const paths = new Set(await this.serverList());
    for (const [path, e] of this.entries) {
      if (e.file?.deletes) paths.delete(path);
      else if (e.file) paths.add(path);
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

  private async write(path: string, text: string | null): Promise<void> {
    // The answer can get lost with the write done
    const before = this.known.get(path);
    if (before && !before.includes(text)) this.known.set(path, [...before, text]);
    await (text === null ? this.ds.deleteFile!(path) : this.ds.saveFile(path, text));
    this.known.set(path, [text]);
    if (this.listed) this.listed = [...this.listed.filter(p => p !== path), ...(text === null ? [] : [path])];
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
      const files = [...this.entries].filter(([path, e]) => e.file && !e.file.bytes && !e.file.merges && !asked.has(path));
      if (files.length === 0) return false;
      const changed = await Promise.all(files.map(async ([path, e]) => {
        asked.add(path);
        const base = this.known.get(path) ?? null;
        if (e.file!.deletes && !base) return false; // (never read as text: an underlay's file)
        const now = await this.ds.fetchText(path);
        return changedSince({ text: await e.file!.read(async () => now), base }, now);
      }));
      if (changed.includes(true)) return true;
    }
  }

  /** The waiting writes as data. Steps and raw bytes are not among them. */
  async unsent(): Promise<UnsentFile[]> {
    const out: UnsentFile[] = [];
    for (const [path, { file }] of [...this.entries]) {
      const base = this.known.get(path) ?? null;
      if (!file || file.bytes || (file.merges && !base)) continue;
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
      const e = [...this.entries.values()].find(x => !x.file && !x.stopped);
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

  private add(key: string, send: () => Promise<void>, file?: Entry['file']): Promise<void> {
    const prev = this.entries.get(key);
    clearTimeout(prev?.timer);
    return new Promise<void>(resolve => {
      // (failures carry over: a file that keeps failing is not fine because it was edited again)
      const e: Entry = { send, file, tries: prev?.tries ?? 0, stopped: false, done: resolve };
      this.entries.set(key, e);
      prev?.done();
      // Never two writes of a file at once: the older could land last
      if (prev?.running) e.running = prev.running.then(() => { e.running = undefined; this.start(e); });
      else this.start(e);
      trackUnsaved(this);
    });
  }

  private start(e: Entry) {
    const key = [...this.entries].find(([, x]) => x === e)?.[0];
    if (key === undefined) return; // replaced meanwhile
    const current = () => this.entries.get(key) === e;
    if (this.held && e.file && !e.file.bytes) {
      e.stopped = true;
      e.done();
      this.changed();
      return;
    }
    const heldBefore = this.held;
    const run = async () => {
      try {
        await e.send();
        if (current()) this.entries.delete(key);
        e.done();
      } catch (err) {
        console.error(`Save failed (${key}):`, err);
        if (signedOut(err)) this.hold();
        // A step goes on with what was last read: its writes then wait as files
        if (this.held && !heldBefore && !e.file && current()) { e.running = undefined; this.start(e); return; }
        e.tries++;
        e.stopped = !retryable(err, e.tries);
        if (current() && !e.stopped) {
          e.timer = setTimeout(() => this.start(e), Math.min(FIRST_RETRY_MS * 2 ** (e.tries - 1), MAX_RETRY_MS));
        }
        if (e.file) e.done();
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
