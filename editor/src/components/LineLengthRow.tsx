/**
 * Length row for a selected wall-like line in the properties panel. Editing
 * it moves one end along the wall, with the walls at that corner
 * (model/wallLength.ts); the plan marks the end while the field has the focus.
 * Arc walls show it read-only.
 */
import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { useEditorDispatch, useEditorState } from '../state/EditorContext.tsx';
import { idOnLevel } from '../model/ids.ts';
import { wallLengthEdit } from '../model/wallLength.ts';
import { isPinned } from '../model/pins.ts';
import { setLengthOf } from '../state/modifyUi.ts';
import { isJoinable, wallLength } from '../geometry/wallJoins.ts';
import { formatLength, getProjectUnits, shownUnitLabel, unitsPerMetreOf } from '../utils/units.ts';
import { Label } from './ui/label';
import { WALL_LENGTH_LIMIT } from '../utils/lengthText.ts';
import { LengthInput } from './LengthInput.tsx';

export default function LineLengthRow({ id, editable, inputClass }: { id: string; editable: boolean; inputClass: string }) {
  const { t } = useTranslation();
  const state = useEditorState();
  const dispatch = useEditorDispatch();
  useEffect(() => () => setLengthOf(null), []);
  const el = state.document?.elements.get(idOnLevel(id, state.document.levelId));
  if (!isJoinable(el)) return null;
  const unit = getProjectUnits(state);
  const len = wallLength(el);
  const label = t('field.Length');
  const canEdit = editable && !el.arc;

  // Applied on Enter / blur: half-typed numbers would drag the neighbours about
  const onCommit = (v: string) => {
    const edit = wallLengthEdit(state.document!.elements, el.id, parseFloat(v));
    if (!edit) return { key: isPinned(el) ? 'input.pinned' : 'input.notApplied' };
    dispatch(edit);
  };

  return (
    <div className="px-3 pt-1" data-length-row onFocus={() => { if (canEdit) setLengthOf(el.id); }} onBlur={() => setLengthOf(null)}>
      <div className="-mx-1 flex items-center gap-2 rounded-md px-1 py-[3px] transition-colors hover:bg-foreground/[0.03]">
        <Label className="w-[72px] shrink-0 truncate text-[10px] text-muted-foreground" title={t('prop.lengthHint')}>{label}</Label>
        <div className="flex min-w-0 flex-1 items-center justify-end gap-1">
          {canEdit ? (
            <>
              <LengthInput unit={unit} className={inputClass} value={String(Number(len.toFixed(6)))} onCommit={onCommit} step={0.01} limit={WALL_LENGTH_LIMIT(unitsPerMetreOf(unit))} min={0.05 * unitsPerMetreOf(unit)} />
              <span className="w-4 shrink-0 select-none text-left text-[9px] text-muted-foreground/60">{shownUnitLabel(unit)}</span>
            </>
          ) : (
            <span className="truncate px-1.5 text-right text-[11px] tabular-nums text-foreground/70">{formatLength(len, unit)}</span>
          )}
        </div>
      </div>
    </div>
  );
}
