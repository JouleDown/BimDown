/**
 * Dialogs of the modify / level / selection commands: pick levels (copy to
 * levels, paste aligned to selected levels), duplicate level, edit level
 * (name, number, elevation, move the levels above), selection filter, save
 * selection, and the keyboard shortcut cheat sheet.
 */
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Search } from 'lucide-react';
import type { TFunction } from 'i18next';
import { useEditorDispatch, useEditorState } from '../state/EditorContext.tsx';
import { openDialog, PROJECT_SETTINGS_EVENT, showNotice, useModifyUi, type ModifyDialog } from '../state/modifyUi.ts';
import { getLayerGroups, listedLayers } from '../state/selectors.ts';
import { filterSelection, selectionCategories } from '../state/selectionOps.ts';
import { copyToLevels, pasteAligned, readClipboard } from '../state/clipboardCommands.ts';
import { LAYER_STYLES, type Level } from '../types.ts';
import { formatElevation, formatLength, getProjectUnits, shownUnitLabel, unitsPerMetreOf } from '../utils/units.ts';
import { WHEEL_DEVICES, setWheelDevice, useWheelDevice } from '../utils/wheelInput.ts';
import { keyText } from '../utils/keyText.ts';
import { actsNow, SINGLE_KEYS, TWO_LETTER, whereActs, type Shortcut, type ShortcutGroup } from '../tools/shortcuts.ts';
import { Field, FormDialog } from './ui/dialog';
import { Input } from './ui/input';
import { LengthInput } from './LengthInput.tsx';
import ProjectSettingsDialog from './ProjectSettingsDialog.tsx';
import RenumberDialog from './RenumberDialog.tsx';
import { FLOOR_SLAB_TABLES } from '../state/levelEdits.ts';
import { MAX_COPIES, storeyHeight, typicalFloors } from '../state/typicalFloors.ts';
import { NumberInput } from './NumberInput.tsx';
import { idOnLevel } from '../model/ids.ts';
import { cn } from '../lib/utils';
import { topFirst } from '../model/levelOrder.ts';
import { layerLabel, levelLabel, typedLevelName } from '../model/displayNames.ts';

const LINK = 'cursor-pointer rounded-md border-none bg-transparent p-0 text-2xs text-primary hover:underline';
const ROW = 'flex items-center gap-2 rounded-md px-2 py-1.5 text-xs pointer-coarse:py-2.5';

/** A long list opens where the open level is. */
const inView = (el: HTMLElement | null) => el?.scrollIntoView?.({ block: 'nearest' });

/** "L2", "L2 to Roof". */
function levelRange(t: TFunction, ls: Level[]): string {
  const [a, b] = [ls[0], ls[ls.length - 1]].map(l => (l ? levelLabel(t, l) : ''));
  return a === b ? a : t('levels.range', { from: a, to: b });
}

