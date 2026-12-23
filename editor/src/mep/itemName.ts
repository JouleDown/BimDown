import { metre } from '../annotation/geometry.ts';
import { formatMepSize } from './sizes.ts';
import { portLabel } from './portLabel.ts';
import type { MepProblem } from './mepCheck.ts';
import { ACCESSORY_KIND_OPTIONS, EQUIPMENT_TYPE_OPTIONS, TERMINAL_TYPE_OPTIONS } from '../elements/_options.ts';
import { placeName, systemLabel } from '../model/displayNames.ts';
import type { CanonicalElement } from '../model/elements.ts';
import { isMepLineTable } from '../model/mepTopology.ts';
import { sizeLabel } from '../schedule/schedules.ts';
import type { ProjectData, ProjectUnit } from '../types.ts';
import { formatLength } from '../utils/units.ts';
import { parsePortRef } from '../utils/portRef.ts';

type T = (key: string, vars?: Record<string, unknown>) => string;
/** What the names are read from: the open level, and the project for the others. */
export interface Names { t: T; elements: ReadonlyMap<string, CanonicalElement>; project: ProjectData | null; unit: ProjectUnit }

const TYPES = { equipment: ['equipment_type', EQUIPMENT_TYPE_OPTIONS], terminal: ['terminal_type', TERMINAL_TYPE_OPTIONS], mep_node: ['kind', ACCESSORY_KIND_OPTIONS] } as const;

/** An element as the plan has it: its mark or name, else the system and size of a run or what kind of device it is; never its id. */
export function itemName({ t, elements, project, unit }: Names, id: string, scope?: string): string {
  const el = scope ? undefined : elements.get(id);
  if (!el) {
    const row = project?.floors.get(scope ?? '')?.layers.map(l => l.csvRows.get(id)).find(Boolean) ?? project?.globalLayers.map(l => l.csvRows.get(id)).find(Boolean);
    return row?.number || placeName(row?.name ?? '');
  }
  const a = el.attrs, mark = a.number || placeName(a.name ?? '');
  if (mark) return mark;
  if (isMepLineTable(el.tableName)) return [a.system_type, formatMepSize(el.tableName, a.shape ?? '', (parseFloat(a.size_x) || 0) / metre(), (parseFloat(a.size_y) || 0) / metre(), { material: a.material, unit })].filter(Boolean).join(' ');
  const [key, options] = TYPES[el.tableName as keyof typeof TYPES] ?? [];
  const label = key && a[key] !== 'other' && options!.find(o => o.value === a[key])?.label;
  return label && a[key!] ? t(`option.${label}`, { defaultValue: label }) : a.system_type || sizeLabel(el, unit);
}

/** The same with what it is before it: 设备 AHU-1. */
export function itemTitle(names: Names, table: string, id: string, scope?: string): string {
  return `${names.t(`layer.${table}`)} ${itemName(names, id, scope)}`.trim();
}

/** What is wrong with the element a problem is listed under. */
export function problemText(names: Names, p: MepProblem): string {
  const { t, elements, project, unit } = names;
  if (!p.key) return p.message;
  const vars: Record<string, unknown> = { ...p.vars }, title = (id: string) => { const el = elements.get(id); return el ? itemTitle(names, el.tableName, id) : id; };
  const system = (code: string) => { const def = project?.mepSystems.find(s => s.system_type === code); return systemLabel(def ?? { system_type: code }); };
  const portOf = (host: string, name: string) => [...elements.values()].find(el => el.tableName === 'connector' && (el.hostId || el.attrs.host_id) === host && el.attrs.name === name);
  // Sizes come in project units ("0.45×0.3"): on screen as everywhere else
  for (const k of ['size', 'portSize']) {
    const n = String(vars[k] ?? '').match(/[\d.]+/g)?.map(v => Number(v) / metre());
    if (n?.[0]) vars[k] = formatMepSize(String(vars.table), n[1] ? 'rect' : 'round', n[0], n[1] ?? n[0], { unit });
  }
  for (const k of ['d', 'length']) if (vars[k] !== undefined) vars[k] = formatLength(Number(vars[k]), unit);
  for (const k of ['host', 'other']) if (vars[k]) vars[k] = title(String(vars[k]));
  if (vars.port !== undefined) { const port = portOf(p.id, String(vars.port)); if (port) vars.port = portLabel(port, project) || vars.port; }
  const ref = parsePortRef(String(vars.ref ?? ''));
  if (ref?.portName) vars.ref = [title(ref.hostId), system(portOf(ref.hostId, ref.portName)?.attrs.system_type || ref.portName)].join(' ');
  for (const k of ['system', 'portSystem']) if (vars[k]) vars[k] = system(String(vars[k]));
  if (vars.domain) vars.domain = t(`mep.domain.${String(vars.domain)}`, { defaultValue: String(vars.domain) });
  if (vars.tables) vars.tables = String(vars.tables).split(' / ').map(x => t(`mep.table.${x}`, { defaultValue: x })).join(' / ');
  return t(`mep.msg.${p.key}`, { ...vars, defaultValue: p.message });
}
