import type { Point } from '../../model/elements.ts';
import type { ProjectUnit } from '../../types.ts';
import type { DrawingLayer, LineDash } from './layers.ts';

/** Which part of the model a sheet shows; the others are dropped or half-toned. */
export type DrawingDiscipline = 'architecture' | 'structure' | 'mep' | 'all';

interface ItemBase {
  /** Layer name (a key of `PlanDrawing.layers`). */
  layer: string;
  /** Overrides the layer ink. */
  color?: string;
  /** Overrides the layer line weight (paper mm). */
  weight?: number;
  /** Overrides the layer linetype. */
  dash?: LineDash;
  /** Context drawn faded in PDF (DXF keeps full colour; layers separate it there). */
  halftone?: boolean;
  /** Only written to DXF (e.g. room boundaries a CAD user may want to pick). */
  dxfOnly?: boolean;
}

/** All coordinates are model coordinates (project units, Y up). */
export type DrawItem =
  | ItemBase & {
      kind: 'path';
      pts: Point[];
      closed: boolean;
      /** Solid fill (PDF fill / DXF SOLID hatch). */
      fill?: string;
      /** Fill only, no outline. */
      noStroke?: boolean;
    }
  | ItemBase & {
      kind: 'arc';
      center: Point;
      radius: number;
      /** Radians, counter-clockwise from `start` to `end`. */
      start: number;
      end: number;
    }
  | ItemBase & {
      kind: 'circle';
      center: Point;
      radius: number;
      fill?: string;
      noStroke?: boolean;
    }
  | ItemBase & {
      kind: 'text';
      at: Point;
      text: string;
      /** Cap height in model units. */
      height: number;
      align: 'left' | 'center' | 'right';
      valign: 'baseline' | 'middle';
      /** Radians, counter-clockwise. */
      rotation?: number;
      bold?: boolean;
    };

export interface Box { minX: number; minY: number; maxX: number; maxY: number }

const finitePt = (p: Point) => Number.isFinite(p.x) && Number.isFinite(p.y);

/**
 * Every number of the item is finite. An element with broken geometry (a NaN
 * width or position) gives NaN items; writers and extents skip them, so one
 * element can't take the whole sheet down (jsPDF throws "Invalid argument
 * passed to jsPDF.scale" on NaN) or stretch the extent to NaN.
 */
export function finiteItem(it: DrawItem): boolean {
  if (it.weight !== undefined && !Number.isFinite(it.weight)) return false;
  switch (it.kind) {
    case 'path': return it.pts.every(finitePt);
    case 'arc': return finitePt(it.center) && Number.isFinite(it.radius) && Number.isFinite(it.start) && Number.isFinite(it.end);
    case 'circle': return finitePt(it.center) && Number.isFinite(it.radius);
    case 'text': return finitePt(it.at) && Number.isFinite(it.height) && Number.isFinite(it.rotation ?? 0);
  }
}

export interface LegendEntry { label: string; color: string }

/** Anything a sheet viewport can show at a scale: model units, Y up. */
export interface ScaledDrawing {
  unit: ProjectUnit;
  scale: number;
  pm: number;
  items: DrawItem[];
  layers: Map<string, DrawingLayer>;
  bounds: Box | null;
  legend: LegendEntry[];
}

/** A section or elevation: x along the view (p·right), y = absolute elevation. */
export interface ViewDrawing extends ScaledDrawing {
  kind: 'section' | 'elevation';
  /** Section id or elevation direction (the `view_id` of its annotations). */
  viewId: string;
  title: string;
}

/** One level's plan, ready for a PDF page or a DXF file. */
export interface PlanDrawing {
  levelId: string;
  levelName: string;
  elevation: number;
  unit: ProjectUnit;
  /** Scale denominator (100 → 1:100). */
  scale: number;
  /** Model units per paper millimetre at this scale. */
  pm: number;
  items: DrawItem[];
  /** Layers used by `items`, in first-use order. */
  layers: Map<string, DrawingLayer>;
  /** Extent of everything drawn (model units), null when empty. */
  bounds: Box | null;
  /** MEP systems drawn, for the sheet legend. */
  legend: LegendEntry[];
}
