/**
 * What the MEP view adds to the properties column: tabs, and under them the
 * connectivity check (problem list, one-click fixes), the circuits of each
 * panel (create, assign the selected devices, phase loads) and the clashes.
 */
/**
 * MEP panel (left side, MEP discipline): system browser (members, length,
 * select / isolate / size), connectivity check (problem list + plan markers,
 * one-click cap), electrical circuits (create on a panel, assign the
 * selected devices, loads), and flow / size of the selected run.
 */
import { metre } from '../annotation/geometry.ts';
import { useMemo } from 'react';
import { NumberInput } from '../components/NumberInput.tsx';
import { FIELD_BUTTON } from '../components/fieldClasses.ts';
import { useTranslation } from 'react-i18next';
import { useCoreEditorState, useEditorDispatch, useSelectionState } from '../state/EditorContext.tsx';
import type { CanonicalElement, LineElement, PointElement, SpatialLineElement } from '../model/elements.ts';
import { toElementId, toSelectionId, generateId, type TakenIds } from '../model/ids.ts';
import { defaultAttrs } from '../model/defaults.ts';
import { isMepLineTable } from '../model/mepTopology.ts';
import { endZ } from '../model/mepSplit.ts';
import { checkDocument, documentTrayFills, externalMep } from './mepModel.ts';
import { setMepView, useMepPage, useMepView, type MepPage } from './mepView.ts';
import { zoomPlanTo } from './clashView.tsx';
import { balancePhases, circuitsIn, isPanel, newCircuit, panelLoads, type PanelLoad } from './circuits.ts';
import { loadScheduleSettings, saveScheduleSettings, SCHEDULE_TOGGLE_EVENT } from '../components/SchedulePanel.tsx';
import { formatMepSize } from './sizes.ts';
import { useDisplayUnit } from '../utils/displayUnit.ts';
import { getProjectUnits } from '../utils/units.ts';
import type { ProjectUnit } from '../types.ts';
import { PHASE_OPTIONS, type MepProblem, type TrayFill } from './mepCheck.ts';
import { cn } from '../lib/utils.ts';
import { takenIds } from '../model/takenIds.ts';
import { transitionAtPort } from './transitions.ts';
import { panelLabel } from '../schedule/mepSchedules.ts';
import { drawingLang } from '../export/drawing/labels.ts';
import { Select, SelectContent, SelectItem, SelectTrigger } from '../components/ui/select';
import ClashTab from './ClashTab.tsx';

type MepCurve = LineElement | SpatialLineElement;

const NO_PHASE = '__none';
const btn = FIELD_BUTTON;
const PAGES: MepPage[] = ['properties', 'check', 'circuits', 'clash'];

/** The problems of the open level, while `on`. */
export function useMepProblems(on: boolean): MepProblem[] {
  const { document: doc, project, currentLevel } = useCoreEditorState();
  const { trayFillLimit } = useMepView();
  const elements = doc?.elements;
  const ext = useMemo(() => (on ? externalMep(project, currentLevel) : null), [on, project, currentLevel]);
  return useMemo(() => (elements && ext ? checkDocument(elements, ext, { trayFillLimit }) : NONE), [elements, ext, trayFillLimit]);
}
const NONE: MepProblem[] = [];

/** The pages of the right column in the MEP view: the properties, and the lists worked through beside the plan. */
export function MepTabs() {
  const { t } = useTranslation();
  const page = useMepPage();
  const count = useMepProblems(page === 'check').filter(p => p.severity === 'warning').length;
  return (
    <div role="tablist" className="flex min-w-0 flex-1 items-center overflow-x-auto [scrollbar-width:none]" data-testid="mep-tabs">
      {PAGES.map(k => (
        <button key={k} type="button" role="tab" aria-selected={page === k} onClick={() => setMepView({ page: k })} data-testid={`mep-tab-${k}`}
          className={cn('h-7 shrink-0 cursor-pointer whitespace-nowrap rounded-md border-none px-1 text-2xs font-medium pointer-coarse:h-10 pointer-coarse:px-2.5',
            page === k ? 'bg-[var(--accent-dim)] text-primary' : 'bg-transparent text-muted-foreground hover:text-foreground')}>
          {t(`mep.tab.${k}`)}{k === 'check' && count > 0 && <span className="ml-1 font-normal tabular-nums">{count}</span>}
        </button>
      ))}
    </div>
  );
}

