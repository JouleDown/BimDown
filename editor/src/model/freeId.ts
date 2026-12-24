/** Who else may be making new ids in this project right now: an AI run, another window (or nobody can say: no connection). */
export type Sharing = 'ai' | 'windows';
const sharing = new Set<Sharing>();
/** Two characters of this window's own, a letter first */
let own = `${String.fromCharCode(97 + Math.floor(Math.random() * 26))}${Math.floor(Math.random() * 36).toString(36)}`;

/** While others count on too, new ids of this window end in its own two characters (`w-12k4`), so that no two make the same one. */
export function setSharing(who: Sharing, on: boolean): void { if (on) sharing.add(who); else sharing.delete(who); }
/** For tests: several windows in one process. */
export function setWindowId(id: string): void { own = id; }
/** What new ids and file names of this window end in for now, or ''. */
export const windowSuffix = (): string => (sharing.size ? own : '');

/** Ids that no element has now but an undo can bring back (what an AI run deleted, or made before it was undone). */
let reserved: ReadonlySet<string> = new Set();
export function reserveIds(ids: Iterable<string>): void { reserved = new Set(ids); }

/** The next free `{prefix}-{n}` that is not in `used`. */
export function freeId(prefix: string, used: ReadonlySet<string>): string {
  const suffix = windowSuffix(), taken = (id: string) => used.has(id) || reserved.has(id);
  let n = 1;
  while (taken(`${prefix}-${n}`) || taken(`${prefix}-${n}${suffix}`)) n++;
  return `${prefix}-${n}${suffix}`;
}
