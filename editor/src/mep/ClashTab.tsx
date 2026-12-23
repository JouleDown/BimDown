/**
 * MEP panel, Clash tab: on-demand clash detection for the open level (its MEP
 * against its structure, walls, other MEP and the slab / framing of the level
 * above). Rows are grouped by severity; a click selects both elements, zooms
 * the plan to the clash and, in 3D, puts a section box around it and frames it.
 * Overlaps within the tolerance (modelling slack) are a collapsed "minor"
 * group, hidden by default. Tolerance / clearance are kept per project.
 */
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useCoreEditorState, useEditorDispatch } from '../state/EditorContext.tsx';
import { toSelectionId } from '../model/ids.ts';
import { NumberInput, type FieldReading } from '../components/NumberInput.tsx';
import { convertLength, getProjectUnits, readLength, unitsPerMetreOf } from '../utils/units.ts';
import { useDisplayUnit } from '../utils/displayUnit.ts';
import { itemTitle, type Names } from './itemName.ts';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { FIELD_BUTTON, FIELD_INPUT, FIELD_LABEL, FIELD_UNIT } from '../components/fieldClasses.ts';
import { cn } from '../lib/utils.ts';
import { detectClashes, clashCounts, type Clash, type ClashSeverity } from './clash.ts';
import { buildClashModel } from './clashModel.ts';
import { clashSectionBox, loadClashSettings, saveClashSettings, setClashView, useClashView, zoomPlanTo, SEVERITY_COLOR } from './clashView.tsx';

/** Tolerance and clearance are kept in mm; other units are read as such, 1 m at most. */
const readMm = (text: string): FieldReading => {
  const r = readLength(text, 'mm');
  if (!r) return { error: { key: 'input.notNumber' } };
  const mm = Math.round(convertLength(r.value, r.unit, 'mm') * 1000) / 1000;
  if (mm < 0) return { error: { key: 'input.notNegative' } };
  if (mm > 1000) return { error: { key: 'input.tooLarge', values: { max: '1000 mm' } } };
  return { value: String(mm), shown: String(mm) };
};
const SEVERITIES: ClashSeverity[] = ['high', 'medium', 'low'];

