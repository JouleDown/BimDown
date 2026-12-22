import { showNotice } from '../state/modifyUi.ts';
import { useUnderlayStore } from './UnderlayContext.tsx';
import { UnderlayImportError } from './store.ts';
import { UNDERLAY_ACCEPT } from './types.ts';

const TEST_ID = 'underlay-file';

/** The underlay the chosen file is for; null: a new one */
let replacing: string | null = null;

/** Open the file chooser of UnderlayFileInput: for a new underlay, or for the lost file of `replaceId`. */
export function pickUnderlayFile(replaceId?: string): void {
  replacing = replaceId ?? null;
  document.querySelector<HTMLInputElement>(`[data-testid="${TEST_ID}"]`)?.click();
}

/** The file input behind every "import underlay" button. Always mounted: the
 *  Underlays card may be in a closed drawer when the File menu asks for it. */
export function UnderlayFileInput() {
  const store = useUnderlayStore();
  if (!store?.canEdit) return null;
  const onFile = async (file: File | undefined) => {
    const id = replacing;
    replacing = null;
    if (!file) return;
    try {
      await (id ? store.replaceFile(id, file) : store.importFile(file));
    } catch (e) {
      const reason = e instanceof UnderlayImportError ? e.reason : 'failed';
      console.warn('Underlay import failed:', e);
      showNotice(`underlay.error.${reason}`, { name: file.name });
    }
  };
  return (
    <input type="file" accept={UNDERLAY_ACCEPT} className="hidden" data-testid={TEST_ID}
      onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; void onFile(f); }} />
  );
}
