/**
 * Display names of built-in data in the UI language. The data keeps its
 * (English) names, so files and the AI see the same project in any language:
 * only the label changes. A renamed level or type shows its own name.
 */
import { drawingLabel, drawingLang, type DrawingLang } from '../export/drawing/labels.ts';
import { LAYER_STYLES } from '../types.ts';
import { starterTypes } from './types/starter.ts';
import { systemPreset } from '../mep/systemPresets.ts';
import { EXAMPLE_SOURCE, STARTER_ZH, exampleZh } from './builtInText.ts';

type T = (key: string, options?: Record<string, unknown>) => string;

let starterNames: Map<string, string> | null = null;

/** The open project is one of the example buildings: their own names are shown in Chinese too. */
let example = false;
export function setNamesSource(source: string | undefined): void { example = EXAMPLE_SOURCE.test(source ?? ''); }

/** A room's (or any other) name; the example buildings' in the UI language, everyone else's as written. */
export function placeName(name: string, lang: DrawingLang = drawingLang()): string {
  return (example && lang === 'zh' && exampleZh(name)) || name;
}

/** A description or layer name the starter types come with, in the UI language. */
export function builtInText(text: string, lang: DrawingLang = drawingLang()): string {
  return lang === 'zh' && Object.prototype.hasOwnProperty.call(STARTER_ZH, text) ? STARTER_ZH[text] : text;
}

/** An MEP system's name; the library's own names in the UI language. */
export function systemLabel(sys: { system_type: string; name?: string }, lang: DrawingLang = drawingLang()): string {
  const preset = systemPreset(sys.system_type);
  // One the project uses without a definition is read with its code for a name
  if (!sys.name || sys.name === sys.system_type) return preset ? preset[lang === 'zh' ? 'zh' : 'en'] : sys.system_type;
  return preset && lang === 'zh' && preset.en === sys.name ? preset.zh : placeName(sys.name, lang);
}

/** A group's name; the default "Group 1" and "Array 1" in the UI language. */
export function groupLabel(t: T, name: string): string {
  const m = /^(Group|Array) (\d+)$/.exec(name);
  return m ? `${t(m[1] === 'Group' ? 'group.name' : 'group.array')} ${m[2]}` : name;
}

/** What to store for a text typed over a shown one: leaving it as shown keeps the stored text. */
export function typedText(typed: string, shown: string, stored: string): string {
  return typed === shown ? stored : typed;
}

/** A type's name in the language of a drawing or table (default the UI's). */
export function typeNameIn(type: { id: string; name: string }, lang: DrawingLang = drawingLang()): string {
  return typeLabel((key, vars) => dictionaryText(lang, key, vars), type);
}

function dictionaryText(lang: DrawingLang, key: string, vars?: Record<string, unknown>): string {
  const s = drawingLabel(lang, key, vars as Record<string, string>);
  return s === key ? String(vars?.defaultValue ?? key) : s;
}

/** A type's name; starter types not renamed by the user in the UI language. */
export function typeLabel(t: T, type: { id: string; name: string }): string {
  starterNames ??= new Map(starterTypes().map(s => [s.id, s.name]));
  return starterNames.get(type.id) === type.name ? t(`starterType.${type.id}`, { defaultValue: type.name }) : type.name;
}

/** A level's name in the language of a drawing or file (default the UI's), as the floor list shows it. */
export function levelNameIn(level: { id: string; name?: string; number?: string }, lang: DrawingLang = drawingLang()): string {
  return levelLabel((key, vars) => drawingLabel(lang, key, vars as Record<string, string>), level, lang);
}

/** A level's name; the default names (Level 3, Ground Floor, Roof) in the UI language. */
export function levelLabel(t: T, level: { id: string; name?: string; number?: string }, lang?: DrawingLang): string {
  const name = level.name || level.number || level.id;
  const m = /^Level (\d+)$/.exec(name);
  if (m) return t('levelName.level', { n: m[1], defaultValue: name });
  if (name === 'Ground Floor') return t('levelName.ground', { defaultValue: name });
  if (name === 'Roof') return t('levelName.roof', { defaultValue: name });
  return placeName(name, lang);
}

/** The name to store for what was typed over a level's shown name: leaving it as shown keeps the stored one. */
export function typedLevelName(t: T, level: { id: string; name?: string; number?: string }, text: string): string {
  const typed = text.trim();
  return !typed || typed === levelLabel(t, level) ? level.name ?? '' : typed;
}

/** A layer by name; nodes are listed for the accessories among them. */
export function layerLabel(t: T, table: string): string {
  const style = LAYER_STYLES[table];
  return table === 'mep_node' ? t('schedule.accessories') : style ? t(`display.${style.displayName}`) : table;
}
