import { fetchBinaryFile, type DataSource } from './dataSource.ts';

/**
 * Every write of the editor waits here until the data source has taken it. A
 * failed one is tried again; until then reads through the wrapped source
 * (queuedDataSource) see it, so nothing read from outside can put an older
 * version over an edit. One write per file: a newer one replaces a waiting one.
 * A queue with something waiting outlives its editor: a project opened again
 * goes on with it (queuedDataSource), and the host can show it (unsavedQueues).
 */
interface Entry {
  send: () => Promise<void>;
  /** What the file holds once this is written (null: deleted), from what is on the server. */
  file?: { read: (server: () => Promise<string | null>) => Promise<string | null>; deletes: boolean; bytes?: ArrayBuffer };
  running?: Promise<void>;
  timer?: ReturnType<typeof setTimeout>;
  tries: number;
  /** Not tried again by itself: the source refused it. */
  stopped: boolean;
  /** Told of the first outcome (files) or of success (steps). */
  done: () => void;
}

/** `retrying` / `stopped`: something could not be saved, and is / isn't tried again by itself. */
export type SaveStatus = 'ok' | 'retrying' | 'stopped';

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
  /** Hands over edits still waiting for the autosave (EditorShell). */
  flushEdits: () => void = () => {};

  constructor(ds: DataSource) {
    this.ds = ds;
  }

  save(path: string, content: string): Promise<void> {
    return this.add(path, () => this.ds.saveFile(path, content), { read: async () => content, deletes: false });
  }

  delete(path: string): Promise<void> {
    return this.add(path, () => this.ds.deleteFile!(path), { read: async () => null, deletes: true });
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
      const next = (await read(async () => (server = await this.ds.fetchText(path))))!;
      if (next !== server) await this.ds.saveFile(path, next);
    }, { read, deletes: false });
  }

  /** A step that reads and writes several files: repeated as a whole until it succeeds. */
  run(step: () => Promise<void>): Promise<void> {
    return this.add(`step:${++this.steps}`, step);
  }

  /** The text of `path` with a waiting write in it. */
  read(path: string): Promise<string | null> {
    const server = () => this.ds.fetchText(path);
    return this.entries.get(path)?.file?.read(server) ?? server();
  }

  async readBinary(path: string): Promise<ArrayBuffer | null> {
    const file = this.entries.get(path)?.file;
    if (file?.deletes) return null;
    return file?.bytes ?? fetchBinaryFile(this.ds, path);
  }

  async list(): Promise<string[]> {
    const paths = new Set(await this.ds.listFiles!());
    for (const [path, e] of this.entries) {
      if (e.file?.deletes) paths.delete(path);
      else if (e.file) paths.add(path);
    }
    return [...paths];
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

  /** Try everything that waits now, refused writes included. */
  retry = (): void => {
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
    this.changed();
  };

  get waiting(): boolean {
    return this.entries.size > 0;
  }

  status = (): SaveStatus => {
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
    const run = async () => {
      try {
        await e.send();
        if (current()) this.entries.delete(key);
        e.done();
      } catch (err) {
        console.error(`Save failed (${key}):`, err);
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
