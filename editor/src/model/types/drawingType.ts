/**
 * The type a placement tool starts with (Revit: the last type used for that
 * category, else the first in the catalog). Projects whose types are not
 * written yet (the starter catalog is only offered) start untyped, as before.
 */
import { findType, retypeAttrs, typesForInstanceTable, type TypeCatalog } from './catalog.ts';

const STORE_KEY = 'bimdown:lastTypes';
let lastUsed: Map<string, string> | null = null;

/** Last type per category, kept across sessions (localStorage; memory only where unavailable). */
function store(): Map<string, string> {
  if (lastUsed) return lastUsed;
  lastUsed = new Map();
  try {
    const raw = globalThis.localStorage?.getItem(STORE_KEY);
    if (raw) for (const [k, v] of Object.entries(JSON.parse(raw) as Record<string, string>)) if (typeof v === 'string') lastUsed.set(k, v);
  } catch { /* unavailable or corrupt: start empty */ }
  return lastUsed;
}

/** Remember the type last used for a category: picked for its placement tool or given to an element. */
export function rememberDrawingType(instanceTable: string, typeId: string): void {
  const m = store();
  m.set(instanceTable, typeId);
  try { globalThis.localStorage?.setItem(STORE_KEY, JSON.stringify(Object.fromEntries(m))); } catch { /* quota / private mode */ }
}

/** Drawing attrs for `typeId`: type_id plus the type's parameter values. */
export function drawingAttrsForType(
  instanceTable: string,
  attrs: Record<string, string>,
  typeId: string,
  catalog: TypeCatalog | undefined,
): Record<string, string> {
  if (!typeId) {
    const next = { ...attrs };
    delete next.type_id;
    return next;
  }
  return retypeAttrs(instanceTable, attrs, typeId, catalog);
}

/** Roof types carry no shape, only a build-up; their names say what it is for. */
const FLAT_ROOF = /flat|平/i, PITCHED_ROOF = /pitch|坡/i;

/** A flat build-up on a pitched roof, or tiles on a flat one. */
function wrongRoof(instanceTable: string, attrs: Record<string, string>, t: { id: string; name: string }): boolean {
  if (instanceTable !== 'roof') return false;
  // (a dormer names no roof type, but has a slope)
  if (!attrs.roof_type && !(parseFloat(attrs.slope ?? '') > 0)) return false;
  return (attrs.roof_type === 'flat' ? PITCHED_ROOF : FLAT_ROOF).test(`${t.id} ${t.name}`);
}

/** The type to go on with when the one there is a flat build-up on a roof now pitched, or tiles on one now flat; undefined: it stays. */
export function typeForShape(instanceTable: string, attrs: Record<string, string>, catalog: TypeCatalog | undefined): string | undefined {
  const now = findType(catalog, attrs.type_id);
  if (!now || !wrongRoof(instanceTable, attrs, now)) return undefined;
  const suited = typesForInstanceTable(catalog, instanceTable).filter(t => !wrongRoof(instanceTable, attrs, t));
  return (suited.find(t => t.id === store().get(instanceTable)) ?? suited[0])?.id;
}

export function withDefaultDrawingType(
  instanceTable: string,
  attrs: Record<string, string>,
  catalog: TypeCatalog | undefined,
): Record<string, string> {
  // A tool variant that fixes the kind (pad / pile / strip foundation) starts with a type of that kind.
  const fits = (t: { values: Record<string, string> }) => !attrs.kind || !t.values.kind || t.values.kind === attrs.kind;
  let candidates = typesForInstanceTable(catalog, instanceTable).filter(fits);
  if (candidates.length === 0) return attrs;
  const suited = candidates.filter(t => !wrongRoof(instanceTable, attrs, t));
  if (suited.length) candidates = suited;
  const remembered = store().get(instanceTable);
  if (remembered === '') return attrs; // the user chose "no type" for this tool
  const r = remembered ? findType(catalog, remembered) : undefined;
  const t = (r && candidates.some(c => c.id === r.id) ? r : undefined) || (catalog?.saved ? candidates[0] : undefined);
  return t ? drawingAttrsForType(instanceTable, attrs, t.id, catalog) : attrs;
}
