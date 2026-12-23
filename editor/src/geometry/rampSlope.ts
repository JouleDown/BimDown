/**
 * The slope of a ramp as people read it, and the steepest one an accessible
 * ramp may have: 1:12, 8.33 % (2010 ADA Standards 405.2; the same limit is
 * usual elsewhere). A drawn ramp rises by it until an end elevation is typed.
 */
export const RAMP_MAX_SLOPE = 1 / 12;

const num = (v: string | undefined) => { const n = parseFloat(v ?? ''); return Number.isFinite(n) ? n : 0; };

/** Elevations of a ramp drawn over `run`; without an end elevation it rises 1:12. */
export function rampSpan(attrs: Record<string, string>, run: number): { start: number; end: number } {
  const start = num(attrs.start_z);
  return { start, end: attrs.end_z?.trim() ? num(attrs.end_z) : Number((start + run * RAMP_MAX_SLOPE).toFixed(6)) };
}

export const tooSteep = (rise: number, run: number) => Math.abs(rise) > run * (RAMP_MAX_SLOPE + 1e-4);

/** "1:12 · 8.3%"; empty for a level one. */
export function slopeText(rise: number, run: number): string {
  const s = run > 0 ? Math.abs(rise) / run : 0;
  if (s < 1e-6) return '0%';
  const ratio = 1 / s;
  return `1:${Number(ratio.toFixed(ratio < 10 ? 1 : 0))} · ${(s * 100).toFixed(1)}%`;
}
