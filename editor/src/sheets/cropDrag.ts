/** Dragging the edge of a view on a sheet: the edge follows the pointer, what is drawn stays where it is on the paper. */
import { placePoint, type PlaceTransform } from '../export/drawing/sheetCompose.ts';
import type { Point } from '../model/elements.ts';
import type { ViewportDef } from './sheetTypes.ts';

export type CropBox = NonNullable<ViewportDef['crop']>;
/** The edges a handle moves: west or east, south or north. */
export type CropHandle = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';
export const CROP_HANDLES: CropHandle[] = ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw'];

/** A view is not cropped smaller than this (paper mm). */
const LEAST = 10;

export function dragCrop(box: CropBox, full: CropBox, handle: CropHandle, to: Point, pm: number): CropBox {
  const least = LEAST * pm, out = { ...box };
  const at = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), Math.max(lo, hi));
  if (handle.includes('w')) out.minX = at(to.x, Math.min(full.minX, box.minX), box.maxX - least);
  if (handle.includes('e')) out.maxX = Math.max(at(to.x, box.minX, Math.max(full.maxX, box.maxX)), box.minX + least);
  if (handle.includes('s')) out.minY = at(to.y, Math.min(full.minY, box.minY), box.maxY - least);
  if (handle.includes('n')) out.maxY = Math.max(at(to.y, box.minY, Math.max(full.maxY, box.maxY)), box.minY + least);
  return out;
}

/** The viewport's new crop and place; pulled back to the whole view it is not cropped any more. */
export function cropped(box: CropBox, full: CropBox, t: PlaceTransform): Pick<ViewportDef, 'crop' | 'x' | 'y'> {
  const near = 0.5 * t.pm;
  const whole = box.minX <= full.minX + near && box.minY <= full.minY + near && box.maxX >= full.maxX - near && box.maxY >= full.maxY - near;
  const b = whole ? full : box;
  const c = placePoint(t, { x: (b.minX + b.maxX) / 2, y: (b.minY + b.maxY) / 2 });
  return { crop: whole ? undefined : box, x: Math.round(c.x * 10) / 10, y: Math.round(c.y * 10) / 10 };
}
