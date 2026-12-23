import type { TakenIds } from '../model/ids.ts';

/** Ids in use, for a test without a whole editor state (its map of elements, or ids). */
export const taken = (used: ReadonlyMap<string, unknown> | Iterable<string> = []): TakenIds =>
  new Set(used instanceof Map ? used.keys() : (used as Iterable<string>)) as TakenIds;
