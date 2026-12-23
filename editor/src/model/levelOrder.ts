/** Levels as a list shows them: the highest first, as they stand in a section. What is stored, numbered or exported goes from the lowest up. */
export function topFirst<T extends { elevation: number }>(levels: readonly T[]): T[] {
  return [...levels].sort((a, b) => a.elevation - b.elevation).reverse();
}
