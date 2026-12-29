import sharp from 'sharp';

/**
 * A rendered plan as PNG, `width` pixels wide. The plan's own size is in
 * project units (a 60 m building is 60000 in a mm project), over sharp's input
 * limit; the drawing is only ever rasterized at `width`.
 */
export function svgToPng(svg: string, width: number): Promise<Buffer> {
  return sharp(Buffer.from(svg), { limitInputPixels: false }).resize({ width }).png().toBuffer();
}
