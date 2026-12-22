import { describe, expect, it } from 'vitest';
import { isMac, keyText } from './keyText.ts';

describe('shortcut names', () => {
  it('reads ⌘ on a Mac and Ctrl elsewhere', () => {
    expect(isMac('MacIntel')).toBe(true);
    expect(isMac('Win32')).toBe(false);
    expect(isMac('Linux x86_64')).toBe(false);
    expect(keyText('⇧⌘Z', true)).toBe('⇧⌘Z');
    expect(keyText('⇧⌘Z', false)).toBe('Ctrl+Shift+Z');
    expect(keyText('⌘0', false)).toBe('Ctrl+0');
    expect(keyText('Del', false)).toBe('Del');
  });
});
