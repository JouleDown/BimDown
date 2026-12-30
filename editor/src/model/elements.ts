export {
  geometryTypeForTable,
  placementTypeForTable,
  isHostedTable,
  hostTablesFor,
  widthAttrFor,
} from './tableRegistry.ts';
export type { GeometryType, PlacementType } from './tableRegistry.ts';
export type { ArcParams } from '../geometry/arc.ts';

import { arcBounds, type ArcParams } from '../geometry/arc.ts';

export type Point = { x: number; y: number };

export interface BaseElement {
  id: string;
  tableName: string;
  discipline: string;
  attrs: Record<string, string>;
  hostId?: string;
  locationParam?: number;
}

export interface LineElement extends BaseElement {
  geometry: 'line';
  start: Point;
  end: Point;
  strokeWidth: number;
  arc?: ArcParams;
}

export interface SpatialLineElement extends BaseElement {
  geometry: 'spatial_line';
  start: Point;
  end: Point;
  startZ: number;
  endZ: number;
  strokeWidth: number;
  arc?: ArcParams;
  /** A railing's path: the corners between start and end. Drawn and kept; no handles on them. */
  via?: ViaPoint[];
}
export interface ViaPoint extends Point { z: number }

/** The path of a line, from corner to corner; two points but for a railing's. */
export const pathPoints = (el: SpatialLineElement): ViaPoint[] =>
  [{ ...el.start, z: el.startZ }, ...(el.via ?? []), { ...el.end, z: el.endZ }];

/** Its ends at other heights: the corners between go along, each by its share of the way, so both ends 1 m up take all of it 1 m up. */
export function withEndHeights(el: SpatialLineElement, startZ: number, endZ: number): SpatialLineElement {
  if (!el.via) return { ...el, startZ, endZ };
  const path = pathPoints(el), at = [0];
  for (let i = 1; i < path.length; i++) at.push(at[i - 1]! + Math.hypot(path[i]!.x - path[i - 1]!.x, path[i]!.y - path[i - 1]!.y));
  const up = startZ - el.startZ, more = endZ - el.endZ - up, whole = at.at(-1)! || 1;
  return { ...el, startZ, endZ, via: el.via.map((p, i) => ({ ...p, z: p.z + up + more * (at[i + 1]! / whole) })) };
}

export interface PointElement extends BaseElement {
  geometry: 'point';
  position: Point;
  width: number;
  height: number;
}

export interface PolygonElement extends BaseElement {
  geometry: 'polygon';
  vertices: Point[];
  /** Inner rings (GeoJSON Polygon rings 1..n): holes kept as authored, e.g. a
   *  shaft cut straight into a slab outline. */
  holes?: Point[][];
}

export type CanonicalElement = LineElement | SpatialLineElement | PointElement | PolygonElement;

/** Compute axis-aligned bounding box from element coordinates. Returns null if no geometry. */
export function computeBounds(elements: CanonicalElement[]): { x: number; y: number; w: number; h: number } | null {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;

  for (const el of elements) {
    switch (el.geometry) {
      case 'line':
      case 'spatial_line': {
        const hw = el.strokeWidth / 2;
        if (el.arc) {
          const b = arcBounds(el.start, el.end, el.arc);
          minX = Math.min(minX, b.minX - hw);
          minY = Math.min(minY, b.minY - hw);
          maxX = Math.max(maxX, b.maxX + hw);
          maxY = Math.max(maxY, b.maxY + hw);
        } else {
          minX = Math.min(minX, el.start.x - hw, el.end.x - hw);
          minY = Math.min(minY, el.start.y - hw, el.end.y - hw);
          maxX = Math.max(maxX, el.start.x + hw, el.end.x + hw);
          maxY = Math.max(maxY, el.start.y + hw, el.end.y + hw);
          for (const p of (el.geometry === 'spatial_line' && el.via) || []) {
            minX = Math.min(minX, p.x - hw);
            minY = Math.min(minY, p.y - hw);
            maxX = Math.max(maxX, p.x + hw);
            maxY = Math.max(maxY, p.y + hw);
          }
        }
        break;
      }
      case 'point': {
        // Skip point elements at origin (0,0) — likely invalid/unresolved positions from Revit
        if (el.position.x === 0 && el.position.y === 0) break;
        minX = Math.min(minX, el.position.x - el.width / 2);
        minY = Math.min(minY, el.position.y - el.height / 2);
        maxX = Math.max(maxX, el.position.x + el.width / 2);
        maxY = Math.max(maxY, el.position.y + el.height / 2);
        break;
      }
      case 'polygon': {
        for (const v of el.vertices) {
          minX = Math.min(minX, v.x);
          minY = Math.min(minY, v.y);
          maxX = Math.max(maxX, v.x);
          maxY = Math.max(maxY, v.y);
        }
        break;
      }
    }
  }

  if (!isFinite(minX)) return null;

  // Add small margin (5%)
  const w = maxX - minX || 1;
  const h = maxY - minY || 1;
  const mx = w * 0.05;
  const my = h * 0.05;
  return { x: minX - mx, y: -(maxY + my), w: w + mx * 2, h: h + my * 2 };
}
