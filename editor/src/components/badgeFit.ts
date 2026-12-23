/** How far left (user units) a badge at `x` must go to stay on screen, `whole` wide on one line and `w` as it is now. */
export function badgeFit(g: SVGGElement | null, x: number, whole: number, w: number): { left: number; stacked: boolean } | null {
  const m = g?.getScreenCTM();
  const box = g?.closest('.canvas')?.getBoundingClientRect();
  if (!m || !box || !m.a) return null;
  const margin = 8;
  const stacked = whole * m.a > box.width - 2 * margin;
  const right = m.a * x + m.e + (stacked ? w : whole) * m.a;
  const room = m.a * x + m.e - box.left - margin;
  return { stacked, left: Math.max(0, Math.min(room, right - (box.right - margin))) / m.a };
}