export default function ClashTab() {
  const { t } = useTranslation();
  const state = useCoreEditorState();
  const dispatch = useEditorDispatch();
  const view = useClashView();
  const model = state.modelName;
  const [settings, setSettings] = useState(() => ({ model, ...loadClashSettings(model) }));
  // Another project opened in this editor: its own settings.
  if (settings.model !== model) setSettings({ model, ...loadClashSettings(model) });
  const { tolerance, clearance } = settings;
  const update = (patch: Partial<{ tolerance: string; clearance: string }>) => {
    const next = { ...settings, ...patch };
    setSettings(next);
    saveClashSettings(model, { tolerance: next.tolerance, clearance: next.clearance });
  };
  const elements = state.document?.elements;
  const level = state.currentLevel;
  const upm = unitsPerMetreOf(getProjectUnits(state));
  const elevation = state.project?.levels.find(l => l.id === level)?.elevation ?? 0;
  const clashes = view.level === level ? view.clashes : null;
  const stale = !!clashes && view.source !== elements;

  const run = () => {
    if (!elements) return;
    const mm = (s: string) => Math.max(0, parseFloat(s) || 0) / 1000 * upm;
    const clashModel = buildClashModel(elements, { project: state.project, levelId: level, unitsPerMetre: upm });
    const found = detectClashes(clashModel, { tolerance: mm(tolerance), clearance: mm(clearance), minor: true });
    setClashView({ level, source: elements, clashes: found, toleranceMm: Math.max(0, parseFloat(tolerance) || 0), active: null, showMarkers: true });
  };

  const pick = (c: Clash, i: number) => {
    // Elements of the level above can't be selected from this level.
    const ids = [c.aScope === undefined ? c.a : null, c.bScope === undefined ? c.b : null].filter((x): x is string => !!x);
    dispatch({ type: 'SELECT', ids: ids.map(id => (level ? toSelectionId(level, id) : id)) });
    setClashView({ active: i });
    zoomPlanTo(c.at, 3 * upm);
    if (state.viewMode === '3d') {
      // Like Revit's selection box: a section box around the clash, then frame it.
      dispatch({ type: 'SET_SECTION_BOX', enabled: true, bounds: clashSectionBox(c.at, elevation, 3 * upm, 2 * upm, 0.6 * upm) });
      setTimeout(() => window.dispatchEvent(new Event('zoom-to-fit-3d')), 50);
    }
  };

  const counts = clashes ? clashCounts(clashes) : null;
  const minorCount = clashes ? clashes.filter(c => c.minor).length : 0;
  const hard = clashes ? clashes.length - minorCount : 0;
  const mmOf = (v: number) => Math.round((v / upm) * 1000);
  const names: Names = { t, elements: elements ?? new Map(), project: state.project, unit: useDisplayUnit(getProjectUnits(state)) };
  const label = (table: string, id: string, scope?: string) => `${itemTitle(names, table, id, scope)}${scope ? t('mep.clash.above') : ''}`;

  const row = (c: Clash, i: number) => (
    <button key={i} type="button" onClick={() => pick(c, i)} data-testid="clash-row"
      className={cn('flex cursor-pointer flex-col items-stretch rounded-md border-none bg-transparent px-1.5 py-[2px] text-left text-2xs text-muted-foreground hover:bg-accent hover:text-foreground',
        view.active === i && 'bg-[var(--accent-dim)] text-foreground')}>
      <span className="truncate">
        <span className="font-semibold text-foreground">{label(c.aTable, c.a, c.aScope)}</span>
        <span className="px-1">×</span>
        <span className="font-semibold text-foreground">{label(c.bTable, c.b, c.bScope)}</span>
      </span>
      <span className="flex gap-1.5 tabular-nums">
        <span>{t(`mep.clash.kind.${c.kind}`)}</span>
        <span>{c.kind === 'clearance' ? t('mep.clash.gap', { mm: mmOf(c.depth) }) : t('mep.clash.depth', { mm: mmOf(c.depth) })}</span>
        {c.systems.length > 0 && <span className="truncate">{c.systems.join(', ')}</span>}
      </span>
    </button>
  );

  return (
    <div className="flex flex-col gap-1" data-testid="mep-clash-tab">
      <div className="flex flex-col px-1 text-2xs text-muted-foreground">
        <label className="flex min-h-7 items-center gap-2" title={t('mep.clash.toleranceTip')}>
          <span className={FIELD_LABEL}>{t('mep.clash.tolerance')}</span>
          <NumberInput className={FIELD_INPUT} value={tolerance} step={5} min={0} max={1000} read={readMm} onCommit={v => update({ tolerance: v })} testId="clash-tolerance" />
          <span className={FIELD_UNIT}>mm</span>
        </label>
        <label className="flex min-h-7 items-center gap-2" title={t('mep.clash.clearanceTip')}>
          <span className={FIELD_LABEL}>{t('mep.clash.clearance')}</span>
          <NumberInput className={FIELD_INPUT} value={clearance} step={5} min={0} max={1000} read={readMm} onCommit={v => update({ clearance: v })} testId="clash-clearance" />
          <span className={FIELD_UNIT}>mm</span>
        </label>
        <button type="button" className={cn(FIELD_BUTTON, 'mt-1 justify-center text-foreground')} onClick={run} disabled={!elements} data-testid="clash-run">
          {clashes ? t('mep.clash.rerun') : t('mep.clash.run')}
        </button>
      </div>
      {clashes && (
        <label className="flex min-h-7 cursor-pointer items-center gap-1.5 px-1 text-2xs text-muted-foreground">
          <input type="checkbox" checked={view.showMarkers} onChange={e => setClashView({ showMarkers: e.target.checked })} />
          {t('mep.clash.markers')}
          {stale && <span className="ml-auto text-warning">{t('mep.clash.stale')}</span>}
        </label>
      )}
      {!clashes && <div className="px-2 py-2 text-center text-2xs text-muted-foreground">{t('mep.clash.hint')}</div>}
      {clashes && hard === 0 && (
        <div className="px-2 py-2 text-center text-2xs text-success" data-testid="clash-clean">{t('mep.clash.clean')}</div>
      )}
      {clashes && counts && SEVERITIES.filter(s => counts[s] > 0).map(sev => (
        <div key={sev} className="flex flex-col gap-px" data-testid={`clash-group-${sev}`}>
          <div className="flex items-center gap-1.5 px-1 pt-1 text-2xs font-semibold text-foreground">
            <span className="size-2 rounded-full" style={{ backgroundColor: SEVERITY_COLOR[sev] }} />
            {t(`mep.clash.severity.${sev}`)} <span className="font-normal tabular-nums text-muted-foreground">{counts[sev]}</span>
          </div>
          {clashes.map((c, i) => c.minor || c.severity !== sev ? null : row(c, i))}
        </div>
      ))}
      {clashes && minorCount > 0 && (
        <div className="flex flex-col gap-px" data-testid="clash-group-minor">
          <button type="button" onClick={() => setClashView({ showMinor: !view.showMinor })} title={t('mep.clash.minorTip')} aria-expanded={view.showMinor}
            className="flex cursor-pointer items-center gap-1.5 border-none bg-transparent px-1 pt-1 text-left text-2xs font-semibold text-muted-foreground hover:text-foreground"
            data-testid="clash-minor-toggle">
            {view.showMinor ? <ChevronDown size={12} aria-hidden /> : <ChevronRight size={12} aria-hidden />}
            {t('mep.clash.minor', { n: minorCount, mm: view.toleranceMm })}
          </button>
          {view.showMinor && clashes.map((c, i) => c.minor ? row(c, i) : null)}
        </div>
      )}
    </div>
  );
}
