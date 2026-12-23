import { discoverLayout, listFiles } from '../utils/fs.js';
import { join } from 'node:path';
import { existsSync } from 'node:fs';
import { readCsv } from '../utils/csv.js';
import { ambiguousRefs } from './model-checks.js';

/** The rows of every table in a level's folder or global/. */
function rowsIn(dir: string): Record<string, string>[] {
  if (!existsSync(dir)) return [];
  return listFiles(dir).filter(f => f.endsWith('.csv')).flatMap(f => { try { return readCsv(join(dir, f)).rows; } catch { return []; } });
}

/** References to an id that exists on the level and in global/ too (the same id with nothing referring to it does no harm). */
export function idWarnings(dir: string): string[] {
  const layout = discoverLayout(dir);
  const global = new Set(rowsIn(layout.globalDir).map(r => r.id));
  return layout.levelDirs.flatMap(d => {
    const rows = rowsIn(d.path);
    return [...ambiguousRefs(rows, new Set(rows.map(r => r.id)), global)].map(([id, from]) =>
      `${d.name}  id "${id}" is on this level and in global/ too: ${from.slice(0, 5).join(', ')}${from.length > 5 ? ` and ${from.length - 5} more` : ''} refer to it and get the one on the level. Give one of the two another id`);
  });
}
