/**
 * Copies that would land exactly on an identical element (pasted in the same
 * place, copied to a level twice): two in one spot look like one and count
 * double, so the copy is left out and what refers to it uses the one there.
 */
import type { CanonicalElement } from './elements.ts';

/** Attributes in which two identical elements may differ: names, and references that a copy rewrites. */
const REFS = ['host_id', 'group_id', 'beam_system_id', 'top_attach_id', 'circuit_id', 'boundary_walls', 'start_ref', 'end_ref', 'from', 'to'];
const OWN = new Set(['id', 'number', 'name', 'pinned', 'door_numbers', 'level_id', 'base_level_id', 'top_level_id', ...REFS]);

const r3 = (v: number) => Math.round(v * 1000) / 1000 + 0;
const num = (v: string) => (v.trim() !== '' && Number.isFinite(Number(v)) ? String(r3(Number(v))) : v);

function signature(el: CanonicalElement): string {
  const { start, end, arc, position, vertices, holes, startZ, endZ } = el as unknown as Record<string, unknown>;
  const attrs = Object.entries(el.attrs).filter(([k, v]) => v && num(v) !== '0' && !OWN.has(k)).map(([k, v]) => `${k}=${num(v)}`).sort();
  return JSON.stringify([el.tableName, start, end, arc, position, vertices, holes, startZ, endZ, attrs], (_, v) => (typeof v === 'number' ? r3(v) : v));
}

/** `list` without the elements `there` already has; `same`: each one left out → the one in its place. */
export function withoutStacked(list: readonly CanonicalElement[], there: Iterable<CanonicalElement>): { elements: CanonicalElement[]; same: Map<string, string> } {
  const same = new Map<string, string>();
  const tables = new Set(list.map(el => el.tableName));
  const existing = new Map<string, string>();
  // (a group's row has no place of its own: it goes when all its members do)
  for (const el of there) if (tables.has(el.tableName) && el.tableName !== 'model_group') existing.set(signature(el), el.id);
  for (const el of list) {
    const id = el.tableName === 'model_group' ? undefined : existing.get(signature(el));
    if (id) same.set(el.id, id);
  }
  if (same.size === 0) return { elements: [...list], same };
  const left = list.filter(el => !same.has(el.id));
  const elements = left.filter(el => el.tableName !== 'model_group' || left.some(m => m.attrs.group_id === el.id)).map(el => {
    const attrs = { ...el.attrs };
    // "w-3", "w-3:port", "w-3;w-4"
    for (const k of REFS) if (attrs[k]) attrs[k] = attrs[k].split(';').map(ref => ref.replace(/^[^:@;/]+/, id => same.get(id) ?? id)).join(';');
    const hostId = el.hostId && (same.get(el.hostId) ?? el.hostId);
    return { ...el, attrs, ...(hostId ? { hostId } : {}) };
  });
  return { elements, same };
}
