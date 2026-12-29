/** global/typical_floor.csv beyond headers and references: its levels, its ids, floors of one level. */
import { TYPICAL_TABLE, typicalProblems } from '../typical/table.js';
import type { CsvData } from '../utils/csv.js';

export function validateTypical(table: CsvData | null, levels: CsvData | null): string[] {
  if (!table) return [];
  return typicalProblems(table.rows, new Set(levels?.rows.map((r) => r.id)))
    .map(([i, text]) => `global/${TYPICAL_TABLE}.csv:${i + 2}  ${text}`);
}
