/** A light material colour on the plan: as it is, or in dark a part of it over the background. */
export const inTheme = (color: string) => `color-mix(in srgb, ${color} var(--plan-fill), var(--bg-canvas))`;
