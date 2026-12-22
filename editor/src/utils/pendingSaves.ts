import type { DataSource } from './dataSource.ts';

const inFlight = new WeakMap<DataSource, Set<Promise<void>>>();

/** `ds` with its writes and deletes counted, so a reload can wait for them (savesSettled). */
export function trackSaves(ds: DataSource): DataSource {
  const running = new Set<Promise<void>>();
  const track = (p: Promise<void>): Promise<void> => {
    const done: Promise<void> = p.then(() => {}, () => {}).then(() => { running.delete(done); });
    running.add(done);
    return p;
  };
  const tracked: DataSource = Object.create(ds);
  tracked.saveFile = (path, content) => track(ds.saveFile(path, content));
  if (ds.deleteFile) tracked.deleteFile = path => track(ds.deleteFile!(path));
  inFlight.set(tracked, running);
  return tracked;
}

/** Resolves once no write is in flight: what is read next includes them. */
export async function savesSettled(ds: DataSource): Promise<void> {
  const running = inFlight.get(ds);
  while (running && running.size > 0) await Promise.all(running);
}
