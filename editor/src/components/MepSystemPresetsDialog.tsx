import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { cn } from '../lib/utils';
import { FormDialog } from './ui/dialog';
import type { SystemDef } from '../types.ts';
import { MEP_SYSTEM_PRESETS, DISCIPLINE_OPTIONS, presetSystemRows, type MepSystemPreset } from '../mep/systemPresets.ts';
import { drawingLang } from '../export/drawing/labels.ts';

interface Props {
  open: boolean;
  onClose: () => void;
  /** The project's systems: their codes are shown as added and skipped. */
  existing: SystemDef[];
  /** System codes the model's elements use (pre-checked when missing). */
  usedCodes: ReadonlySet<string>;
  onAdd: (rows: SystemDef[]) => void;
}

const codesOf = (p: MepSystemPreset) => [p.code, ...(p.aliases ?? [])];

/**
 * System library: tick the common systems (SA, RA, CHWS, DCW, FP, PWR …) and
 * add them to global/mep_system.csv in one go, each with its name, discipline
 * and distinct colour. Codes the project already has are shown as added.
 */
export default function MepSystemPresetsDialog(props: Props) {
  return props.open ? <PresetsForm {...props} /> : null;
}

function PresetsForm({ onClose, existing, usedCodes, onAdd }: Props) {
  const { t, i18n } = useTranslation();
  const lang = drawingLang(i18n.language);
  const have = new Set(existing.map(s => s.system_type.trim().toUpperCase()));
  const added = (p: MepSystemPreset) => codesOf(p).some(c => have.has(c));
  const inModel = (p: MepSystemPreset) => codesOf(p).some(c => usedCodes.has(c));
  const [picked, setPicked] = useState<Set<string>>(() =>
    // The systems the model already uses but the project lacks are ticked
    new Set(MEP_SYSTEM_PRESETS.filter(p => !added(p) && inModel(p)).map(p => p.code)));

  const available = MEP_SYSTEM_PRESETS.filter(p => !added(p));
  const toggle = (code: string) => setPicked(prev => {
    const next = new Set(prev);
    if (next.has(code)) next.delete(code); else next.add(code);
    return next;
  });
  const submit = () => {
    const rows = presetSystemRows(MEP_SYSTEM_PRESETS.map(p => p.code).filter(c => picked.has(c)), existing, usedCodes, lang);
    if (rows.length > 0) onAdd(rows);
  };
  const groups = DISCIPLINE_OPTIONS
    .map(d => ({ ...d, presets: MEP_SYSTEM_PRESETS.filter(p => p.discipline === d.value) }))
    .filter(g => g.presets.length > 0);

  return (
    <FormDialog title={t('dialog.mepSystemPresets.title')} hint={t('dialog.mepSystemPresets.hint')} okLabel={t('dialog.mepSystemPresets.add', { count: picked.size })}
      okTestId="mep-system-presets-add" okDisabled={picked.size === 0} onSubmit={submit} onClose={onClose} testId="mep-system-presets" className="w-96">
      <div className="mb-2 flex gap-3">
        <button type="button" className="cursor-pointer rounded-md border-none bg-transparent p-0 text-2xs text-primary hover:underline"
          onClick={() => setPicked(new Set(available.map(p => p.code)))}>{t('dialog.mepSystemPresets.all')}</button>
        <button type="button" className="cursor-pointer rounded-md border-none bg-transparent p-0 text-2xs text-primary hover:underline"
          onClick={() => setPicked(new Set(available.filter(inModel).map(p => p.code)))}>{t('dialog.mepSystemPresets.used')}</button>
        <button type="button" className="cursor-pointer rounded-md border-none bg-transparent p-0 text-2xs text-primary hover:underline"
          onClick={() => setPicked(new Set())}>{t('dialog.mepSystemPresets.none')}</button>
      </div>
      {groups.map(g => (
        <div key={g.value} className="mb-2">
          <div className="mb-0.5 text-2xs font-semibold text-muted-foreground">{t(g.label)}</div>
          {g.presets.map(p => {
            const done = added(p);
            return (
              <label key={p.code} data-code={p.code}
                className={cn('flex items-center gap-2 rounded-md px-1.5 py-1 text-xs pointer-coarse:py-2.5', done ? 'text-muted-foreground' : 'cursor-pointer hover:bg-accent')}>
                <input type="checkbox" disabled={done} checked={done || picked.has(p.code)} onChange={() => toggle(p.code)} />
                <span className="size-3 shrink-0 rounded-sm border border-black/20" style={{ backgroundColor: p.color }} />
                <span className="w-11 shrink-0 font-mono text-2xs text-foreground">{p.code}</span>
                <span className="flex-1 truncate">{lang === 'zh' ? p.zh : p.en}</span>
                {done
                  ? <span className="shrink-0 text-2xs text-muted-foreground">{t('dialog.mepSystemPresets.added')}</span>
                  : inModel(p) && <span className="shrink-0 text-2xs text-primary">{t('dialog.mepSystemPresets.inModel')}</span>}
              </label>
            );
          })}
        </div>
      ))}
    </FormDialog>
  );
}
