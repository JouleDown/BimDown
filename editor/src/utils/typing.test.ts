// @vitest-environment happy-dom
import { beforeEach, expect, it } from 'vitest';
import { usesKey } from './typing.ts';

const el = (id: string) => document.getElementById(id);
beforeEach(() => {
  document.body.innerHTML = `
    <div><button id="dropdown" role="combobox"><span id="inside"></span></button><input id="tick" type="checkbox"></div>
    <div data-bar data-tour="toolbar"><button id="tool"></button></div>
    <div data-bar data-tour="topbar"><button id="warnings"></button></div>
    <div data-bar data-tour="viewbar"><button id="range"></button></div>
    <svg><path id="wall"></path></svg>`;
});

it('Tab on a control of a panel goes to the next control, not to the next element', () => {
  for (const id of ['dropdown', 'inside', 'tick']) expect(usesKey(el(id), 'Tab')).toBe(true);
  for (const target of [document.body, el('wall'), null]) expect([usesKey(target, 'Tab'), usesKey(target, 'Tab', true)]).toEqual([false, false]);
});

it('nor does Tab after a click in the top bar or the view bar', () => {
  for (const id of ['warnings', 'range']) expect(usesKey(el(id), 'Tab')).toBe(true);
});

it('a tool just clicked leaves Tab to the canvas; one reached with Tab does not', () => {
  expect(usesKey(el('tool'), 'Tab')).toBe(false);
  expect(usesKey(el('tool'), 'Tab', true)).toBe(true);
});

it('a control reached with Tab opens and moves with Space and the arrows; after a click these pan and nudge', () => {
  for (const key of [' ', 'ArrowDown']) {
    expect(usesKey(el('dropdown'), key, true)).toBe(true);
    expect(usesKey(el('dropdown'), key)).toBe(false);
    expect(usesKey(el('tick'), key)).toBe(true);
  }
  expect(usesKey(el('dropdown'), 'w', true)).toBe(false);
});
