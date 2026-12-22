import { useMediaQuery } from './useMediaQuery.ts';

/** Phone layout (panels in drawers): narrow, or a phone held sideways.
 *  Same as the `phone` CSS variant in editor.css. */
export const PHONE_QUERY = '(max-width: 767.98px), (max-height: 500px) and (pointer: coarse)';

export function usePhoneLayout(): boolean {
  return useMediaQuery(PHONE_QUERY);
}