/** The page under the tabs; the properties are the column's own. */
export default function MepPanel({ page }: { page: Exclude<MepPage, 'properties'> }) {
  const state = useCoreEditorState();
  const { selectedIds } = useSelectionState();
  const dispatch = useEditorDispatch();
  const view = useMepView();
  const elements = state.document?.elements;
  const level = state.currentLevel;
  const readonly = state.readonly;
  const sel = (ids: string[]) => dispatch({ type: 'SELECT', ids: ids.map(id => level ? toSelectionId(level, id) : id) });
  const problems = useMepProblems(page === 'check');
  const fills = useMemo(() => (elements && page === 'check' ? documentTrayFills(elements, view.trayFillLimit) : []), [elements, page, view.trayFillLimit]);

  if (!elements) return null;
  return (
      <div className="min-h-0 flex-1 overflow-y-auto px-2 py-2" data-testid="mep-panel">
        {page === 'check' && (
          <CheckTab problems={problems} fills={fills} readonly={readonly} onSelect={(id, at) => { sel([id]); if (at) zoomPlanTo(at, 3 * metre()); }}
            onDelete={p => dispatch({ type: 'DELETE_ELEMENTS', ids: [level ? toSelectionId(level, p.id) : p.id] })}
            onTransition={p => {
              const el = elements.get(p.id);
              if (!el || !isMepLineTable(el.tableName)) return;
              const ids = takenIds(state);
              for (const side of ['from', 'to'] as const) {
                const els = transitionAtPort(el as MepCurve, side, elements, ids, level);
                if (els) { dispatch({ type: 'APPLY_PATCH', patches: new Map(els.map(e => [e.id, e])), description: 'Add transition' }); return; }
              }
            }}
            onCap={p => {
              // One undoable patch (so it is saved as one change): the cap node and the run's ref to it.
              const el = elements.get(p.id);
              const cap = el ? capOpenEnd(el, takenIds(state), level) : null;
              if (!cap) {
                // The run ends on a fitting with nothing else: make that fitting the cap.
                const node = p.at && [...elements.values()].find(n => n.tableName === 'mep_node' && n.geometry === 'point'
                  && Math.hypot((n as PointElement).position.x - p.at![0], (n as PointElement).position.y - p.at![1]) < 0.01 * metre());
                if (node) dispatch({ type: 'UPDATE_ATTRS', id: node.id, attrs: { fitting: 'cap' } });
                return;
              }
              const curve = elements.get(cap.curveId)!;
              dispatch({ type: 'APPLY_PATCH', description: 'Cap open end', patches: new Map<string, CanonicalElement | null>([
                [cap.node.id, cap.node],
                [curve.id, { ...curve, attrs: { ...curve.attrs, [cap.side]: cap.node.id } }],
              ]) });
            }} />
        )}
        {page === 'circuits' && (
          <CircuitsTab elements={elements} selectedIds={selectedIds} readonly={readonly}
            onCreate={panelId => dispatch({ type: 'CREATE_ELEMENTS', elements: [newCircuit(panelId, elements, level, takenIds(state))], description: 'New circuit', selectPrimary: false })}
            onAssign={(ids, circuitId) => dispatch({ type: 'UPDATE_ATTRS_MANY', ids, attrs: { circuit_id: circuitId } })}
            onPatch={(attrsById, description) => {
              const patches = new Map<string, CanonicalElement>();
              for (const [id, attrs] of attrsById) {
                const el = elements.get(id);
                if (el) patches.set(id, { ...el, attrs: { ...el.attrs, ...attrs } });
              }
              if (patches.size) dispatch({ type: 'APPLY_PATCH', patches, description });
            }}
            onSchedule={() => {
              // Open the Schedule view on the panel schedule
              saveScheduleSettings(state.modelName, { ...loadScheduleSettings(state.modelName), catKey: 'panel' });
              window.dispatchEvent(new CustomEvent(SCHEDULE_TOGGLE_EVENT, { detail: { open: false } }));
              setTimeout(() => window.dispatchEvent(new CustomEvent(SCHEDULE_TOGGLE_EVENT, { detail: { open: true } })), 0);
            }} />
        )}
        {page === 'clash' && <ClashTab />}
      </div>
  );
}

