/** Which cells of a schedule can be edited, and which elements an edit reaches: the fields of the properties panel, nothing calculated. */
import { getElementModule } from '../elements/registry.ts';
import { PROPERTY_FIELD_DEFS, type PropertyField } from '../elements/_propertyFields.ts';
import { isTypedTable } from '../model/types/catalog.ts';
import { VERTICAL } from './quantities.ts';
import type { ScheduleRow } from './schedules.ts';

/** Columns that show a field as it is stored (under another name). */
const FIELDS: Record<string, string | ((table: string) => string)> = {
  number: 'number', name: 'name', material: 'material', width: 'width', height: 'height', base_offset: 'base_offset', operation: 'operation',
  thickness: 'thickness', function: 'function', shape: 'shape', system_type: 'system_type', kind: 'kind', grade: 'material_grade',
  insulation: 'insulation_thickness', qheight: 'height', mounting: 'base_offset',
  device_type: table => (table === 'equipment' ? 'equipment_type' : 'terminal_type'),
};

/** The element's type, picked from the project's types. */
export const TYPE_COLUMN = 'type_name';

export interface CellTarget { sid: string; id: string; levelId: string; table: string }

/** The field a column shows for elements of a table; null where the value is calculated or read-only. */
export function fieldOfColumn(column: string, table: string): PropertyField | null {
  const f = FIELDS[column], key = typeof f === 'function' ? f(table) : f;
  if (!key) return null;
  // A wall or column has a height, though its file names a top level and an offset
  if (key === 'height' && VERTICAL.has(table)) return PROPERTY_FIELD_DEFS.height;
  if (column === 'qheight') return null;
  const field = getElementModule(table)?.propertyFields.find(x => x.key === key);
  return field && field.type !== 'readonly' ? field : null;
}

/** An element of global/ is edited in its own place, a door of a curtain wall through the wall. */
const own = (r: CellTarget) => r.levelId !== 'global' && !r.id.includes('#');

/** `rows`: those one edit of `column` would reach. */
function targetsAmong(rows: readonly CellTarget[], column: string): CellTarget[] {
  const out = rows.filter(r => own(r) && (column === TYPE_COLUMN ? isTypedTable(r.table) && !!getElementModule(r.table) : !!fieldOfColumn(column, r.table)));
  // A type belongs to one kind of element; a number to one element
  if (column === TYPE_COLUMN && new Set(out.map(r => r.table)).size > 1) return [];
  return column === 'number' && rows.length > 1 ? [] : out;
}

/**
 * What an edit of `column` in a row changes: the row, every row picked with
 * it, or all a collapsed row stands for. Empty: the cell cannot be edited.
 * The picked rows share one answer per column: a table asks for every cell.
 */
export function cellTargeter(picked: readonly ScheduleRow[]): (row: ScheduleRow, column: string) => CellTarget[] {
  const together = new Set(picked.length > 1 ? picked.map(r => r.sid) : []);
  const all = together.size > 0 ? picked.flatMap((r): CellTarget[] => r.members ?? [r]) : [];
  const shared = new Map<string, CellTarget[]>();
  return (row, column) => {
    if (!together.has(row.sid)) return targetsAmong(row.members ?? [row], column);
    let out = shared.get(column);
    if (!out) shared.set(column, out = targetsAmong(all, column));
    return out;
  };
}
