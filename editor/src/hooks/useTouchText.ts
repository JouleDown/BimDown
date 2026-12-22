import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { useTouchInput } from './useTouchInput.ts';

/** `t` that prefers the touch wording ("tap", no keys) of a text while a finger is in use: `<key>.touch`. */
export function useTouchText() {
  const { t } = useTranslation();
  const touch = useTouchInput();
  return useCallback(
    (key: string): string => (touch ? t([`${key}.touch`, key]) : t(key)),
    [t, touch],
  );
}
