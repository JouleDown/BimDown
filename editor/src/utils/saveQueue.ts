import type { DataSource } from './dataSource.ts';

/**
 * Every write of the editor waits here until the data source has taken it. A
 * failed one is tried again; until then reads through the wrapped source
 * (queuedDataSource) see it, so nothing read from outside can put an older
 * version over an edit. One write per file: a newer one replaces a waiting one.
 */
interface Entry {
  send: () => Promise<void>;
  /** What the file holds once this is written (null: deleted), from what is on the server. */
  file?: { read: (server: () => Promise<string | null>) => Promise<string | null>; deletes: boolean };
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
  private readonly ds: DataSource;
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

const queues = new WeakMap<DataSource, SaveQueue>();

/** The save queue of a data source (the wrapped one's own, or one made on demand). */
export function saveQueue(ds: DataSource): SaveQueue {
  let q = queues.get(ds);
  if (!q) queues.set(ds, q = new SaveQueue(ds));
  return q;
}

/** `ds` with its text writes going through a save queue, and its reads seeing what waits there. */
export function queuedDataSource(ds: DataSource): DataSource {
  const q = new SaveQueue(ds);
  const out: DataSource = Object.create(ds);
  out.fetchText = path => q.read(path);
  out.saveFile = (path, content) => q.save(path, content);
  if (ds.deleteFile) out.deleteFile = path => q.delete(path);
  if (ds.listFiles) out.listFiles = () => q.list();
  queues.set(out, q);
  return out;
}
