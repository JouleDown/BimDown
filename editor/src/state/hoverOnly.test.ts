import { expect, it } from 'vitest';
import { onlyHoverChanged, rootReducer } from './EditorContext.tsx';
import { initialState } from './editorReducer.ts';

it('the panels keep their state while the pointer goes over an element and off it again', () => {
  const on = rootReducer(initialState, { type: 'SET_HOVER', id: 'lv-1:du-1' }), off = rootReducer(on, { type: 'SET_HOVER', id: null });
  expect(off).not.toBe(initialState);
  expect([onlyHoverChanged(initialState, on), onlyHoverChanged(initialState, off)]).toEqual([true, true]);
  expect(onlyHoverChanged(initialState, rootReducer(off, { type: 'SELECT', ids: ['lv-1:du-1'] }))).toBe(false);
});
