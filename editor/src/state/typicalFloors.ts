/**
 * A level copied several times at once, each copy right above the last: their
 * names, heights and what the levels above become. Pure, for the dialog's
 * preview and the edit alike.
 */
import type { Level } from '../types.ts';
import { freeLevelIds } from './levelEdits.ts';
import type { EditorState } from './editorTypes.ts';

export const MAX_COPIES = 50;

const round = (v: number) => Math.round(v * 1e6) / 1e6;
const byElevation = (levels: readonly Level[]) => [...levels].sort((a, b) => a.elevation - b.elevation);

/** The storey a default name stands for: Level 3 → 3, Ground Floor → 1; a drawing or IFC in Chinese writes them as 3 层 and 首层. */
function storeyOf(name: string | undefined): number | null {
  if (name === 'Ground Floor' || name === '首层') return 1;
  const m = /^(?:Level (\d+)|(\d+) 层)$/.exec(name ?? '');
  return m ? Number(m[1] ?? m[2]) : null;
}
const numberOf = (l: Level) => (/^\d+$/.test(l.number) ? Number(l.number) : null);
const storeyName = (n: number, like: string) => (/层$/.test(like) ? `${n} 层` : `Level ${n}`);

/** The default name of the next level: one up from the highest numbered one. */
export function nextLevelName(levels: readonly Level[]): string {
  const free = Math.max(0, ...levels.map(l => storeyOf(l.name) ?? 0)) + 1;
  return `Level ${free}`;
}

/** `first`, then as many as asked: T3, T4, T5; without a number "Lab", "Lab 2", "Lab 3". Names in use are passed over. `atEnd`: only a number at the end counts. */
export function nameSeries(first: string, count: number, used: ReadonlySet<string>, atEnd = false): string[] {
  const m = (atEnd ? /^(.*?)(\d+)()$/ : /^(.*?)(\d+)(\D*)$/).exec(first);
  const out = [first];
  for (let i = m ? Number(m[2]) + 1 : 2; out.length < count; i++) {
    const name = m ? `${m[1]}${String(i).padStart(m[2].length, '0')}${m[3]}` : `${first} ${i}`;
    if (!used.has(name)) out.push(name);
  }
  return out;
}

export interface TypicalFloors {
  copies: Level[];
  /** The other levels as they will be: those above moved up, default names counting on. */
  others: Level[];
  /** Levels above whose default name counts on. */
  renamed: { from: Level; to: Level }[];
}

/** The storey height a copy of the level gets: the level's own, else (nothing above it) that of the one below. */
export function storeyHeight(levels: readonly Level[], levelId: string): number | null {
  const sorted = byElevation(levels), i = sorted.findIndex(l => l.id === levelId);
  const height = (k: number) => (sorted[k] && sorted[k + 1] ? round(sorted[k + 1].elevation - sorted[k].elevation) : 0);
  return height(i) || height(i - 1) || null;
}

/**
 * `count` copies of a level above it, `height` each. Copies of Level 2 are
 * Level 3, Level 4 …, and default names above count on; any other name gets
 * `copyName` (a name the user gave is never changed). `typed`: the name for
 * the first copy, as the user wrote it.
 */
export function typicalFloors(
  state: Pick<EditorState, 'project' | 'history'>, levelId: string, count: number, height: number,
  copyName: (level: Level) => string, typed?: string,
): TypicalFloors | null {
  const levels = state.project?.levels ?? [];
  const src = levels.find(l => l.id === levelId);
  if (!src) return null;
  const above = byElevation(levels).filter(l => l.elevation > src.elevation);
  const first = src.elevation + (above[0] ? above[0].elevation - src.elevation : height);

  const own = storeyOf(src.name);
  const higher = above.map(l => storeyOf(l.name)).filter(n => n !== null);
  const lower = levels.filter(l => l.elevation <= src.elevation).map(l => storeyOf(l.name)).filter(n => n !== null);
  // Counts on when the default names run upwards here
  const counts = typed === undefined && own !== null && lower.every(n => n <= own) && higher.every(n => n > own);
  const shift = counts && higher.length > 0 ? Math.max(0, own + count + 1 - Math.min(...higher)) : 0;

  const others = levels.map(l => {
    if (!above.includes(l)) return l;
    const n = storeyOf(l.name), moved = { ...l, elevation: round(l.elevation + count * height) };
    return n === null || shift === 0 ? moved : { ...moved, name: storeyName(n + shift, l.name) };
  });
  const used = new Set(others.map(l => l.name));
  const names = counts ? Array.from({ length: count }, (_, i) => storeyName(own + 1 + i, src.name)) : nameSeries(typed ?? copyName(src), count, used, typed === undefined);

  // Rooms and doors are numbered after the level's number (D301): those count on upwards too, where they do now
  const n = numberOf(src);
  const numbersUp = above.map(numberOf).filter(v => v !== null);
  const inOrder = n !== null && numbersUp.every(v => v > n) && levels.every(l => above.includes(l) || (numberOf(l) ?? 0) <= n);
  const up = inOrder && numbersUp.length > 0 ? Math.max(0, n + count + 1 - Math.min(...numbersUp)) : 0;
  const counted = others.map(l => { const v = numberOf(l); return up > 0 && v !== null && l.elevation > src.elevation ? { ...l, number: String(v + up) } : l; });
  const { ids, numbers: free } = freeLevelIds(state, count, new Set(counted.map(l => l.number)));
  const copies = names.map((name, i): Level => ({ id: ids[i], number: inOrder ? String(n + 1 + i) : free[i], name, elevation: round(first + i * height) }));
  return { copies, others: counted, renamed: levels.flatMap((l, i) => (l.name !== counted[i].name ? [{ from: l, to: counted[i] }] : [])) };
}
