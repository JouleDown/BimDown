import { join } from 'node:path';
import { existsSync } from 'node:fs';
import { discoverLayout } from '../utils/fs.js';
import { readCsv } from '../utils/csv.js';
import { metersToProject } from '../utils/units.js';

/**
 * Wall tops attached to an id several levels have, none of them the wall's own
 * level or the one its top is on, nor one near its top: nothing says which is
 * meant, so the wall keeps its own top.
 */
export function attachWarnings(dir: string): string[] {
  const layout = discoverLayout(dir);
  const rows = (path: string) => { try { return existsSync(path) ? readCsv(path).rows : []; } catch { return []; } };
  const z = new Map(rows(join(layout.globalDir, 'level.csv')).map((r) => [r.id, Number(r.elevation) || 0]));
  const dirs = [{ name: 'global', path: layout.globalDir }, ...layout.levelDirs];
  const on = new Map<string, string[]>();
  for (const d of dirs) for (const t of ['roof', 'slab', 'structure_slab']) for (const r of rows(join(d.path, `${t}.csv`))) on.set(r.id, [...on.get(r.id) ?? [], d.name]);
  const half = metersToProject(dir, 1.5);
  const out: string[] = [];
  for (const d of dirs) for (const t of ['wall', 'structure_wall']) for (const w of rows(join(d.path, `${t}.csv`))) {
    const named = on.get(w.top_attach_id ?? '') ?? [];
    if (named.length < 2) continue;
    const own = d.name === 'global' ? w.base_level_id : d.name, base = z.get(own ?? '') ?? 0;
    const above = [...z].filter(([, e]) => e > base + 1e-6).sort((a, b) => a[1] - b[1])[0];
    const top = z.has(w.top_level_id ?? '') ? w.top_level_id : above?.[0];
    const height = (z.get(top ?? '') ?? base) + (Number(w.top_offset) || 0);
    if (named.some((l) => l === own || l === top || l === 'global' || (z.has(l) && Math.abs(z.get(l)! - height) < half))) continue;
    out.push(`${d.name}/${t}.csv  ${w.id}: top_attach_id "${w.top_attach_id}" is on ${named.join(', ')}, none of them the wall's level or the level its top is on; the wall keeps its own top`);
  }
  return out;
}
