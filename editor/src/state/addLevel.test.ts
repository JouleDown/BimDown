import { expect, it } from 'vitest';
import { createHarness } from '../test/authorHarness.ts';

it('a level added above another shows the one below; one added under all leaves the option alone', () => {
  const h = createHarness();
  expect(h.state.viewOptions.showLevelBelow).toBe(false);
  h.dispatch({ type: 'ADD_LEVEL', level: { id: 'lv-0', number: '0', name: 'Basement', elevation: -3 } });
  expect(h.state.viewOptions.showLevelBelow).toBe(false);
  h.dispatch({ type: 'ADD_LEVEL', level: { id: 'lv-2', number: '2', name: 'Level 2', elevation: 3 } });
  expect(h.state.viewOptions.showLevelBelow).toBe(true);
});