function LevelsDialog({ mode, onClose }: { mode: 'copy' | 'paste'; onClose: () => void }) {
  const { t } = useTranslation();
  const state = useEditorState();
  const dispatch = useEditorDispatch();
  const unit = getProjectUnits(state);
  const levels = topFirst(state.project?.levels ?? []);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [roofOnTop, setRoofOnTop] = useState(true);
  const toggle = (id: string) => setPicked(p => { const n = new Set(p); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  // Copying floor slabs to the top level: offer to make them roof slabs.
  const topId = levels[0]?.id;
  const hasFloorSlabs = mode === 'copy' && [...state.selectedIds].some(sid => {
    const el = state.document?.elements.get(idOnLevel(sid, state.document.levelId));
    return !!el && FLOOR_SLAB_TABLES.has(el.tableName) && (el.attrs.function || 'floor') === 'floor';
  });
  const ok = async () => {
    const ids = [...picked];
    if (mode === 'copy') {
      copyToLevels(state, dispatch, ids, hasFloorSlabs && roofOnTop);
      return;
    }
    const p = await readClipboard();
    if (!p) { showNotice('notice.clipboardEmpty'); return; }
    const err = pasteAligned(state, dispatch, p, { levels: ids });
    showNotice(err ?? 'notice.pastedToLevels', { count: ids.length });
  };
  return (
    <FormDialog title={t(mode === 'copy' ? 'levels.copyTo' : 'levels.pasteTo')} onClose={onClose} testId="levels-dialog"
      onSubmit={() => { void ok(); }} okLabel={t(mode === 'copy' ? 'levels.copy' : 'ctx.paste')} okDisabled={picked.size === 0}>
      <div className="-mx-2 flex flex-col">
        {levels.map(l => {
          const disabled = mode === 'copy' && l.id === state.currentLevel;
          return (
            <label key={l.id} ref={l.id === state.currentLevel ? inView : undefined} className={cn(ROW, disabled ? 'opacity-40' : 'cursor-pointer hover:bg-accent')}>
              <input type="checkbox" disabled={disabled} checked={picked.has(l.id)} onChange={() => toggle(l.id)} data-level={l.id} />
              <span className="flex-1">{levelLabel(t, l)}</span>
              <span className="text-2xs tabular-nums text-muted-foreground">{formatElevation(l.elevation, unit)}</span>
            </label>
          );
        })}
      </div>
      <div className="mt-2 flex gap-2 text-2xs">
        <button type="button" className={LINK}
          onClick={() => setPicked(new Set(levels.filter(l => mode !== 'copy' || l.id !== state.currentLevel).map(l => l.id)))}>{t('dialog.all')}</button>
        <button type="button" className={LINK} onClick={() => setPicked(new Set())}>{t('dialog.none')}</button>
      </div>
      {hasFloorSlabs && topId && picked.has(topId) && (
        <label className="mt-2 flex cursor-pointer items-center gap-2 text-xs">
          <input type="checkbox" checked={roofOnTop} onChange={e => setRoofOnTop(e.target.checked)} data-testid="copy-roof-on-top" />
          <span>{t('levels.roofOnTop')}</span>
        </label>
      )}
    </FormDialog>
  );
}

function DuplicateLevelDialog({ levelId, onClose }: { levelId: string; onClose: () => void }) {
  const { t } = useTranslation();
  const state = useEditorState();
  const dispatch = useEditorDispatch();
  const levels = state.project?.levels ?? [];
  const unit = getProjectUnits(state);
  const [countSet, setCount] = useState(1);
  const [heightSet, setHeight] = useState(() => storeyHeight(levels, levelId) ?? 3 * unitsPerMetreOf(unit));
  /** What is being typed: the lines below follow it. */
  const [countTyped, typeCount] = useState<string | null>(null), [heightTyped, typeHeight] = useState<string | null>(null);
  const count = Number(countTyped ?? countSet), height = Number(heightTyped ?? heightSet);
  /** As typed over the name offered. */
  const [name, setName] = useState<string | null>(null);
  const copyName = (l: Level) => {
    const names = new Set(levels.map(x => levelLabel(t, x))), first = `${levelLabel(t, l)} ${t('levels.copySuffix')}`;
    for (let n = 1; ; n++) { const free = n === 1 ? first : `${first} ${n}`; if (!names.has(free)) return free; }
  };
  const src = levels.find(l => l.id === levelId);
  const offered = typicalFloors(state, levelId, count, height, copyName);
  if (!src || !offered) return null;
  const shownName = levelLabel(t, offered.copies[0]);
  const typed = name?.trim() && name.trim() !== shownName ? name.trim() : undefined;
  const plan = typed ? typicalFloors(state, levelId, count, height, copyName, typed)! : offered;

  const range = (ls: Level[]) => levelRange(t, ls);
  const at = (l: Level) => formatElevation(l.elevation, unit);
  const [first, last] = [plan.copies[0], plan.copies[count - 1]];
  const above = levels.filter(l => l.elevation > src.elevation);
  const lines = [
    count > 1 ? t('levels.newMany', { names: range(plan.copies), from: at(first), to: at(last) }) : t('levels.newOne', { name: range(plan.copies), at: at(first) }),
    above.length > 0 && t('levels.aboveMove', { names: range([...above].sort((a, b) => a.elevation - b.elevation)), by: formatElevation(count * height, unit) }),
    plan.renamed.length > 0 && t('levels.aboveRenamed', { from: range(plan.renamed.map(r => r.from)), to: range(plan.renamed.map(r => r.to)) }),
  ].filter(Boolean);

  const ok = () => {
    dispatch({ type: 'DUPLICATE_LEVEL', levelId, copies: plan.copies, others: plan.others });
    dispatch({ type: 'SET_LEVEL', levelId: first.id });
    showNotice('notice.levelDuplicated', { name: range(plan.copies) });
  };
  return (
    <FormDialog title={t('levels.duplicate')} onClose={onClose} testId="duplicate-level-dialog"
      onSubmit={ok} okLabel={t('levels.duplicate')} bodyClassName="flex flex-col gap-3" hint={t('levels.duplicateHint', { name: levelLabel(t, src) })}>
      <div className="grid grid-cols-2 gap-3">
        <Field label={t('levels.copies')}>
          <NumberInput className="h-8" integer min={1} max={MAX_COPIES} value={String(countSet)} onCommit={v => setCount(Number(v))} onDraft={typeCount} testId="dup-count" />
        </Field>
        <Field label={t('levels.storeyHeight')} unit={shownUnitLabel(unit, 'elevation')}>
          <LengthInput unit={unit} className="h-8" step={0.1} min={0} limit={{ positive: true }} value={String(heightSet)} onCommit={v => setHeight(Number(v))} onDraft={typeHeight} kind="elevation" testId="dup-height" />
        </Field>
      </div>
      <Field label={t(count > 1 ? 'levels.firstName' : 'dialog.name')}>
        <Input value={name ?? shownName} onChange={e => setName(e.target.value)} onBlur={() => { if (!typed) setName(null); }} data-testid="dup-name" />
      </Field>
      <div className="flex min-h-14 flex-col gap-1 text-2xs leading-relaxed text-muted-foreground" data-testid="dup-plan">
        {lines.map((line, i) => <p key={i}>{line}</p>)}
      </div>
    </FormDialog>
  );
}

function EditLevelDialog({ levelId, onClose }: { levelId: string; onClose: () => void }) {
  const { t } = useTranslation();
  const state = useEditorState();
  const dispatch = useEditorDispatch();
  const level = state.project?.levels.find(l => l.id === levelId);
  const unit = getProjectUnits(state);
  const [name, setName] = useState(level ? levelLabel(t, level) : '');
  const [number, setNumber] = useState(level?.number ?? '');
  const [elevation, setElevation] = useState(String(level?.elevation ?? 0));
  /** As it is being typed. */
  const [typed, setTyped] = useState<string | null>(null);
  const [moveAbove, setMoveAbove] = useState(true);
  if (!level) return null;
  const e = parseFloat(typed ?? elevation);
  const above = (state.project?.levels ?? []).filter(l => l.elevation > level.elevation).sort((a, b) => a.elevation - b.elevation);
  const changed = above.length > 0 && Number.isFinite(e) && e !== level.elevation;
  const ok = () => {
    if (!Number.isFinite(e)) return false;
    dispatch({ type: 'RENAME_LEVEL', levelId, name: typedLevelName(t, level, name), number: number.trim() || level.number, elevation: e, moveAbove: changed && moveAbove });
  };
  return (
    <FormDialog title={t('levels.edit')} onClose={onClose} testId="edit-level-dialog"
      onSubmit={ok} okLabel={t('dialog.save')} bodyClassName="flex flex-col gap-3">
      <Field label={t('dialog.name')}><Input value={name} onChange={ev => setName(ev.target.value)} /></Field>
      <Field label={t('levels.number')}><Input value={number} onChange={ev => setNumber(ev.target.value)} /></Field>
      <Field label={t('dialog.elevation')} unit={shownUnitLabel(unit, 'elevation')}>
        <LengthInput unit={unit} className="h-8" step={0.1} value={elevation} onCommit={setElevation} onDraft={setTyped} kind="elevation" testId="level-elevation" />
      </Field>
      {/* Always takes its room: a line appearing would move Save away from under the click */}
      <label className={`flex cursor-pointer items-start gap-2 text-xs text-muted-foreground ${changed ? '' : 'invisible'}`}>
        <input type="checkbox" className="mt-0.5" checked={moveAbove} onChange={ev => setMoveAbove(ev.target.checked)} data-testid="move-above" />
        <span>{t('levels.moveAboveBy', { names: levelRange(t, above), dir: t(e > level.elevation ? 'levels.up' : 'levels.down'), by: formatLength(Math.abs(e - level.elevation), unit) })}</span>
      </label>
      <p className="text-2xs leading-relaxed text-muted-foreground">{t('levels.elevationRule')}</p>
    </FormDialog>
  );
}

function FilterDialog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const state = useEditorState();
  const dispatch = useEditorDispatch();
  const cats = useMemo(() => selectionCategories(state), [state]);
  const [keep, setKeep] = useState<Set<string>>(() => new Set(cats.map(c => c.table)));
  const total = cats.reduce((n, c) => n + (keep.has(c.table) ? c.count : 0), 0);
  return (
    <FormDialog title={t('filter.title')} onClose={onClose} testId="filter-dialog"
      onSubmit={() => filterSelection(state, dispatch, keep)} okLabel={t('type.ok')} okDisabled={keep.size === 0}>
      <div className="-mx-2 flex flex-col">
        {cats.map(c => {
          const style = LAYER_STYLES[c.table];
          return (
            <label key={c.table} className={cn(ROW, 'cursor-pointer hover:bg-accent')}>
              <input type="checkbox" checked={keep.has(c.table)} data-table={c.table}
                onChange={() => setKeep(k => { const n = new Set(k); if (n.has(c.table)) n.delete(c.table); else n.add(c.table); return n; })} />
              <span className="flex-1">{style ? t(`display.${style.displayName}`) : c.table}</span>
              <span className="text-2xs tabular-nums text-muted-foreground">{c.count}</span>
            </label>
          );
        })}
      </div>
      <div className="mt-2 flex items-center gap-2 text-2xs">
        <button type="button" className={LINK} onClick={() => setKeep(new Set(cats.map(c => c.table)))}>{t('dialog.all')}</button>
        <button type="button" className={LINK} onClick={() => setKeep(new Set())}>{t('dialog.none')}</button>
        <span className="ml-auto text-muted-foreground">{t('filter.total', { count: total })}</span>
      </div>
    </FormDialog>
  );
}

/** VV: Revit's Visibility/Graphics — which categories the view draws. */
function VisibilityDialog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const state = useEditorState();
  const dispatch = useEditorDispatch();
  const cats = useMemo(() => {
    const keys = new Map<string, string>();
    for (const floor of state.project?.floors.values() ?? []) {
      for (const l of floor.layers) keys.set(`${l.discipline}/${l.tableName}`, l.tableName);
    }
    for (const gl of state.project?.globalLayers ?? []) keys.set(`${gl.discipline}/${gl.tableName}`, gl.tableName);
    if (state.grids.length) keys.set('reference/grid', 'grid');
    // Drawn on the open level and not in its stored layers yet
    for (const el of state.document?.elements.values() ?? []) if (LAYER_STYLES[el.tableName]) keys.set(`${el.discipline}/${el.tableName}`, el.tableName);
    return [...keys].map(([key, table]) => ({ key, table }))
      .sort((a, b) => (LAYER_STYLES[a.table]?.order ?? 99) - (LAYER_STYLES[b.table]?.order ?? 99));
  }, [state.project, state.grids, state.document]);
  // What this level has none of is neither on nor off
  const counts = useMemo(() => new Map<string, number>(getLayerGroups(state).flatMap(g => listedLayers(g.layers).map(l => [`${l.discipline}/${l.tableName}`, l.csvRows.size] as const))), [state]);
  const here = cats.filter(c => counts.get(c.key)), none = cats.filter(c => !counts.get(c.key) && LAYER_STYLES[c.table] && c.table !== 'connector' && c.table !== 'mep_node');
  const [shown, setShown] = useState<Set<string>>(() => new Set(here.filter(c => state.visibleLayers.has(c.key)).map(c => c.key)));
  const apply = () => {
    const next = new Set(state.visibleLayers);
    for (const c of here) { if (shown.has(c.key)) next.add(c.key); else next.delete(c.key); }
    dispatch({ type: 'SET_VISIBLE_LAYERS', keys: next });
  };
  return (
    <FormDialog title={t('vv.title')} onClose={onClose} testId="visibility-dialog"
      onSubmit={apply} okLabel={t('type.ok')}>
      <div className="-mx-2 flex flex-col">
        {[...here, ...none].map(c => {
          const count = counts.get(c.key) ?? 0;
          return (
            <label key={c.key} className={cn(ROW, count ? 'cursor-pointer hover:bg-accent' : 'opacity-40')}>
              <input type="checkbox" checked={shown.has(c.key)} disabled={!count} data-layer-key={c.key}
                onChange={() => setShown(k => { const n = new Set(k); if (n.has(c.key)) n.delete(c.key); else n.add(c.key); return n; })} />
              <span className="flex-1">{layerLabel(t, c.table)}</span>
              <span className="text-2xs text-muted-foreground">{t(`discipline.${c.key.split('/')[0]}`, { defaultValue: c.key.split('/')[0] })}</span>
              <span className="w-8 text-right text-2xs tabular-nums text-muted-foreground">{count}</span>
            </label>
          );
        })}
      </div>
      <div className="mt-2 flex items-center gap-2 text-2xs">
        <button type="button" className={LINK} onClick={() => setShown(new Set(here.map(c => c.key)))}>{t('dialog.all')}</button>
        <button type="button" className={LINK} onClick={() => setShown(new Set())}>{t('dialog.none')}</button>
      </div>
    </FormDialog>
  );
}

