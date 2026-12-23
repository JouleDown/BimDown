import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useEditorState } from '../state/EditorContext.tsx';
import { getProjectUnits, shownUnitLabel } from '../utils/units.ts';
import { Input } from './ui/input';
import { Field, FormDialog } from './ui/dialog';
import { LengthInput } from './LengthInput.tsx';

interface AddLevelDialogProps {
  open: boolean;
  onClose: () => void;
  onConfirm: (name: string, elevation: number) => void;
  defaultName: string;
  defaultElevation: number;
  title?: string;
  confirmLabel?: string;
}

export default function AddLevelDialog(props: AddLevelDialogProps) {
  return props.open ? <AddLevelForm {...props} /> : null;
}

function AddLevelForm({ onClose, onConfirm, defaultName, defaultElevation, title, confirmLabel }: AddLevelDialogProps) {
  const { t } = useTranslation();
  const unit = getProjectUnits(useEditorState());
  const [name, setName] = useState(defaultName);
  const [elevation, setElevation] = useState(String(defaultElevation));

  const submit = () => {
    const elev = parseFloat(elevation);
    if (isNaN(elev)) return false;
    onConfirm(name.trim() || defaultName, elev);
  };

  return (
    <FormDialog title={title ?? t('dialog.addLevel')} okLabel={confirmLabel ?? t('dialog.add')} onSubmit={submit} onClose={onClose} testId="add-level-dialog" bodyClassName="flex flex-col gap-3">
      <Field label={t('dialog.name')}><Input value={name} onChange={e => setName(e.target.value)} /></Field>
      <Field label={t('dialog.elevation')} unit={shownUnitLabel(unit, 'elevation')}>
        <LengthInput unit={unit} className="h-8" step={0.1} value={elevation} onCommit={setElevation} kind="elevation" testId="add-level-elevation" />
      </Field>
    </FormDialog>
  );
}
