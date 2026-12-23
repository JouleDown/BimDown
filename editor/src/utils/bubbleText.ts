import { textWidth } from '../annotation/geometry.ts';

let ctx: CanvasRenderingContext2D | null | undefined;

/** How wide the bubble's font (12 px) makes a text, px; estimated where there is no canvas. */
export function bubbleTextWidth(text: string): number {
  if (ctx === undefined) ctx = typeof document === 'undefined' ? null : document.createElement('canvas').getContext('2d');
  if (!ctx) return textWidth(text, 12);
  ctx.font = '12px Inter, sans-serif';
  // Every digit is as wide as a 0 (tabular figures)
  return ctx.measureText(text.replace(/\d/g, '0')).width;
}
