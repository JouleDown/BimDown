import { parseCsv } from '../utils/csv.ts';
import type { ProjectFileMap } from './memory.ts';

/**
 * Files the model's tables point at (underlay drawings, `mesh_file` GLBs) that
 * are not among `present` (default: `files` itself).
 */
export function missingProjectFiles(files: ProjectFileMap, present: Iterable<string> = files.keys()): string[] {
  const have = new Set(present);
  const missing = new Set<string>();
  for (const [path, content] of files) {
    if (typeof content !== 'string' || !path.endsWith('.csv')) continue;
    const column = path === 'global/underlay.csv' ? 'file' : 'mesh_file';
    if (!content.includes(column)) continue;
    for (const row of parseCsv(content)) {
      if (row[column] && !have.has(row[column])) missing.add(row[column]);
    }
  }
  return [...missing];
}
