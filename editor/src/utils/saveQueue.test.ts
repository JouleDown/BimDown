/** Edits stay in the save queue, visible to every read, until the source took them. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DataSource } from './dataSource.ts';
import { queuedDataSource, saveQueue } from './saveQueue.ts';
import { stampSpatialZMarker, persistMetadataFields } from './persist.ts';

let files: Record<string, string>;
/** What the next requests answer: a status, 'offline', or nothing (they work). */
let failure: number | 'offline' | null;
let writes: string[];

function source(): DataSource {
  const check = () => {
    if (failure === 'offline') throw new TypeError('Failed to fetch');
    if (failure) throw Object.assign(new Error(String(failure)), { status: failure });
  };
  return {
    fetchText: async p => { if (failure === 'offline') check(); return files[p] ?? null; },
    listFiles: async () => Object.keys(files),
    saveFile: async (p, c) => { writes.push(p); check(); files[p] = c; },
    deleteFile: async p => { writes.push(p); check(); delete files[p]; },
    watchChanges: () => () => {},
    resolveUrl: async p => p,
  };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  files = { 'a.csv': 'old', 'b.csv': 'b' };
  failure = null;
  writes = [];
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe('SaveQueue', () => {
  it('reads and lists see a write that failed, until it is through', async () => {
    const ds = queuedDataSource(source());
    failure = 'offline';
    await ds.saveFile('a.csv', 'mine');
    await ds.deleteFile!('b.csv');
    await ds.saveFile('c.csv', 'new');
    failure = null;
    expect([await ds.fetchText('a.csv'), await ds.fetchText('b.csv')]).toEqual(['mine', null]);
    expect((await ds.listFiles!()).sort()).toEqual(['a.csv', 'c.csv']);
    expect(files).toEqual({ 'a.csv': 'old', 'b.csv': 'b' });
    await vi.advanceTimersByTimeAsync(600);
    expect(files).toEqual({ 'a.csv': 'mine', 'c.csv': 'new' });
    expect(saveQueue(ds).waiting).toBe(false);
  });

  it('keeps trying while offline, and says so after the second failure', async () => {
    const ds = queuedDataSource(source());
    const q = saveQueue(ds);
    failure = 'offline';
    await ds.saveFile('a.csv', 'mine');
    expect(q.status()).toBe('ok');
    await vi.advanceTimersByTimeAsync(600);
    expect(q.status()).toBe('retrying');
    await ds.saveFile('a.csv', 'newer'); // edited again: still not saved
    expect(q.status()).toBe('retrying');
    await vi.advanceTimersByTimeAsync(3_600_000);
    expect(q.status()).toBe('retrying');
    failure = null;
    await vi.advanceTimersByTimeAsync(31_000);
    expect([q.status(), files['a.csv']]).toEqual(['ok', 'newer']);
  });

  it.each([401, 403, 413])('a refusal (%i) is not repeated by itself, the edit stays', async status => {
    const ds = queuedDataSource(source());
    const q = saveQueue(ds);
    failure = status;
    await ds.saveFile('a.csv', 'mine');
    await vi.advanceTimersByTimeAsync(3_600_000);
    expect(writes).toHaveLength(1);
    expect([q.status(), await ds.fetchText('a.csv')]).toEqual(['stopped', 'mine']);
    failure = null;
    q.retry();
    await vi.advanceTimersByTimeAsync(0);
    expect([q.status(), files['a.csv']]).toEqual(['ok', 'mine']);
  });

  it('a server that keeps failing (500) is given up on', async () => {
    const ds = queuedDataSource(source());
    failure = 500;
    await ds.saveFile('a.csv', 'mine');
    await vi.advanceTimersByTimeAsync(3_600_000);
    expect(writes).toHaveLength(8);
    expect(saveQueue(ds).status()).toBe('stopped');
  });

  it('one write of a file at a time, the last one wins', async () => {
    const src = source();
    const finish: (() => void)[] = [];
    src.saveFile = (p, c) => new Promise(r => { writes.push(c); finish.push(() => { files[p] = c; r(); }); });
    const ds = queuedDataSource(src);
    void ds.saveFile('a.csv', '1');
    void ds.saveFile('a.csv', '2');
    void ds.saveFile('a.csv', '3');
    expect(writes).toEqual(['1']);
    finish[0]!();
    await vi.advanceTimersByTimeAsync(0);
    expect(writes).toEqual(['1', '3']);
    finish[1]!();
    await vi.advanceTimersByTimeAsync(0);
    expect(files['a.csv']).toBe('3');
  });

  it('changes of the metadata file add up, on what the file holds when written', async () => {
    const ds = queuedDataSource(source());
    failure = 'offline';
    void persistMetadataFields({ client: 'ACME' }, ds);
    void stampSpatialZMarker(ds);
    await vi.advanceTimersByTimeAsync(100);
    failure = null;
    files['project_metadata.json'] = '{"units":"m","project_name":"By the AI"}';
    await vi.advanceTimersByTimeAsync(5000);
    expect(JSON.parse(files['project_metadata.json']!)).toEqual({ units: 'm', project_name: 'By the AI', client: 'ACME', spatial_z: 'absolute' });
  });

  it('a step of several files is repeated as a whole; reads wait for it', async () => {
    const ds = queuedDataSource(source());
    const q = saveQueue(ds);
    let tries = 0, ready = false;
    void q.run(async () => { if (++tries < 3) throw new Error('offline'); });
    void q.stepsDone().then(() => { ready = true; });
    await vi.advanceTimersByTimeAsync(600);
    expect([tries, ready]).toEqual([2, false]);
    await vi.advanceTimersByTimeAsync(1100);
    expect([tries, ready]).toEqual([3, true]);
  });
});
