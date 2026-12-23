import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useEditorDispatch, useEditorState } from '../state/EditorContext.tsx';
import { PROJECT_FIELDS, useProjectTitle } from '../state/projectName.ts';
import { PROJECT_NAMED_EVENT } from '../state/modifyUi.ts';
import { placeName } from '../model/displayNames.ts';
import type { ProjectUnit } from '../types.ts';
import { DISPLAY_UNITS, defaultUnitOf, setDisplayUnit, useDisplayUnit } from '../utils/displayUnit.ts';
import { getProjectUnits } from '../utils/units.ts';
import { Field, FormDialog } from './ui/dialog';
import { Input } from './ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger } from './ui/select';

/** What belongs to the project as a whole: its name and title-block details (in the files), and the unit lengths show in (this browser). */
export default function ProjectSettingsDialog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const state = useEditorState();
  const dispatch = useEditorDispatch();
  const title = useProjectTitle();
  const files = getProjectUnits(state);
  const shown = useDisplayUnit(files);
  const [unit, setUnit] = useState<ProjectUnit>(shown);
  const stored = state.project?.metadata;
  // Only what was typed is written: the rest may change while this is open (an AI run)
  const [typed, setTyped] = useState<Record<string, string>>({});

  /** An example's own name is shown in the UI language; left as shown it stays as stored. */
  const shownField = (key: string) => { const v = stored?.[key as 'client'] ?? ''; return key === 'project_name' ? placeName(v) : v; };

  const save = () => {
    if (unit !== shown) setDisplayUnit(unit === defaultUnitOf(files) ? null : unit);
    const fields = Object.fromEntries(Object.entries(typed).map(([k, v]) => [k, v.trim()] as const).filter(([k, v]) => v !== shownField(k)));
    if (state.readonly || Object.keys(fields).length === 0) return;
    dispatch({ type: 'UPDATE_METADATA', fields, persist: true });
    // The host app lists the project under the same name
    if (fields.project_name) window.dispatchEvent(new CustomEvent(PROJECT_NAMED_EVENT, { detail: { name: fields.project_name } }));
  };

  return (
    <FormDialog title={t('projectSettings.title')} okLabel={t('dialog.save')} onSubmit={save} onClose={onClose} testId="project-settings" className="w-96" bodyClassName="flex flex-col gap-3">
      {PROJECT_FIELDS.map(([key, label]) => (
        <Field key={key} label={t(label)}>
          <Input value={typed[key] ?? shownField(key)} disabled={state.readonly} data-testid={`meta-${key}`} maxLength={key === 'project_name' ? 120 : undefined}
            placeholder={key === 'project_name' ? title : undefined} onChange={e => setTyped(v => ({ ...v, [key]: e.target.value }))} />
        </Field>
      ))}
      <Field group label={t('projectSettings.unit')} className="mt-1 border-t border-border pt-3">
        <Select value={unit} onValueChange={v => { if (v) setUnit(v as ProjectUnit); }}>
          <SelectTrigger className="w-full" aria-label={t('projectSettings.unit')} data-testid="settings-unit"><span>{t(`unit.name.${unit}`)} ({unit})</span></SelectTrigger>
          <SelectContent>
            {DISPLAY_UNITS.map(u => <SelectItem key={u} value={u} data-testid={`settings-unit-${u}`}>{t(`unit.name.${u}`)} ({u})</SelectItem>)}
          </SelectContent>
        </Select>
        <p className="mt-1.5 text-2xs leading-relaxed text-muted-foreground">{t('projectSettings.unitHint', { unit: t(`unit.name.${files}`) })}</p>
      </Field>
    </FormDialog>
  );
}
