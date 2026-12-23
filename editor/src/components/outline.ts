import type { CanonicalElement, Point } from '../model/elements.ts';
import { pointOnArc } from '../geometry/arc.ts';
import { isAnnotationTable } from '../annotation/model.ts';

/** The outline of an element on the plan (hover and selection are drawn along it); null for what has no body of its own. */
export function outlineOf(el: CanonicalElement): Point[] | null {
  // (a port is stored at its device's offset: where it is comes from what is drawn)
  if (isAnnotationTable(el.tableName) || el.tableName === 'connector') return null;
  if (el.geometry === 'polygon') return el.vertices;
  if (el.geometry === 'point') {
    const hw = el.width / 2, hh = el.height / 2;
    if (!(hw > 0 && hh > 0)) return null;
    const a = (parseFloat(el.attrs.rotation ?? '') || 0) * Math.PI / 180, c = Math.cos(a), s = Math.sin(a);
    return [[-hw, -hh], [hw, -hh], [hw, hh], [-hw, hh]].map(([x, y]) => ({ x: el.position.x + x * c - y * s, y: el.position.y + x * s + y * c }));
  }
  const h = (el.strokeWidth || 0) / 2;
  const side = (p: Point, u: Point, k: number): Point => ({ x: p.x - u.y * k, y: p.y + u.x * k });
  if (el.arc) {
    const arc = el.arc;
    const pts = Array.from({ length: 33 }, (_, i) => pointOnArc(el.start, el.end, arc, i / 32));
    return [...pts.map(p => side(p.point, p.tangent, h)), ...pts.reverse().map(p => side(p.point, p.tangent, -h))];
  }
  const dx = el.end.x - el.start.x, dy = el.end.y - el.start.y, l = Math.hypot(dx, dy);
  if (l < 1e-9) return null;
  const u = { x: dx / l, y: dy / l };
  return [side(el.start, u, h), side(el.end, u, h), side(el.end, u, -h), side(el.start, u, -h)];
}

export const outlinePath = (outlines: readonly (readonly Point[])[]) =>
  outlines.map(pts => `M${pts.map(p => `${p.x},${p.y}`).join('L')}Z`).join('');

/** The box around the members of a group. */
export function groupBox(groupId: string, elements: ReadonlyMap<string, CanonicalElement>): { x0: number; y0: number; x1: number; y1: number } | null {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const el of elements.values()) {
    if (el.attrs.group_id !== groupId || el.tableName === 'connector') continue;
    for (const p of outlineOf(el) ?? (el.geometry === 'point' ? [el.position] : [])) {
      x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y);
      x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y);
    }
  }
  return Number.isFinite(x0) ? { x0, y0, x1, y1 } : null;
}
