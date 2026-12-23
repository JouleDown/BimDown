import { describe, expect, it } from 'vitest';
import { boxInView, fitTransform, insetsFromRects, keepInPlace, revealTransform, shouldAutoFit, unionBox, type Box, type Size } from './fitView.ts';
import type { ViewTransform } from '../state/editorTypes.ts';

/** Screen position (container px) of an SVG point: viewBox `meet` mapping, then the canvas transform. */
function toScreen(p: { x: number; y: number }, vb: Box, size: Size, t: ViewTransform) {
  const s = Math.min(size.w / vb.w, size.h / vb.h);
  const lx = (size.w - vb.w * s) / 2 + (p.x - vb.x) * s;
  const ly = (size.h - vb.h * s) / 2 + (p.y - vb.y) * s;
  return { x: t.x + t.scale * lx, y: t.y + t.scale * ly };
}

const rect = (left: number, top: number, right: number, bottom: number) =>
  ({ left, top, right, bottom, width: right - left, height: bottom - top, x: left, y: top, toJSON: () => ({}) }) as DOMRectReadOnly;

describe('fitTransform', () => {
  const size = { w: 1440, h: 900 };

  it('fits the content inside the area left free by the panels', () => {
    // A 40 x 15 m office far from the origin, in a viewBox that also holds stale/empty space
    const content: Box = { x: 100, y: -230, w: 40, h: 15 };
    const viewBox: Box = { x: -15, y: -240, w: 200, h: 60 };
    const insets = { top: 56, right: 372, bottom: 60, left: 220 };
    const t = fitTransform(content, viewBox, size, insets, 24);
    const a = toScreen({ x: content.x, y: content.y }, viewBox, size, t);
    const b = toScreen({ x: content.x + content.w, y: content.y + content.h }, viewBox, size, t);
    expect(a.x).toBeGreaterThanOrEqual(220 + 24 - 1e-6);
    expect(b.x).toBeLessThanOrEqual(1440 - 372 - 24 + 1e-6);
    expect(a.y).toBeGreaterThanOrEqual(56 + 24 - 1e-6);
    expect(b.y).toBeLessThanOrEqual(900 - 60 - 24 + 1e-6);
    // Wide content: fills the free width, centered in the free area
    expect(b.x - a.x).toBeCloseTo(1440 - 220 - 372 - 48);
    expect((a.x + b.x) / 2).toBeCloseTo(220 + (1440 - 220 - 372) / 2);
    expect((a.y + b.y) / 2).toBeCloseTo(56 + (900 - 56 - 60) / 2);
  });

  it('is the identity when the content is the viewBox and nothing covers the canvas', () => {
    const vb: Box = { x: 0, y: -10, w: 16, h: 10 };
    const t = fitTransform(vb, vb, { w: 1600, h: 1000 }, undefined, 0);
    expect(t.scale).toBeCloseTo(1);
    expect(t.x).toBeCloseTo(0);
    expect(t.y).toBeCloseTo(0);
  });

  it('ignores side panels that would leave too little room (narrow screens)', () => {
    const vb: Box = { x: 0, y: -10, w: 10, h: 10 };
    const t = fitTransform(vb, vb, { w: 400, h: 800 }, { top: 0, right: 200, bottom: 0, left: 150 }, 0);
    const a = toScreen({ x: 0, y: -10 }, vb, { w: 400, h: 800 }, t);
    expect(a.x).toBeCloseTo(0);
  });
});

describe('keepInPlace', () => {
  it('keeps every point on screen where it was when the viewBox grows', () => {
    const size = { w: 1200, h: 800 };
    const from: Box = { x: 0, y: -10, w: 12, h: 10 };
    const to: Box = { x: -5, y: -30, w: 40, h: 35 };
    const t: ViewTransform = { x: 37, y: -12, scale: 2.5 };
    const t2 = keepInPlace(t, from, to, size);
    for (const p of [{ x: 0, y: 0 }, { x: 3, y: -7 }, { x: 20, y: -25 }]) {
      const a = toScreen(p, from, size, t);
      const b = toScreen(p, to, size, t2);
      expect(b.x).toBeCloseTo(a.x);
      expect(b.y).toBeCloseTo(a.y);
    }
  });
});

it('boxInView: some of the content is on the canvas', () => {
  const vb: Box = { x: 0, y: -10, w: 10, h: 10 }, size = { w: 100, h: 100 };
  const t = { x: 0, y: 0, scale: 1 };
  expect(boxInView({ x: 8, y: -4, w: 9, h: 2 }, t, vb, size)).toBe(true);
  expect(boxInView({ x: 12, y: -4, w: 9, h: 2 }, t, vb, size)).toBe(false);
  expect(boxInView({ x: 12, y: -4, w: 9, h: 2 }, { ...t, scale: 0.5 }, vb, size)).toBe(true);
});

