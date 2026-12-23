import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const css = readFileSync(new URL('./tokens.css', import.meta.url), 'utf8');
const block = (selector: string) => {
  const at = css.indexOf(`\n${selector} {`);
  return Object.fromEntries([...css.slice(at, css.indexOf('\n}', at)).matchAll(/--([\w-]+): (#[0-9a-f]{6,8});/g)].map(m => [m[1], m[2]]));
};
const light = block(':root');
const themes = { light, dark: { ...light, ...block('.dark') } };

const rgba = (hex: string) => [1, 3, 5, 7].map(i => (hex.length > i ? parseInt(hex.slice(i, i + 2), 16) / 255 : 1));
const over = (top: string, under: string) => {
  const [t, u] = [rgba(top), rgba(under)];
  return [0, 1, 2].map(i => t[i] * t[3] + u[i] * (1 - t[3]));
};
const luminance = (c: number[]) => {
  const [r, g, b] = c.map(v => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: number[], b: number[]) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

describe.each(Object.entries(themes))('%s colours can be read', (_name, c) => {
  const surfaces = ['background', 'card', 'panel-bg', 'dropdown-bg', 'bg-panel-dark'];
  it.each(['foreground', 'muted-foreground', 'text-secondary', 'primary', 'destructive', 'warning', 'success'])('%s is 4.5:1 on every surface', name => {
    for (const s of surfaces) expect(contrast(rgba(c[name]), rgba(c[s])), s).toBeGreaterThanOrEqual(4.5);
  });
  it('secondary text and the accent stay readable on a hovered and a chosen row', () => {
    for (const s of ['accent', 'bg-hover', 'muted']) expect(contrast(rgba(c['muted-foreground']), rgba(c[s])), s).toBeGreaterThanOrEqual(4.5);
    const chosen = over(c['accent-dim'], c.card);
    for (const name of ['muted-foreground', 'primary']) expect(contrast(rgba(c[name]), chosen), name).toBeGreaterThanOrEqual(4.5);
  });
  it('text on filled buttons', () => {
    for (const name of ['primary', 'destructive']) expect(contrast(rgba(c[`${name}-foreground`]), rgba(c[name])), name).toBeGreaterThanOrEqual(4.5);
  });
});
