let suffix = '';
/** While an AI run works in the project it counts its new ids on like the editor does: the editor's get a letter (`w-12a`), so that both never make the same one. */
export function setOthersWriting(on: boolean): void { suffix = on ? 'a' : ''; }

/** The next free `{prefix}-{n}` that is not in `used`. */
export function freeId(prefix: string, used: ReadonlySet<string>): string {
  let n = 1;
  while (used.has(`${prefix}-${n}`) || used.has(`${prefix}-${n}${suffix}`)) n++;
  return `${prefix}-${n}${suffix}`;
}
