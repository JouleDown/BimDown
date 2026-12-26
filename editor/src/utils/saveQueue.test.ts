/** Edits stay in the save queue, visible to every read, until the source took them. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DataSource, TableBase, TableSave } from './dataSource.ts';
import { queuedDataSource, saveQueue, SaveQueue, savingShown, unsavedQueues } from './saveQueue.ts';
import { stampSpatialZMarker, persistMetadata } from './persist.ts';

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
afterEach(() => { for (const q of unsavedQueues()) q.discard(); vi.useRealTimers(); vi.restoreAllMocks(); });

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

  it.each([403, 413])('a refusal (%i) is not repeated by itself, the edit stays', async status => {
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
    void persistMetadata({}, { client: 'ACME' }, ds);
    void stampSpatialZMarker(ds);
    await vi.advanceTimersByTimeAsync(100);
    failure = null;
    files['project_metadata.json'] = '{"units":"m","project_name":"By the AI","true_north_deg":0}';
    await vi.advanceTimersByTimeAsync(5000);
    expect(JSON.parse(files['project_metadata.json']!)).toEqual({ units: 'm', project_name: 'By the AI', true_north_deg: 0, client: 'ACME', spatial_z: 'absolute' });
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

  it('random writes, deletes and failures: the last one ends up on the server, one request at a time', async () => {
    const tick = (ms: number) => new Promise(r => setTimeout(r, ms));
    let seed = 1;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let round = 0; round < 300; round++) {
      const server = new Map<string, string>();
      let busy = 0, clash = false;
      const op = async (f: () => void) => {
        if (++busy > 1) clash = true;
        await tick(rnd() * 400);
        const fails = rnd() < 0.3;
        if (!fails || rnd() < 0.5) f(); // a failed one may have arrived all the same
        busy--;
        if (fails) throw new Error('net');
      };
      const q = new SaveQueue({
        ...source(),
        fetchText: async p => { await tick(rnd() * 100); return server.get(p) ?? null; },
        saveFile: (p, c) => op(() => server.set(p, c)),
        deleteFile: p => op(() => server.delete(p)),
      });
      let model: string | null = null;
      for (let i = 0; i < 12; i++) {
        const r = rnd(), add = `+${i}`;
        if (r < 0.6) void q.save('f', model = `v${i}`);
        else if (r < 0.8) { model = null; void q.delete('f'); }
        else { model = (model ?? '') + add; void q.update('f', t => ((t ?? '').includes(add) ? t! : (t ?? '') + add)); }
        if (rnd() < 0.2) q.retry();
        await vi.advanceTimersByTimeAsync(rnd() * 300);
      }
      await vi.advanceTimersByTimeAsync(200_000);
      expect([round, clash, q.waiting, server.get('f') ?? null]).toEqual([round, false, false, model]);
    }
  }, 60_000);

  it('bytes take the place of a waiting delete, wait for one under way, and report a failure', async () => {
    const src = source();
    const bytes = new ArrayBuffer(3);
    const log: string[] = [];
    let finish: (() => void) | undefined, refuse = false;
    src.deleteFile = p => { log.push(`delete ${p}`); if (failure) return Promise.reject(new Error('offline')); return new Promise(r => { finish = r; }); };
    src.saveBinary = async p => { log.push(`bytes ${p}`); if (refuse) throw new Error('too large'); };
    const ds = queuedDataSource(src);
    failure = 'offline';
    await ds.deleteFile!('u.pdf');
    expect(await ds.fetchBinary!('u.pdf')).toBeNull();
    failure = null;
    await ds.saveBinary!('u.pdf', bytes);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(log).toEqual(['delete u.pdf', 'bytes u.pdf']);

    void ds.deleteFile!('u.pdf');
    const saved = ds.saveBinary!('u.pdf', bytes);
    await vi.advanceTimersByTimeAsync(0);
    expect(log).toHaveLength(3);
    expect(await ds.fetchBinary!('u.pdf')).toBe(bytes);
    finish!();
    await saved;
    expect(log.slice(2)).toEqual(['delete u.pdf', 'bytes u.pdf']);

    refuse = true;
    await expect(ds.saveBinary!('u.pdf', bytes)).rejects.toThrow('too large');
    expect(saveQueue(ds).waiting).toBe(false);
  });

  it('a project opened again goes on with what waits; nothing is kept once it is saved', async () => {
    const first = queuedDataSource({ ...source(), saveKey: 'p1' });
    failure = 'offline';
    await first.saveFile('a.csv', 'older');
    expect(unsavedQueues()).toEqual([saveQueue(first)]);
    const other = queuedDataSource({ ...source(), saveKey: 'p2' });
    expect(saveQueue(other)).not.toBe(saveQueue(first));
    const again = queuedDataSource({ ...source(), saveKey: 'p1' });
    expect(await again.fetchText('a.csv')).toBe('older');
    failure = null;
    await again.saveFile('a.csv', 'newer');
    await vi.advanceTimersByTimeAsync(60_000);
    expect(files['a.csv']).toBe('newer');
    expect(unsavedQueues()).toEqual([]);
    expect(saveQueue(queuedDataSource({ ...source(), saveKey: 'p1' }))).not.toBe(saveQueue(first));
  });

  it('a refused read is not taken for being offline', async () => {
    const src = source();
    let tries = 0;
    src.fetchText = async () => { tries++; throw Object.assign(new Error('403'), { status: 403 }); };
    const q = saveQueue(queuedDataSource(src));
    void q.run(async () => { await src.fetchText('a.csv'); });
    let ready = false;
    void q.stepsDone().then(() => { ready = true; });
    await vi.advanceTimersByTimeAsync(60_000);
    expect([tries, ready, q.status()]).toEqual([1, true, 'stopped']);
    q.discard();
    expect(unsavedQueues()).toEqual([]);
  });
});

describe('signed out (401)', () => {
  /** A source whose reads are refused too, as the real one. */
  function open() {
    const raw = source();
    const read = raw.fetchText;
    const list = raw.listFiles!;
    const refuse = () => { if (failure === 401) throw Object.assign(new Error('401'), { status: 401 }); };
    raw.fetchText = async p => { refuse(); return read(p); };
    raw.listFiles = async () => { refuse(); return list(); };
    return queuedDataSource(raw);
  }

  it('holds every write without asking again, and sends them once released', async () => {
    const ds = open();
    await ds.fetchText('a.csv');
    failure = 401;
    await ds.saveFile('a.csv', 'one');
    const q = saveQueue(ds);
    expect(q.status()).toBe('held');
    failure = null; // signed in again, not known here yet
    await ds.saveFile('a.csv', 'two');
    q.retry();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(writes).toEqual(['a.csv']);
    expect(files['a.csv']).toBe('old');
    expect(await q.changedOutside()).toBe(false);
    q.release();
    await vi.advanceTimersByTimeAsync(0);
    expect(files['a.csv']).toBe('two');
    expect([q.waiting, q.status()]).toEqual([false, 'ok']);
  });

  it('knows a file changed elsewhere meanwhile, but not from a write of its own whose answer got lost', async () => {
    const ds = open();
    await ds.fetchText('a.csv');
    failure = 401;
    await ds.saveFile('a.csv', 'one');
    await ds.saveFile('a.csv', 'two');
    failure = null;
    files['b.csv'] = 'theirs'; // not a file that waits
    expect(await saveQueue(ds).changedOutside()).toBe(false);
    files['a.csv'] = 'one';
    expect(await saveQueue(ds).changedOutside()).toBe(false);
    files['a.csv'] = 'theirs';
    expect(await saveQueue(ds).changedOutside()).toBe(true);
    files['a.csv'] = 'two'; // the same edit
    expect(await saveQueue(ds).changedOutside()).toBe(false);
  });

  it('a step works on what was last read; its writes wait as data', async () => {
    const ds = open();
    for (const p of await ds.listFiles!()) await ds.fetchText(p);
    failure = 401;
    const q = saveQueue(ds);
    await q.run(async () => { for (const p of await ds.listFiles!()) if (await ds.fetchText(p) !== null) await ds.deleteFile!(p); });
    await q.update('a.csv', text => `${text}+`);
    expect(await q.unsent()).toEqual([
      { path: 'a.csv', text: 'null+', base: ['old'] },
      { path: 'b.csv', text: null, base: ['b'] },
    ]);
    expect(files).toEqual({ 'a.csv': 'old', 'b.csv': 'b' });
  });
});

