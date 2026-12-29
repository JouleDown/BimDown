import type { ResolvedTable } from '../schema/types.js';
import type { CsvData } from '../utils/csv.js';
import type { IdRegistry } from './ids.js';
import { ID_PREFIXES } from '../schema/registry.js';

/** References that stay on their level: they go to an element of it or of global/ (`group_id`: groups.ts; a device may be on a circuit of another level). */
const SAME_LEVEL = new Set(['host_id', 'beam_system_id']);

export function validateReferences(
  path: string,
  table: ResolvedTable,
  data: CsvData,
  idRegistry: IdRegistry,
): string[] {
  const issues: string[] = [];
  const level = path.split('/')[0];
  const refFields = table.csvFields.filter((f) => f.type === 'reference');

  for (let i = 0; i < data.rows.length; i++) {
    const row = data.rows[i];
    for (const f of refFields) {
      const val = row[f.name];
      if (!val) continue; // empty is OK if not required (required check handles that)

      const entry = idRegistry.allIds.get(val);
      if (!entry) {
        issues.push(`${path}:${i + 2}  ${f.name} "${val}" references non-existent id`);
        continue;
      }

      if (level !== 'global' && SAME_LEVEL.has(f.name) && !idRegistry.ids.has(`${level}/${val}`) && !idRegistry.ids.has(`global/${val}`)) {
        issues.push(`${path}:${i + 2}  ${f.name} "${val}" is not on ${level} or in global/ (only on ${entry.path.split('/')[0]} or another level)`);
        continue;
      }

      // If reference specifies a target table, validate prefix
      if (f.reference && f.reference !== 'element') {
        const expectedPrefix = ID_PREFIXES[f.reference];
        if (expectedPrefix && !val.startsWith(expectedPrefix + '-')) {
          issues.push(
            `${path}:${i + 2}  ${f.name} "${val}" should reference ${f.reference} (prefix "${expectedPrefix}-")`,
          );
        }
      }
    }
  }

  return issues;
}
