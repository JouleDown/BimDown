/** The accessory tool's choice for ducts (its `kind` is the one for pipes): a click puts in what the run under it takes. */
export const DUCT_KIND_KEY = '__kind_duct';

/** The accessory a click on a run of `table` puts in; null: none goes there. */
export function accessoryFor(table: string, attrs: Record<string, string>): string | null {
  return table === 'duct' ? attrs[DUCT_KIND_KEY] || 'damper' : table === 'pipe' ? attrs.kind || 'gate_valve' : null;
}