describe('settled', () => {
  it('true once every edit is stored, those of the autosave included; false when one does not go through', async () => {
    const ds = queuedDataSource(source()), q = saveQueue(ds);
    q.flushEdits = () => { void ds.saveFile('a.csv', 'new'); };
    expect(await q.settled()).toBe(true);
    expect(files['a.csv']).toBe('new');
    failure = 'offline';
    q.flushEdits = () => { void ds.saveFile('a.csv', 'newer'); };
    expect(await q.settled()).toBe(false);
    q.discard();
  });
});

describe('saving what is shown while others write the files', () => {
  const CSV = 'lv-1/wall.csv', GEO = 'lv-1/wall.geojson';
  let saves: Array<[TableSave, TableBase | undefined]>;
  /** A server that keeps to `from`; asked with a base it puts the .csv behind the other's. */
  async function open() {
    saves = [];
    files = { [CSV]: 'v1', [GEO]: 'g1' };
    const ds = queuedDataSource({
      ...source(),
      saveTable: async (_, save, base) => {
        if (failure) throw new TypeError('Failed to fetch');
        saves.push([save, base]);
        const parts = [[CSV, save.csv], [GEO, save.geo]] as const;
        const put = (p: string, t: string | null) => { if (t === null) delete files[p]; else files[p] = t; };
        if (parts.every(([p, x]) => !x || x.from.includes(files[p] ?? null))) { for (const [p, x] of parts) if (x) put(p, x.now); return { clashes: [] }; }
        if (!base) throw Object.assign(new Error('409'), { status: 409, code: 'changed' });
        put(CSV, `${files[CSV]}+${save.csv!.now}`);
        put(GEO, save.geo?.now ?? files[GEO]!);
        return { files: { ...files }, clashes: [{ id: 'w-1', how: 'changed', fields: ['number'] }] };
      },
    });
    const q = saveQueue(ds);
    q.savedForm = async read => new Map([...read].map(([p, t]) => [p, `form of ${t}`]));
    const told = vi.fn(), unread = vi.fn();
    q.onClash = told;
    q.onUnread = unread;
    const show = async () => { const r = q.reading(ds); const seen = [await r.ds.fetchText(CSV), await r.ds.fetchText(GEO)]; r.take(true); return seen; };
    await show();
    const shown = savingShown(ds);
    const save = (csv: string | null, geo: string) => Promise.all([shown.saveFile(GEO, geo), csv === null ? shown.deleteFile!(CSV) : shown.saveFile(CSV, csv)]);
    return { ds, save, q, told, unread, show };
  }

  it('sends both files of a table as one, and puts them into a newer version', async () => {
    const { save, told, unread, show } = await open();
    await save('v2', 'g2');
    expect(saves).toEqual([[{ csv: { now: 'v2', from: ['v1'] }, geo: { now: 'g2', from: ['g1'] } }, undefined]]);
    files[CSV] = 'ai';
    await save('v3', 'g2');
    expect(files).toEqual({ [CSV]: 'ai+v3', [GEO]: 'g2' });
    expect(saves[2]![1]).toEqual({ csv: { base: 'v2', was: 'v2', sent: [] }, geo: { base: 'g2', was: 'g2', sent: [] } });
    expect(told).toHaveBeenCalledWith('lv-1/wall', [{ id: 'w-1', how: 'changed', fields: ['number'] }]);
    // The other's work is to be read now; until then the next save counts from what was sent
    expect(unread).toHaveBeenCalledWith('lv-1/wall');
    await save('v4', 'g2');
    expect(saves[4]![1]!.csv).toEqual({ base: 'v2', was: 'v3', sent: [] });
    await show();
    await save('v5', 'g2');
    expect([files[CSV], saves.length]).toEqual(['v5', 6]);
    await save('v5', 'g2'); // nothing new
    expect(saves).toHaveLength(6);
  });

  it('the first save after a read counts from the file as the editor writes it', async () => {
    const { save } = await open();
    files[CSV] = 'ai';
    await save('v2', 'g1');
    expect(saves[1]![1]).toEqual({ csv: { base: 'v1', was: 'form of v1', sent: [] }, geo: { base: 'g1', was: 'form of g1', sent: [] } });
  });

  it('a save whose answer was lost is known again, also when the edit is taken back', async () => {
    const { ds, save } = await open();
    const api = saveQueue(ds).ds, send = api.saveTable!;
    api.saveTable = async (t, s, b) => { await send(t, s, b); throw new TypeError('Failed to fetch'); };
    await save('v2', 'g2');
    api.saveTable = send;
    await save('v1', 'g1');
    expect(files).toEqual({ [CSV]: 'v1', [GEO]: 'g1' });
    expect(saves[1]).toEqual([{ csv: { now: 'v1', from: ['v1', 'v2'] }, geo: { now: 'g1', from: ['g1', 'g2'] } }, undefined]);
  });

  it('a long offline spell keeps one version sent without an answer, however many edits', async () => {
    const { ds, save } = await open();
    const api = saveQueue(ds).ds, read = api.fetchText;
    api.fetchText = async p => { if (failure) throw new TypeError('Failed to fetch'); return read(p); };
    failure = 'offline';
    for (let n = 1; n <= 50; n++) await save(`v${n}`, `g${n}`);
    files[CSV] = 'ai';
    failure = null;
    await save('last', 'g');
    expect(saves.at(-1)![1]!.csv!.sent).toHaveLength(1);
    expect(files[CSV]).toBe('ai+last');
  });

  it('while a table waits, both its files read as they wait, and what the server has is read once they are through', async () => {
    const { save, q, show, unread } = await open();
    failure = 'offline';
    await save('v2', 'g2');
    failure = null;
    files[CSV] = 'ai';
    expect(await show()).toEqual(['v2', 'g2']);
    q.retry();
    await vi.advanceTimersByTimeAsync(10);
    expect(files[CSV]).toBe('ai+v2');
    expect(unread).toHaveBeenCalledTimes(1);
  });

  it('a file edited again while the other half waits goes with that half', async () => {
    const { ds, save } = await open();
    failure = 'offline';
    await save('v2', 'g2');
    failure = null;
    await savingShown(ds).saveFile(CSV, 'v3');
    expect(files).toEqual({ [CSV]: 'v3', [GEO]: 'g2' });
  });

  it('other writes replace the files as ever: a level taken away, and made again', async () => {
    const { ds, save } = await open();
    files[CSV] = 'ai';
    await Promise.all([ds.deleteFile!(CSV), ds.deleteFile!(GEO)]);
    expect(files).toEqual({});
    await save('new', 'g');
    expect(files).toEqual({ [CSV]: 'new', [GEO]: 'g' });
    expect(saves).toHaveLength(1);
  });
});

it('project details: only what the edit changed is written, and a detail someone else has changed too is told', async () => {
  const ds = queuedDataSource(source());
  files = { 'project_metadata.json': JSON.stringify({ units: 'm', true_north_deg: -20.5, project_name: 'P', client: 'theirs', address: 'the AI', numbering: { door: 'x' } }) };
  const told = vi.fn();
  saveQueue(ds).onClash = told;
  await persistMetadata({ project_name: 'P' }, { project_name: 'P', project_number: ' 7 ', numbering: { wall: 'y' } }, ds);
  expect(JSON.parse(files['project_metadata.json']!)).toEqual({ units: 'm', true_north_deg: -20.5, project_name: 'P', client: 'theirs', address: 'the AI', project_number: '7', numbering: { door: 'x', wall: 'y' } });
  expect(told).not.toHaveBeenCalled();
  await persistMetadata({ client: 'old' }, { client: 'mine' }, ds);
  expect(JSON.parse(files['project_metadata.json']!).client).toBe('mine');
  expect(told).toHaveBeenCalledExactlyOnceWith('project_metadata', [{ id: 'client', how: 'changed', fields: [] }]);
});
