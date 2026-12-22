import { describe, expect, it } from 'vitest';
import en from './en.json';
import zh from './zh.json';

const WITH_TOUCH_TEXT = /^(hint\.|underlay\.hint\.(?!esc)|library\.hint|mep\.array\.hint|cw\.pickCell|sheets\.(empty|viewsHint)|tour\.step|views\.(addDimension|addText|drawingHint))/;
const DESKTOP_WORDS = /click|double|hover|drag a view|cursor|shortcut|\b(Esc|Enter|Tab|Shift|Alt|Backspace|Delete)\b|点击|单击|回车|悬停|快捷键/i;

describe('touch wording (useTouchText)', () => {
  for (const [lang, dict] of Object.entries({ en, zh } as Record<string, Record<string, string>>)) {
    it(`${lang}: no hint asks a finger for a mouse or a keyboard`, () => {
      const bad = Object.keys(dict)
        .filter(k => WITH_TOUCH_TEXT.test(k) && !k.endsWith('.touch'))
        .map(k => `${k}: ${dict[`${k}.touch`] ?? dict[k]}`)
        .filter(s => DESKTOP_WORDS.test(s.slice(s.indexOf(': '))));
      expect(bad).toEqual([]);
    });
  }
});
