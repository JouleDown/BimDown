/**
 * global/typical_floor.csv: which levels are one typical floor, and what was
 * changed on one of them alone. No I/O; the CLI, the editor and the API read
 * and write the table with this.
 */

export const TYPICAL_TABLE = 'typical_floor';
export const TYPICAL_COLUMNS = ['id', 'level_id', 'name', 'element_id', 'field', 'state'] as const;

type CsvRow = Record<string, string>;

/** The id of a row says all it is about: two windows that note the same thing write the same row. */
export function typicalRowId(levelId: string, elementId = '', field = ''): string {
  return ['tf-' + levelId, elementId, field].filter(Boolean).join('.');
}

/** A, B, … Z, A2, …: the first name not taken. */
export function freeTypicalName(taken: ReadonlySet<string>): string {
  for (let i = 0; ; i++) {
    const name = String.fromCharCode(65 + (i % 26)) + (i < 26 ? '' : Math.floor(i / 26) + 1);
    if (!taken.has(name)) return name;
  }
}

const STATES = new Set(['joining', 'leaving', 'check']);

/** Problems of the table itself, as [row index, text]. `levels`: the ids of level.csv. */
export function typicalProblems(rows: readonly CsvRow[], levels: ReadonlySet<string>): [number, string][] {
  const out: [number, string][] = [];
  const floorOf = new Map<string, string>(), floors = new Map<string, number[]>();
  rows.forEach((r, i) => {
    if (r.element_id || !r.level_id || !r.name) return;
    const other = floorOf.get(r.level_id);
    if (other !== undefined && other !== r.name) out.push([i, `level ${r.level_id} is in typical floor ${other} already; a level belongs to one`]);
    if (other === undefined) floorOf.set(r.level_id, r.name);
    if (levels.has(r.level_id)) floors.set(r.name, [...floors.get(r.name) ?? [], i]);
  });
  for (const [name, at] of floors) if (at.length === 1) out.push([at[0], `typical floor ${name} has only this level left; remove its rows`]);
  rows.forEach((r, i) => {
    if (r.level_id && r.id) {
      const id = typicalRowId(r.level_id, r.element_id, r.field);
      if (r.id !== id) out.push([i, `id "${r.id}" must be "${id}" (tf-{level_id}.{element_id}.{field})`]);
    }
    if (r.field && !r.element_id) out.push([i, 'field needs element_id']);
    if (r.element_id && r.level_id && floorOf.get(r.level_id) !== r.name) {
      out.push([i, `level ${r.level_id} is not in typical floor ${r.name}, so nothing on it can be changed alone`]);
    }
    const word = (r.state ?? '').trim().split(' ');
    if (word.length > 1 && !STATES.has(word[0])) out.push([i, `state "${r.state}" must be a time, after joining, leaving or check if at all`]);
  });
  return out.sort((a, b) => a[0] - b[0]);
}

/**
 * The tables of several projects as one, their ids replaced by `remaps`. Levels
 * two projects both have stay in the first one's typical floor; `dropped` names
 * the levels a later project had in another.
 */
export function mergeTypical(tables: readonly { rows: readonly CsvRow[]; remap: ReadonlyMap<string, string> }[]): { rows: CsvRow[]; dropped: string[] } {
  const out = new Map<string, CsvRow>(), floorOf = new Map<string, string>(), names = new Set<string>(), dropped = new Set<string>();
  for (const { rows, remap } of tables) {
    const to = (id: string) => remap.get(id) ?? id;
    const members = new Map<string, string[]>();
    for (const r of rows) if (!r.element_id) members.set(r.name, [...members.get(r.name) ?? [], to(r.level_id)]);
    const nameOf = new Map<string, string>(), mine = new Set<string>();
    for (const [name, levels] of members) {
      const there = [...new Set(levels.map((l) => floorOf.get(l)))];
      // The same floor in both: one. Else the levels that are free, when that still is a floor
      const same = there.length === 1 && there[0] !== undefined && [...floorOf.values()].filter((n) => n === there[0]).length === new Set(levels).size ? there[0] : undefined;
      const free = [...new Set(levels)].filter((l) => !floorOf.has(l));
      if (same === undefined && free.length < 2) { levels.forEach((l) => dropped.add(l)); continue; }
      const as = same ?? (names.has(name) ? freeTypicalName(names) : name);
      if (same === undefined) for (const l of new Set(levels)) if (!free.includes(l)) dropped.add(l);
      names.add(as);
      nameOf.set(name, as);
      for (const l of same === undefined ? free : levels) mine.add(l);
      for (const l of free) if (same === undefined) floorOf.set(l, as);
    }
    for (const r of rows) {
      const level = to(r.level_id), name = nameOf.get(r.name);
      if (name === undefined || !mine.has(level)) continue;
      const element = r.element_id ? to(r.element_id) : '', id = typicalRowId(level, element, r.field);
      if (!out.has(id)) out.set(id, { ...r, id, level_id: level, name, element_id: element });
    }
  }
  return { rows: [...out.values()], dropped: [...dropped] };
}
