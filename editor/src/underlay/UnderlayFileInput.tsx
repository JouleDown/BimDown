import { useTranslation } from 'react-i18next';
import { useUnderlayStore } from './UnderlayContext.tsx';
import { UnderlayImportError } from './store.ts';
import { UNDERLAY_ACCEPT } from './types.ts';

const TEST_ID = 'underlay-file';

/** Open the file chooser of UnderlayFileInput. */
export function pickUnderlayFile(): void {
  document.querySelector<HTMLInputElement>(`[data-testid="${TEST_ID}"]`)?.click();
}

/** The file input behind every "import underlay" button. Always mounted: the
 *  Underlays card may be in a closed drawer when the File menu asks for it. */
export function UnderlayFileInput() {
  const { t } = useTranslation();
  const store = useUnderlayStore();
  if (!store?.canEdit) return null;
  const onFile = async (file: File | undefined) => {
    if (!file) return;
    try {
      await store.importFile(file);
    } catch (e) {
      const reason = e instanceof UnderlayImportError ? e.reason : 'failed';
      const detail = e instanceof Error && e.message !== reason ? ` (${e.message})` : '';
      window.alert(t(`underlay.error.${reason}`) + detail);
    }
  };
  return (
    <input type="file" accept={UNDERLAY_ACCEPT} className="hidden" data-testid={TEST_ID}
      onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; void onFile(f); }} />
  );
}
