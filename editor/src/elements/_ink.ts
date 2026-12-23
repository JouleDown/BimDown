/** A light material colour on the plan: as it is, or in dark a part of it over the background. */
export const inTheme = (color: string) => `color-mix(in srgb, ${color} var(--plan-fill), var(--bg-canvas))`;

/** A see-through fill in a line's colour, however that is written: #hex, hsl(), a name. */
export const lightFill = (color: string, percent: number) => `color-mix(in srgb, ${color} ${percent}%, transparent)`;
