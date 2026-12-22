/**
 * Shortcut names for the user's keyboard. Shortcuts are written the Mac way in
 * the code (⌘Z, ⇧⌘Z); Windows and Linux read Ctrl+Z, Ctrl+Shift+Z.
 */
const platform = () => (typeof navigator === 'undefined' ? '' : navigator.platform || navigator.userAgent);

export const isMac = (p = platform()): boolean => /mac|iphone|ipad|ipod/i.test(p);

export function keyText(keys: string, mac = isMac()): string {
  if (mac) return keys;
  const mods = (keys.includes('⌘') ? 'Ctrl+' : '') + (keys.includes('⇧') ? 'Shift+' : '');
  return mods + keys.replace(/[⌘⇧]/g, '');
}
