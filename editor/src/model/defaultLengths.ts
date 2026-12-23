/** The defaults of the element modules are written in metres; a project may be in feet, inches or millimetres. */
import { metre } from '../annotation/geometry.ts';

/** Attributes that hold a length (not angles, counts, or paper sizes). */
const LENGTHS = new Set([
  'base_offset', 'top_offset', 'height_offset', 'start_z', 'end_z', 'position',
  'width', 'height', 'length', 'thickness', 'size_x', 'size_y', 'size_w', 'size_h', 'offset_x', 'offset_y', 'offset_z',
  'spacing', 'u_spacing', 'v_spacing', 'baluster_spacing',
  '__overhang', '__dormer_width', '__dormer_front', '__spacing',
]);

/** Attributes written in metres, in project units. */
export function defaultLengths(attrs: Readonly<Record<string, string>>): Record<string, string> {
  const upm = metre();
  if (upm === 1) return { ...attrs };
  return Object.fromEntries(Object.entries(attrs).map(([k, v]) => {
    const n = LENGTHS.has(k) && v.trim() !== '' ? Number(v) : NaN;
    return [k, n ? String(Number((n * upm).toPrecision(6))) : v];
  }));
}
