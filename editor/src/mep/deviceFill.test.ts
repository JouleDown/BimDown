import { createElement } from 'react';
import { expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { Device2D, type DeviceFacts } from './DeviceView.tsx';
import { resolveMepSystemColor } from '../elements/_mepLineShared.tsx';

it('a device of a system without a colour of its own is filled lightly, not black', () => {
  const systemColor = resolveMepSystemColor('Domestic Cold Water 7');
  expect(systemColor).toMatch(/^hsl/);
  const facts = { id: 'eq-1', table: 'equipment', type: 'other', number: '', width: 1, depth: 1, position: { x: 0, y: 0 }, rotationDeg: 0, systemType: 'x', systemColor, flow: 0, load: 0, circuit: '', color: '#333333' } as unknown as DeviceFacts;
  const svg = renderToStaticMarkup(createElement(Device2D, { facts, selected: false }));
  expect(svg).toContain(`color-mix(in srgb, ${systemColor} 15%, transparent)`);
  expect(svg).not.toMatch(/\)[0-9a-f]{2}"/);
});
