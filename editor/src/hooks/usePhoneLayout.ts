import { useMediaQuery } from './useMediaQuery.ts';

/** The layouts beside the desktop one. Same as the variants of these names in
 *  editor.css: `compact` stacks the bars instead of putting them side by side,
 *  `phone` also puts the panels in drawers, `short` is a phone held sideways. */
const COMPACT = '(max-width: 1023.98px), (pointer: coarse)';
const PHONE = '(max-width: 767.98px), (pointer: coarse) and (max-width: 900px), (pointer: coarse) and (max-height: 500px)';
const SHORT = '(pointer: coarse) and (max-height: 500px)';

export const useCompactLayout = () => useMediaQuery(COMPACT);
export const usePhoneLayout = () => useMediaQuery(PHONE);
export const useShortLayout = () => useMediaQuery(SHORT);