describe('shouldAutoFit', () => {
  const idle = { userMoved: false, userEdited: false, projectEdited: false, inView: () => true };
  it('fits when the plan is first shown and on a floor switch, but keeps a view the user set', () => {
    expect(shouldAutoFit({ level: null, hadContent: false }, { level: 'lv-1', hasContent: true, ...idle })).toBe(true);
    expect(shouldAutoFit({ level: 'lv-1', hadContent: true }, { level: 'lv-2', hasContent: true, ...idle })).toBe(true);
    expect(shouldAutoFit({ level: 'lv-1', hadContent: true }, { level: 'lv-2', hasContent: true, ...idle, userMoved: true })).toBe(false);
    expect(shouldAutoFit({ level: 'lv-1', hadContent: true }, { level: 'lv-2', hasContent: true, userMoved: true, userEdited: true, projectEdited: true, inView: () => false })).toBe(true);
    // Back on a level drawn before, nothing zoomed yet
    expect(shouldAutoFit({ level: 'lv-2', hadContent: false }, { level: 'lv-1', hasContent: true, ...idle, projectEdited: true })).toBe(false);
    // A level just added
    expect(shouldAutoFit({ level: 'lv-1', hadContent: true }, { level: 'lv-2', hasContent: false, ...idle })).toBe(false);
  });
  it('fits once when an empty level gets content from outside', () => {
    expect(shouldAutoFit({ level: 'lv-1', hadContent: false }, { level: 'lv-1', hasContent: true, ...idle })).toBe(true);
    expect(shouldAutoFit({ level: 'lv-1', hadContent: true }, { level: 'lv-1', hasContent: true, ...idle })).toBe(false);
  });
  it("doesn't fight the user", () => {
    expect(shouldAutoFit({ level: 'lv-1', hadContent: false }, { level: 'lv-1', hasContent: true, ...idle, userMoved: true })).toBe(false);
    // Drawing the first wall in an empty project
    expect(shouldAutoFit({ level: 'lv-1', hadContent: false }, { level: 'lv-1', hasContent: true, ...idle, userEdited: true })).toBe(false);
  });
});

describe('insetsFromRects', () => {
  it('measures how far each panel reaches into the canvas', () => {
    const container = rect(0, 0, 1440, 900);
    const insets = insetsFromRects(container, [
      { side: 'left', rect: rect(12, 64, 220, 848) },
      { side: 'right', rect: rect(1068, 64, 1428, 836) },
      { side: 'top', rect: rect(604, 12, 836, 54) },
      { side: 'bottom', rect: rect(346, 832, 1094, 888) },
      { side: 'bottom', rect: rect(12, 846, 137, 888) },
      { side: 'left', rect: rect(0, 0, 0, 0) }, // hidden
    ]);
    expect(insets).toEqual({ left: 220, right: 372, top: 54, bottom: 68 });
  });
});

describe('fitting underlays', () => {
  it('shows a site plan far larger than the model it was opened over', () => {
    const viewBox: Box = { x: -15, y: -15, w: 30, h: 30 };
    const site: Box = { x: 0, y: -9000, w: 12000, h: 9000 };
    const size: Size = { w: 1440, h: 900 };
    const { scale } = fitTransform(unionBox(viewBox, site)!, viewBox, size);
    expect(site.w * scale * (size.h / viewBox.h)).toBeLessThan(size.w);
  });

  it('unions boxes, either of which may be missing', () => {
    const a: Box = { x: 0, y: 0, w: 2, h: 2 };
    expect(unionBox(a, { x: -1, y: 1, w: 1, h: 4 })).toEqual({ x: -1, y: 0, w: 3, h: 5 });
    expect(unionBox(null, a)).toBe(a);
    expect(unionBox(null, null)).toBeNull();
  });
});

describe('fitting between the panels', () => {
  it('stays left of the properties and the AI at 1280, with the levels at the left', () => {
    const viewBox: Box = { x: 0, y: 0, w: 30, h: 15 }, size: Size = { w: 1280, h: 800 };
    const insets = { left: 220, right: 580, top: 54, bottom: 152 };
    const t = fitTransform(viewBox, viewBox, size, insets);
    const s = Math.min(size.w / viewBox.w, size.h / viewBox.h), ox = (size.w - viewBox.w * s) / 2;
    expect(t.x + ox * t.scale).toBeGreaterThanOrEqual(insets.left);
    expect(t.x + (ox + viewBox.w * s) * t.scale).toBeLessThanOrEqual(size.w - insets.right);
  });
});

describe('revealTransform', () => {
  const size = { w: 1440, h: 900 }, viewBox: Box = { x: 0, y: 0, w: 144, h: 90 };
  const insets = { top: 60, right: 0, bottom: 80, left: 440 };
  const t = { x: 0, y: 0, scale: 1 };

  it('leaves the view alone when the wall shows', () => {
    expect(revealTransform({ x: 60, y: 30, w: 20, h: 1 }, t, viewBox, size, insets)).toBeNull();
  });

  it('brings one under a panel or off the canvas to the free middle, at the same zoom', () => {
    for (const box of [{ x: 10, y: 30, w: 5, h: 1 }, { x: 300, y: -50, w: 5, h: 1 }]) {
      const next = revealTransform(box, t, viewBox, size, insets)!;
      expect(next.scale).toBe(1);
      const m = toScreen({ x: box.x + box.w / 2, y: box.y + box.h / 2 }, viewBox, size, next);
      expect([m.x, m.y]).toEqual([expect.closeTo((440 + 1440) / 2, 6), expect.closeTo((60 + 820) / 2, 6)]);
    }
  });
});
