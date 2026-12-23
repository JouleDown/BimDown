/** What the room tool makes at a point: the region its walls enclose, or where they leave it open. */
import type { EditorState } from '../state/editorTypes.ts';
import type { Point } from '../model/elements.ts';
import { boundaryWalls, roomAreasOf } from '../annotation/rooms.ts';
import { showArea } from '../annotation/geometry.ts';
import { deriveSpaceBoundary } from '../geometry/spaceBoundary.ts';
import { roomGaps } from '../geometry/roomGaps.ts';
import { snapElements } from '../model/globalHosts.ts';
import { placeName } from '../model/displayNames.ts';

export interface RoomRegion {
  /** Outline at the wall faces; of an open one, along the wall centres. */
  polygon: Point[];
  gaps: [Point, Point][];
}

type State = Pick<EditorState, 'project' | 'currentLevel' | 'document'>;

/** Where the room goes: on the snapped point, or where the pointer is when that lies on no room (on a wall). */
export function roomPointAt(state: State, pt: Point, pointer: Point): Point | null {
  const walls = boundaryWalls(snapElements(state)?.values() ?? []);
  return [pt, pointer].find(p => deriveSpaceBoundary(p, walls)) ?? null;
}

export function roomRegionAt(state: State, pt: Point, pointer: Point): { region?: RoomRegion; note: NonNullable<EditorState['drawingState']>['note'] } {
  const elements = snapElements(state);
  const walls = boundaryWalls(elements?.values() ?? []);
  const outline = deriveSpaceBoundary(pt, walls) ?? deriveSpaceBoundary(pointer, walls);
  if (!outline) {
    const open = roomGaps(pointer, walls);
    return open ? { region: open, note: { key: 'room.open', warn: true } } : { note: { key: 'notice.roomNoWalls', warn: true } };
  }
  const { area, netPolygon } = roomAreasOf(outline, walls);
  const region = { polygon: netPolygon ?? outline, gaps: [] };
  // (the outline is the same array for every point of one region)
  const there = [...elements?.values() ?? []].find(e => e.tableName === 'space' && e.geometry === 'point' && deriveSpaceBoundary(e.position, walls) === outline);
  if (there) return { note: { key: 'room.taken', values: { name: [there.attrs.number, placeName(there.attrs.name ?? '')].filter(Boolean).join(' ') || there.id }, warn: true } };
  return { region, note: { key: 'room.area', values: { area: showArea(area) } } };
}