function SaveSetDialog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const dispatch = useEditorDispatch();
  const state = useEditorState();
  const [name, setName] = useState(() => `${t('selectionSet.default')} ${(state.selectionSets?.length ?? 0) + 1}`);
  return (
    <FormDialog title={t('selectionSet.save')} onClose={onClose} testId="save-set-dialog"
      onSubmit={() => dispatch({ type: 'SAVE_SELECTION_SET', name })} okLabel={t('dialog.save')} okDisabled={!name.trim()}>
      <Field label={t('dialog.name')}><Input value={name} onChange={e => setName(e.target.value)} /></Field>
    </FormDialog>
  );
}

const GROUP_ORDER: ShortcutGroup[] = ['draw', 'modify', 'annotate', 'select', 'view'];

/** One row per command: its two-letter and single-key shortcuts together. */
function merged(list: Shortcut[]): [string, Shortcut[]][] {
  const byLabel = new Map<string, Shortcut[]>();
  for (const s of list) byLabel.set(s.labelKey, [...(byLabel.get(s.labelKey) ?? []), s]);
  return [...byLabel];
}

/** Which device scrolls: told by itself, or as set here (utils/wheelInput.ts). */
function WheelSetting() {
  const { t } = useTranslation();
  const device = useWheelDevice();
  return (
    <div className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-1 border-y border-border py-2 text-xs" data-testid="wheel-setting">
      <span className="text-foreground">{t('wheel.title')}</span>
      <div className="flex gap-1" role="radiogroup" aria-label={t('wheel.title')}>
        {WHEEL_DEVICES.map(d => (
          <button key={d} type="button" role="radio" aria-checked={device === d} data-testid={`wheel-${d}`} onClick={() => setWheelDevice(d)}
            className={cn('h-7 cursor-pointer rounded-md border bg-transparent px-2', device === d ? 'border-primary text-foreground' : 'border-border text-muted-foreground hover:bg-accent')}>
            {t(`wheel.${d}`)}
          </button>
        ))}
      </div>
      <span className="text-muted-foreground">{t(`wheel.${device}.hint`)}</span>
    </div>
  );
}

