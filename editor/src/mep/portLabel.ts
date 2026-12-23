import { metre } from '../annotation/geometry.ts';
import { systemLabel } from '../model/displayNames.ts';
import type { CanonicalElement } from '../model/elements.ts';
import type { ProjectData } from '../types.ts';
import { getProjectUnits } from '../utils/units.ts';
import { formatMepSize } from './sizes.ts';
import { portTable } from './portTable.ts';

/** What a port is for: its system and size, e.g. "送风 800×500". */
export function portLabel(port: CanonicalElement, project: ProjectData | null): string {
  const { system_type: code = '', shape = '', size_w = '', size_h = '', domain = '' } = port.attrs;
  const def = project?.mepSystems.find(s => s.system_type === code);
  const w = parseFloat(size_w) || 0, h = parseFloat(size_h) || w;
  return [def ? systemLabel(def) || code : code, formatMepSize(portTable(domain), shape || (domain === 'hvac' ? 'rect' : 'round'), w / metre(), h / metre(), { unit: getProjectUnits({ project }) })].filter(Boolean).join(' ');
}
