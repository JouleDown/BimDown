/**
 * Drawing scale of a PDF page: 1:N against the underlay's own scale, and N as
 * written on the sheet when that is clear.
 */

/** A PDF point (1/72 in) in metres. */
const POINT_M = 0.0254 / 72;
const MM_PER_POINT = POINT_M * 1000;

/** Project units per point for a sheet drawn at 1:`ratio`. */
export const scaleOfRatio = (ratio: number, unitsPerMetre: number) => ratio * POINT_M * unitsPerMetre;
export const ratioOfScale = (scale: number, unitsPerMetre: number) => scale / (POINT_M * unitsPerMetre);

/** Scales plans are drawn at; a ratio without the word "scale" counts only when it is one of these. */
export const PLAN_RATIOS = [20, 25, 50, 100, 150, 200, 250, 300, 500, 1000];
const USUAL = new Set([...PLAN_RATIOS, 1, 2, 5, 10, 30, 40, 75, 125, 400, 750, 1250, 2000, 2500, 5000, 10000, 24, 32, 48, 64, 96, 128, 192, 120, 240, 360, 480, 600]);

/** The word right before the ratio. */
const LABEL = /(scale|比例|echelle|échelle|ma(ß|ss)stab|escala|scala|schaal)\D{0,20}$/i;
/** A slope or a mix, not a scale. */
const NOT_SCALE = /slope|ramp|fall|gradient|pitch|mix|坡|放坡|配合比|pente|gefälle|gef[aä]lle/i;
/** Long side of the ISO sheets, mm. */
const SHEET_MM: Record<string, number> = { A0: 1189, A1: 841, A2: 594, A3: 420, A4: 297 };

const METRIC = /(?<![\d:.,/])1\s*[:：]\s*(\d{1,5})(?![\d:.,]*\d)/g;
/** 1/4" = 1'-0", 1 1/2" = 1'-0", 1" = 20' */
const IMPERIAL = /(?:(\d+)[\s-]+)?(\d+)(?:\s*\/\s*(\d+))?\s*(?:"|”|″|'')\s*=\s*(\d+)\s*(?:'|’|′)(?:\s*-?\s*(\d+)\s*(?:"|”|″))?/g;

/** The one scale written on a page (its text, size in points); null when there is none, or several that disagree. */
export function readRatio(text: string, page: { width: number; height: number }): number | null {
  const found: { ratio: number; labelled: boolean; sheet?: string }[] = [];
  const add = (m: RegExpMatchArray, ratio: number, usual: boolean) => {
    const before = text.slice(Math.max(0, m.index! - 30), m.index);
    const after = text.slice(m.index! + m[0].length, m.index! + m[0].length + 16);
    if (NOT_SCALE.test(before.split('\n').at(-1)!) || NOT_SCALE.test(after.split('\n')[0])) return;
    const labelled = LABEL.test(before);
    if (!labelled && !usual) return;
    found.push({ ratio, labelled, sheet: /^\s*[(（]?\s*(?:@|at|on)?\s*(A[0-4])\b/i.exec(after)?.[1].toUpperCase() });
  };
  for (const m of text.matchAll(METRIC)) if (+m[1] > 0) add(m, +m[1], USUAL.has(+m[1]));
  for (const m of text.matchAll(IMPERIAL)) {
    const inches = (+(m[1] ?? 0)) + +m[2] / +(m[3] ?? 1);
    const ratio = (+m[4] * 12 + +(m[5] ?? 0)) / inches;
    if (Number.isFinite(ratio) && ratio >= 1) add(m, Math.round(ratio * 1000) / 1000, true);
  }
  const labelled = found.filter(f => f.labelled);
  const said = labelled.length > 0 ? labelled : found;
  if (new Set(said.map(f => f.ratio)).size !== 1) return null;
  // "1:100 @ A1" on a sheet of another size: it was reduced, the scale no longer holds
  const long = Math.max(page.width, page.height) * MM_PER_POINT;
  if (said.some(f => f.sheet && Math.abs(long / SHEET_MM[f.sheet] - 1) > 0.03)) return null;
  return said[0].ratio;
}

/** A drawing scale as typed after the box's own "1 :", which people write again ("1:50"). */
export function withoutOne(text: string): string {
  return text.replace(/^\s*1\s*[:：]/, '');
}