export function ShortcutsPanel({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const state = useEditorState();
  const [query, setQuery] = useState('');
  const q = query.trim().toLowerCase();
  const matches = ([labelKey, keys]: [string, Shortcut[]]) => !q || t(labelKey).toLowerCase().includes(q)
    || keys.some(s => s.keys.toLowerCase().startsWith(q) || keyText(s.keys).toLowerCase().startsWith(q));
  const groups = GROUP_ORDER.map(g => ({ g, rows: merged([...TWO_LETTER, ...SINGLE_KEYS].filter(s => s.group === g)).filter(matches) })).filter(x => x.rows.length > 0);
  return (
    <FormDialog title={t('shortcut.title')} onClose={onClose} className="w-[560px]" testId="shortcuts-panel">
      <div className="sticky top-0 z-10 -mt-0.5 bg-card pb-3">
        <Search size={14} aria-hidden className="pointer-events-none absolute left-2.5 top-2 text-muted-foreground pointer-coarse:top-3.5" />
        <Input autoFocus={!window.matchMedia?.('(pointer: coarse)').matches} value={query} onChange={e => setQuery(e.target.value)} placeholder={t('shortcut.search')} aria-label={t('shortcut.search')} data-testid="shortcut-search"
          className="h-7.5 pl-8 text-xs pointer-coarse:h-10" onKeyDown={e => {
            // The first Esc empties the box, the next closes the list
            if (e.key === 'Escape' && query && !e.nativeEvent.isComposing) { e.preventDefault(); e.stopPropagation(); setQuery(''); }
          }} />
      </div>
      {!q && <p className="mb-3 text-xs text-muted-foreground">{t('shortcut.intro')}</p>}
      {!q && <WheelSetting />}
      {groups.length === 0 && <p className="py-6 text-center text-xs text-muted-foreground">{t('shortcut.none')}</p>}
      <div className="grid grid-cols-2 gap-x-6 phone:grid-cols-1 gap-y-3">
        {groups.map(({ g, rows }) => (
          <div key={g}>
            <div className="mb-1 text-2xs font-semibold text-muted-foreground">{t(`shortcut.group.${g}`)}</div>
            {rows.map(([labelKey, keys]) => {
              const now = keys.some(s => actsNow(s, state)), where = whereActs(keys);
              return (
                <div key={labelKey} className="flex items-center justify-between gap-2 py-[2px] text-xs" data-testid={`shortcut-${labelKey}`} data-now={now}>
                  <span className={now ? 'text-foreground' : 'text-muted-foreground'}>
                    {t(labelKey)}
                    {where && <span className="ml-1.5 whitespace-nowrap text-2xs text-muted-foreground">{t(where)}</span>}
                  </span>
                  <span className="flex shrink-0 gap-1">
                    {keys.map(s => {
                      const on = actsNow(s, state);
                      return (
                        <kbd key={s.keys} title={on ? undefined : t('shortcut.idle')}
                          className={cn('rounded-sm border px-1.5 font-mono text-2xs', on ? 'border-border bg-muted text-foreground' : 'border-border/50 bg-transparent text-muted-foreground/60')}>{keyText(s.keys)}</kbd>
                      );
                    })}
                  </span>
                </div>
              );
            })}
          </div>
        ))}
      </div>
    </FormDialog>
  );
}

export default function ModifyDialogs() {
  const ui = useModifyUi();
  const close = () => openDialog(null);
  useEffect(() => {
    const open = () => openDialog({ kind: 'projectSettings' });
    window.addEventListener(PROJECT_SETTINGS_EVENT, open);
    return () => window.removeEventListener(PROJECT_SETTINGS_EVENT, open);
  }, []);
  const d: ModifyDialog | null = ui.dialog;
  if (!d) return null;
  switch (d.kind) {
    case 'levels': return <LevelsDialog mode={d.mode} onClose={close} />;
    case 'duplicateLevel': return <DuplicateLevelDialog levelId={d.levelId} onClose={close} />;
    case 'editLevel': return <EditLevelDialog levelId={d.levelId} onClose={close} />;
    case 'filter': return <FilterDialog onClose={close} />;
    case 'saveSet': return <SaveSetDialog onClose={close} />;
    case 'shortcuts': return <ShortcutsPanel onClose={close} />;
    case 'renumber': return <RenumberDialog onClose={close} />;
    case 'projectSettings': return <ProjectSettingsDialog onClose={close} />;
    case 'visibility': return <VisibilityDialog onClose={close} />;
  }
}