function CheckTab({ problems, fills, readonly, onSelect, onCap, onTransition, onDelete }: {
  problems: MepProblem[]; fills: TrayFill[]; readonly: boolean; onSelect: (id: string, at?: MepProblem['at']) => void; onCap: (p: MepProblem) => void;
  onTransition: (p: MepProblem) => void; onDelete: (p: MepProblem) => void;
}) {
  const { t } = useTranslation();
  const view = useMepView();
  const unit = useDisplayUnit(getProjectUnits(useCoreEditorState()));
  const warnings = problems.filter(p => p.severity === 'warning');
  const infos = problems.filter(p => p.severity === 'info');
  return (
    <div className="flex flex-col gap-1">
      <label className="flex cursor-pointer items-center gap-1 px-1 text-2xs text-muted-foreground">
        <input type="checkbox" checked={view.showProblems} onChange={e => setMepView({ showProblems: e.target.checked, problemMarkers: new Map() })} />
        {t('mep.check.markers')}
      </label>
      {warnings.length === 0 && (
        <div className="px-2 py-2 text-center text-2xs text-success" data-testid="mep-check-clean">{t(infos.length ? 'mep.check.cleanNotes' : 'mep.check.clean')}</div>
      )}
      {[...warnings, ...infos].map((p, i) => (
        <div key={i} className="rounded-md px-1.5 py-[2px] text-2xs text-muted-foreground hover:bg-accent">
          <div className="flex items-center gap-1">
            <span className={cn('shrink-0 font-bold', p.severity === 'warning' ? 'text-destructive' : 'text-warning')}>!</span>
            <button type="button" className="min-w-0 flex-1 cursor-pointer truncate border-none bg-transparent p-0 text-left text-muted-foreground hover:text-foreground"
              onClick={() => onSelect(p.id, p.at)}>
              <span className="font-semibold">{t(`mep.problem.${p.code}`)}</span> · {p.id}
            </button>
            {!readonly && p.code === 'open_end' && (
              <button type="button" className={btn} onClick={() => onCap(p)}>{t('mep.check.cap')}</button>
            )}
            {!readonly && p.code === 'size_mismatch' && (
              <button type="button" className={btn} onClick={() => onTransition(p)} title={t('mep.check.fixTransitionTip')}>{t('mep.check.fixTransition')}</button>
            )}
            {!readonly && p.code === 'duplicate_segment' && (
              <button type="button" className={btn} onClick={() => onDelete(p)} title={t('mep.check.deleteTip')}>{t('mep.check.delete')}</button>
            )}
          </div>
          <div className="cursor-pointer pl-2 hover:text-foreground" onClick={() => onSelect(p.id, p.at)}>{problemText(t, p, unit)}</div>
        </div>
      ))}
      {fills.length > 0 && (
        <div className="mt-1 border-t border-border pt-1" data-testid="mep-tray-fill">
          <div className="flex items-center gap-1 px-1 text-2xs font-semibold text-foreground">
            <span className="flex-1">{t('mep.check.trayFill')}</span>
            <label className="flex items-center gap-1 font-normal text-muted-foreground" title={t('mep.check.trayLimitTip')}>
              {t('mep.check.trayLimit')}
              <NumberInput min={5} max={100} step={5} value={String(view.trayFillLimit)} testId="mep-tray-limit"
                onCommit={v => setMepView({ trayFillLimit: Number(v) })}
                className="h-7 w-11 rounded-md border border-border bg-transparent px-1 text-2xs tabular-nums" />%
            </label>
          </div>
          {fills.map(f => (
            <button key={f.id} type="button" onClick={() => onSelect(f.id)}
              className="flex w-full cursor-pointer items-center gap-1.5 rounded-md border-none bg-transparent px-1.5 py-[2px] text-left text-2xs text-muted-foreground hover:bg-accent">
              <span className="w-12 shrink-0 font-semibold text-foreground">{f.id}</span>
              <span className="h-1.5 min-w-0 flex-1 overflow-hidden rounded-md bg-muted">
                <span className={cn('block h-full', f.fill > f.limit ? 'bg-red-500' : 'bg-emerald-500')} style={{ width: `${Math.min(100, f.fill)}%` }} />
              </span>
              <span className={cn('w-24 shrink-0 text-right tabular-nums', f.fill > f.limit && 'text-destructive')}>
                {t('mep.check.trayFillRow', { fill: f.fill.toFixed(1), limit: f.limit, n: f.cables + f.conduits })}
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** The switchboards of the level with their circuits: load per phase, and what is on each. */
function CircuitsTab({ elements, selectedIds, readonly, onCreate, onAssign, onPatch, onSchedule }: {
  elements: ReadonlyMap<string, CanonicalElement>; selectedIds: Set<string>; readonly: boolean;
  onCreate: (panelId: string) => void; onAssign: (ids: string[], circuitId: string) => void;
  onPatch: (attrsById: Map<string, Record<string, string>>, description: string) => void; onSchedule: () => void;
}) {
  const { t } = useTranslation();
  const view = useMepView();
  const circuits = circuitsIn(elements);
  const selected = [...selectedIds].map(toElementId).map(id => elements.get(id)).filter((e): e is CanonicalElement => !!e);
  const devices = selected.filter(e => (e.tableName === 'terminal' || e.tableName === 'equipment') && !isPanel(e));
  const trays = selected.filter(e => e.tableName === 'cable_tray').map(e => e.id);
  const loads = new Map(panelLoads(circuits).map(l => [l.panelId, l]));
  // (a circuit may be on a panel of another level, or on one that is gone)
  const panelIds = [...new Set([...[...elements.values()].filter(isPanel).map(e => e.id), ...loads.keys()])];
  if (panelIds.length === 0) return <div className="px-2 py-3 text-center text-2xs text-muted-foreground" data-testid="mep-no-panel">{t('mep.circuits.noPanel')}</div>;
  return (
    <div className="flex flex-col gap-2">
      <div className="flex min-h-7 items-center gap-1 px-1">
        <label className="flex flex-1 cursor-pointer items-center gap-1.5 text-2xs text-muted-foreground">
          <input type="checkbox" checked={view.showCircuits} onChange={e => setMepView({ showCircuits: e.target.checked })} />
          {t('mep.circuits.wiring')}
        </label>
        <button type="button" className={btn} disabled={circuits.length === 0} onClick={onSchedule}
          title={t('mep.circuits.scheduleTip')} data-testid="mep-panel-schedule">
          {t('mep.circuits.schedule')}
        </button>
      </div>
      {!readonly && circuits.length > 0 && devices.length === 0 && <p className="px-1 text-2xs text-muted-foreground">{t('mep.circuits.assignHint')}</p>}
      {panelIds.map(id => {
        const load = loads.get(id);
        return (
          <section key={id} className={cn('rounded-md border border-border', selected.some(e => e.id === id) && 'border-primary')} data-testid="mep-panel-load">
            <div className="flex items-center gap-1 py-1 pl-2 pr-1">
              <span className="min-w-0 flex-1 truncate text-2xs font-semibold text-foreground">{panelLabel(elements.get(id), id, drawingLang())}</span>
              {!readonly && elements.has(id) && <button type="button" className={btn} onClick={() => onCreate(id)} data-testid="mep-new-circuit">{t('mep.circuits.new')}</button>}
            </div>
            {load && <PhaseLoads load={load} readonly={readonly} onPatch={onPatch} />}
            {load?.circuits.map(c => {
              const over = c.rating > 0 && c.current > c.rating * 0.8;
              return (
                <div key={c.id} className="flex flex-col gap-1 border-t border-border/60 px-2 py-1 text-2xs text-muted-foreground hover:bg-accent/50"
                  onMouseEnter={() => setMepView({ circuit: c.id })} onMouseLeave={() => setMepView({ circuit: null })} data-testid="mep-circuit">
                  <div className="flex items-center gap-1.5">
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-semibold text-foreground">{t('mep.circuits.number', { n: c.number || c.id })}{c.name && ` · ${c.name}`}</span>
                      <span className={cn('block tabular-nums', over && 'text-destructive')} data-testid="mep-circuit-summary">
                        {t('mep.circuits.summary', { devices: c.devices.length, load: Math.round(c.load) })}
                        {c.current > 0 ? ` · ${c.current.toFixed(1)}\u00a0A` : ''}{c.rating ? `\u00a0/\u00a0${c.rating}\u00a0A` : ''}
                      </span>
                    </span>
                    {!readonly && (
                      <Select value={c.phase || NO_PHASE}
                        onValueChange={v => {
                          const phase = !v || v === NO_PHASE ? '' : v;
                          if (phase !== c.phase) onPatch(new Map([[c.id, { phase, ...(phase === 'L1L2L3' ? { poles: '3' } : phase.length === 4 ? { poles: '2' } : phase ? { poles: '1' } : {}) }]]), 'Circuit phase');
                        }}>
                        <SelectTrigger size="sm" className="shrink-0 gap-0.5 px-1.5 text-2xs" title={t('mep.circuits.phaseTip')} aria-label={t('mep.circuits.phaseTip')} data-testid="mep-circuit-phase">{c.phase || '–'}</SelectTrigger>
                        <SelectContent>
                          <SelectItem value={NO_PHASE}>–</SelectItem>
                          {PHASE_OPTIONS.map(p => <SelectItem key={p} value={p}>{p}</SelectItem>)}
                        </SelectContent>
                      </Select>
                    )}
                  </div>
                  {!readonly && (devices.some(d => d.attrs.circuit_id !== c.id) || trays.length > 0) && (
                    <div className="flex flex-wrap gap-1">
                      {devices.some(d => d.attrs.circuit_id !== c.id) && (
                        <button type="button" className={btn} onClick={() => onAssign(devices.map(d => d.id), c.id)} title={t('mep.circuits.assignTip')} data-testid="mep-assign">
                          {t('mep.circuits.assign', { count: devices.length })}
                        </button>
                      )}
                      {trays.length > 0 && (
                        <button type="button" className={btn} onClick={() => onPatch(new Map([[c.id, { cable_trays: trays.join(';') }]]), 'Route cable')}
                          title={t('mep.circuits.routeTip')}>{t('mep.circuits.route', { n: trays.length })}</button>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </section>
        );
      })}
    </div>
  );
}

/** Above it a panel is called unbalanced, percent off the average. */
const BALANCED = 15;

function PhaseLoads({ load: pl, readonly, onPatch }: {
  load: PanelLoad; readonly: boolean; onPatch: (attrsById: Map<string, Record<string, string>>, description: string) => void;
}) {
  const { t } = useTranslation();
  const bal = balancePhases(pl.circuits);
  const high = pl.imbalance > BALANCED;
  const fmtW = (w: number) => (w >= 10000 ? `${(w / 1000).toFixed(1)} kW` : `${Math.round(w)} W`);
  return (
    <div className="flex flex-col gap-0.5 px-2 pb-1.5 text-2xs text-muted-foreground">
      <div className="grid grid-cols-3 gap-1 tabular-nums">
        {(['L1', 'L2', 'L3'] as const).map(ph => <span key={ph}>{ph} {fmtW(pl.perPhase[ph])}</span>)}
      </div>
      {pl.unassigned > 0 && <div className="text-warning">{t('mep.circuits.unassigned', { load: fmtW(pl.unassigned) })}</div>}
      {pl.total > pl.unassigned && (
        <div className={cn(high && 'text-destructive')} data-testid="mep-panel-imbalance">
          {high ? t(bal.changes.size > 0 || readonly ? 'mep.circuits.imbalance' : 'mep.circuits.imbalanceStays', { pct: Math.round(pl.imbalance) }) : t('mep.circuits.balanced')}
        </div>
      )}
      {!readonly && bal.changes.size > 0 && (
        <div className="flex items-center gap-1">
          <span className="min-w-0 flex-1" title={[...bal.changes].map(([id, ph]) => `${pl.circuits.find(c => c.id === id)?.number ?? id} → ${ph}`).join(', ')}>
            {t('mep.circuits.balanceHint', { n: bal.changes.size, pct: Math.round(bal.imbalance) })}
          </span>
          <button type="button" className={btn} data-testid="mep-balance"
            onClick={() => onPatch(new Map([...bal.changes].map(([id, ph]) => [id, { phase: ph }])), 'Balance phases')}
            title={t('mep.circuits.balanceTip')}>{t('mep.circuits.balance')}</button>
        </div>
      )}
    </div>
  );
}

/** A problem's message in the UI language (the check writes English). */
function problemText(t: (k: string, o?: Record<string, unknown>) => string, p: MepProblem, unit: ProjectUnit): string {
  if (!p.key) return p.message;
  const vars: Record<string, unknown> = { ...p.vars };
  // Sizes come in project units ("0.45×0.3"): on screen as everywhere else
  for (const k of ['size', 'portSize']) {
    const n = String(vars[k] ?? '').match(/[\d.]+/g)?.map(v => Number(v) / metre());
    if (n?.[0]) vars[k] = formatMepSize(String(vars.table), n[1] ? 'rect' : 'round', n[0], n[1] ?? n[0], { unit });
  }
  if (typeof vars.table === 'string') vars.table = t(`mep.table.${vars.table}`, { defaultValue: vars.table });
  return t(`mep.msg.${p.key}`, { ...vars, defaultValue: p.message });
}

/** A cap node for the first open end of a run. */
function capOpenEnd(el: CanonicalElement, ids: TakenIds, level: string): { node: PointElement; curveId: string; side: 'from' | 'to' } | null {
  if (!isMepLineTable(el.tableName) || (el.geometry !== 'line' && el.geometry !== 'spatial_line')) return null;
  const c = el as MepCurve;
  const side = !(c.attrs.from || '').trim() ? 'from' : !(c.attrs.to || '').trim() ? 'to' : null;
  if (!side) return null;
  const at = side === 'from' ? c.start : c.end;
  const id = generateId('mep_node', ids);
  const node: PointElement = {
    id, tableName: 'mep_node', discipline: 'mep', geometry: 'point', position: { ...at }, width: 0, height: 0,
    attrs: { ...defaultAttrs('mep_node', level), id, fitting: 'cap', kind: '', system_type: c.attrs.system_type ?? '', base_offset: String(endZ(c, side === 'from' ? 'start' : 'end')) },
  };
  return { node, curveId: c.id, side };
}
