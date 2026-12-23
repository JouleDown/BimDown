/**
 * The project's MEP systems and those the open level uses, in the left column.
 * A click on a system selects all of it, the eye shows only it, "…" has the
 * rest (size its runs, edit, delete); systems used without being defined and
 * what has none are at the end.
 */
import { useMemo, useState } from 'react';
import { MoreHorizontal, Plus, ScanEye } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useEditorDispatch, useEditorState } from '../state/EditorContext.tsx';
import type { SystemDef } from '../types.ts';
import { showNotice } from '../state/modifyUi.ts';
import { freeId } from '../model/freeId.ts';
import { keyText } from '../utils/keyText.ts';
import { cn } from '../lib/utils.ts';
import { systemLabel } from '../model/displayNames.ts';
import { toSelectionId } from '../model/ids.ts';
import { takenIds } from '../model/takenIds.ts';
import { getProjectUnits, unitsPerMetreOf } from '../utils/units.ts';
import { resolveMepSystemColor } from '../elements/_mepLineShared.tsx';
import { collectLevels } from '../schedule/quantities.ts';
import PanelHead, { HEAD_BUTTON } from '../components/PanelHead.tsx';
import MepSystemDialog from '../components/MepSystemDialog.tsx';
import MepSystemPresetsDialog from '../components/MepSystemPresetsDialog.tsx';
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger, MenuAt } from '../components/ui/dropdown-menu';
import { TAGS_PX_PER_M } from '../components/planDetail.ts';
import { roundScale, screenScale } from '../utils/fitView.ts';
import { useFolded } from '../hooks/useFolded.ts';
import { drawingLang } from '../export/drawing/labels.ts';
import { systemPreset, usedSystemCodes } from './systemPresets.ts';
import { systemMemberIds, systemRows, type SystemRow } from './mepModel.ts';
import { inSystem, setMepView, useMepView, UNASSIGNED } from './mepView.ts';
import { sizeSystem } from './calc.ts';
import { isMepLineTable } from '../model/mepTopology.ts';
import { autoVent } from './autoVent.ts';

/** One line of the list. */
export interface SystemLine { code: string; /** As the project defines it. */ def?: SystemDef; curves: number; length: number; devices: number }

/** The defined systems, then the codes only the elements of the level name, then what has no system. */
export function systemLines(defs: readonly SystemDef[], rows: readonly SystemRow[]): SystemLine[] {
  const sum = (code: string, own: readonly SystemRow[]) => ({
    code, curves: own.reduce((n, r) => n + r.curves, 0), length: own.reduce((n, r) => n + r.length, 0), devices: own.reduce((n, r) => n + r.devices, 0),
  });
  return [
    ...defs.map(def => ({ def, ...sum(def.system_type, rows.filter(r => r.system !== UNASSIGNED && inSystem(r.system, def.system_type))) })),
    ...rows.filter(r => r.system === UNASSIGNED || !defs.some(d => inSystem(r.system, d.system_type))).map(r => sum(r.system, [r])),
  ];
}

export default function SystemsPanel() {
  const { t, i18n } = useTranslation();
  const state = useEditorState();
  const dispatch = useEditorDispatch();
  const view = useMepView();
  const { project, readonly, activeDiscipline, currentLevel: level } = state;
  const elements = state.document?.elements;
  // While drawing ducts and pipes it is their legend; elsewhere it is there, folded
  const [folded, toggle] = useFolded(activeDiscipline === 'mep' ? 'systems' : 'systems-elsewhere', activeDiscipline !== 'mep' && activeDiscipline !== 'all');
  const defs = useMemo<SystemDef[]>(() => project?.mepSystems ?? [], [project?.mepSystems]);
  const lines = useMemo(() => (folded ? [] : systemLines(defs, elements ? systemRows(elements) : [])), [folded, defs, elements]);
  const [dialog, setDialog] = useState<{ initial?: SystemDef } | null>(null);
  /** The library; the codes the model uses while it is open. */
  const [presetCodes, setPresetCodes] = useState<Set<string> | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; line: SystemLine } | null>(null);
  const [deadEnds, setDeadEnds] = useState(true);

  if (activeDiscipline !== 'mep' && defs.length === 0) return null;

  // One undo step each, saved by EditorShell
  const save = (next: SystemDef[]) => dispatch({ type: 'UPDATE_MEP_SYSTEMS', mepSystems: next });
  const submit = (system: SystemDef) => {
    if (system.id) { save(defs.map(s => (s.id === system.id ? system : s))); return; }
    save([...defs, { ...system, id: freeId('sys', new Set(defs.map(s => s.id))) }]);
  };
  const remove = (gone: SystemDef) => {
    save(defs.filter(s => s !== gone));
    showNotice('notice.deleted', { what: gone.name || gone.system_type, undo: keyText('⌘Z') });
  };
  const openPresets = () => {
    if (!project) return;
    const { levels, global } = collectLevels(project, state.document?.levelId, elements);
    setPresetCodes(usedSystemCodes([...global, ...levels.flatMap(l => l.elements)]));
  };
  const select = (code: string) => {
    const ids = elements ? systemMemberIds(elements, code) : [];
    if (ids.length) dispatch({ type: 'SELECT', ids: ids.map(id => (level ? toSelectionId(level, id) : id)) });
    else showNotice('mep.systems.noneHere');
  };
  const isolate = (code: string) => setMepView({ isolate: view.isolate === code ? null : code });
  const size = (code: string) => {
    if (!elements) return;
    let fits = 0;
    const resized = sizeSystem(elements, code, { taken: takenIds(state), deadEnds, levelId: level, count: n => { fits = n; } });
    if (resized.length) dispatch({ type: 'APPLY_PATCH', patches: new Map(resized.map(e => [e.id, e])), description: `Size ${code}` });
    // (not the reducers put in at the ports)
    const changed = resized.filter(e => isMepLineTable(e.tableName) && elements.has(e.id)).length;
    showNotice(changed ? 'mep.systems.sized' : fits ? 'mep.systems.sizedNone' : 'mep.systems.sizedNoFlow', { system: code, count: changed || fits, undo: keyText('⌘Z') });
  };
  const vent = () => {
    if (!elements) return;
    // One undoable patch: tees on the drains and the stack, risers, branches
    const r = autoVent(elements, { taken: takenIds(state), levelId: level, upm: unitsPerMetreOf(getProjectUnits(state)) });
    if (r.patch.length) dispatch({ type: 'APPLY_PATCH', patches: new Map(r.patch.map(e => [e.id, e])), description: 'Auto vent' });
    const skipped = new Map<string, number>();
    for (const s of r.skipped) skipped.set(s.reason, (skipped.get(s.reason) ?? 0) + 1);
    const fixtures = r.groups.reduce((s, g) => s + g.fixtures.length, 0);
    const said = [
      ...(fixtures ? [t('mep.vent.done', { groups: r.groups.length, n: fixtures })] : []),
      ...[...skipped].map(([reason, n]) => t(`mep.vent.skip.${reason}`, { n })),
    ];
    showNotice(said.length ? 'mep.vent.result' : 'mep.vent.nothing', { text: said.join(' · ') });
  };

  const colorOf = (l: SystemLine) => (l.code === UNASSIGNED ? 'transparent' : resolveMepSystemColor(l.code, l.def?.color));
  const nameOf = (l: SystemLine) => (l.code === UNASSIGNED ? t('mep.systems.unassigned') : l.def ? systemLabel(l.def) || l.def.id : presetName(l.code) ?? l.code);
  const presetName = (code: string) => { const p = systemPreset(code); return p && (drawingLang(i18n.language) === 'zh' ? p.zh : p.en); };
  /** A code only the elements name, as a row of the project's list. */
  const defOf = (l: SystemLine): SystemDef => ({ id: '', system_type: l.code, name: presetName(l.code) ?? l.code, color: colorOf(l), discipline: systemPreset(l.code)?.discipline ?? 'hvac' });

  return (
    <div data-testid="systems-panel" className="glass-panel flex min-h-9 shrink-[3] flex-col rounded-2xl border border-[var(--panel-border)] shadow-[var(--shadow-panel)]">
      <PanelHead title={t('panel.mepSystems')} folded={folded} onToggle={toggle}>
        {activeDiscipline === 'mep' && !folded && (
          <DropdownMenu>
            <DropdownMenuTrigger className={HEAD_BUTTON} title={t('panel.more')} aria-label={`${t('panel.mepSystems')}: ${t('panel.more')}`} data-testid="systems-more"><MoreHorizontal size={13} aria-hidden /></DropdownMenuTrigger>
            <DropdownMenuContent className="w-max">
              <DropdownMenuCheckboxItem checked={view.showTags} onCheckedChange={v => setMepView({ showTags: v })}
                title={t('mep.tagsTip', { all: roundScale(screenScale(TAGS_PX_PER_M.all)), big: roundScale(screenScale(TAGS_PX_PER_M.big)) })}>{t('mep.tags')}</DropdownMenuCheckboxItem>
              {!readonly && <>
                <DropdownMenuCheckboxItem checked={deadEnds} onCheckedChange={v => setDeadEnds(v)} title={t('mep.systems.deadEndsTip')} data-testid="mep-dead-ends">{t('mep.systems.deadEnds')}</DropdownMenuCheckboxItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem onClick={vent} title={t('mep.vent.tip')} data-testid="mep-auto-vent">{t('mep.vent.run')}</DropdownMenuItem>
              </>}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
        {!readonly && !folded && (
          <DropdownMenu>
            <DropdownMenuTrigger className={cn(HEAD_BUTTON, '-mr-0.5')} title={t('panel.addMepSystem')} aria-label={t('panel.addMepSystem')} data-testid="systems-add"><Plus size={14} aria-hidden /></DropdownMenuTrigger>
            <DropdownMenuContent className="w-max">
              <DropdownMenuItem onClick={openPresets} title={t('panel.mepSystem.presetsHint')} data-testid="mep-system-presets-open">{t('panel.mepSystem.addPresets')}…</DropdownMenuItem>
              <DropdownMenuItem onClick={() => setDialog({})} data-testid="mep-system-new">{t('panel.mepSystem.new')}…</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </PanelHead>
      {!folded && (
        <div className="flex min-h-0 flex-col gap-px overflow-y-auto px-2 pb-2">
          {lines.length === 0 && (
            <div className="px-2 py-2 text-center text-2xs text-muted-foreground">
              {t('panel.mepSystem.empty')}
              {!readonly && (
                <button type="button" className="mt-1 block w-full cursor-pointer border-none bg-transparent p-0 text-2xs text-primary hover:underline"
                  onClick={openPresets}>{t('panel.mepSystem.addPresets')}</button>
              )}
            </div>
          )}
          {lines.map(l => {
            const only = view.isolate === l.code, here = l.curves + l.devices > 0;
            return (
              <div key={l.def?.id || l.code} data-testid={`system-${l.code === UNASSIGNED ? 'none' : l.code}`}
                className={cn('group relative flex items-center rounded-md hover:bg-accent', only && 'bg-[var(--accent-dim)]')}
                onMouseEnter={() => setMepView({ highlight: l.code })} onMouseLeave={() => setMepView({ highlight: null })}
                onContextMenu={e => { e.preventDefault(); setMenu({ x: e.clientX, y: e.clientY, line: l }); }}>
                <button type="button" title={`${nameOf(l)}\n${here ? t('mep.systems.summary', { curves: l.curves, length: l.length.toFixed(1), devices: l.devices }) : t('mep.systems.noneHere')}`}
                  className={cn('flex h-6 min-w-0 flex-1 cursor-pointer items-center gap-2 border-none bg-transparent px-2 text-left text-2xs pointer-coarse:h-10',
                    only ? 'font-medium text-primary' : 'text-muted-foreground group-hover:text-foreground')}
                  onClick={() => select(l.code)} onDoubleClick={() => { if (!readonly && l.def) setDialog({ initial: l.def }); }}>
                  <span className={cn('size-3 shrink-0 rounded-sm border', l.code === UNASSIGNED ? 'border-dashed border-muted-foreground' : 'border-black/20', !here && 'opacity-50')} style={{ backgroundColor: colorOf(l) }} />
                  <span className="min-w-0 flex-1 truncate">{nameOf(l)}</span>
                  {l.code !== UNASSIGNED && <span className={cn('shrink-0 tabular-nums group-hover:mr-12 group-focus-within:mr-12 pointer-coarse:mr-20', only && 'mr-6 pointer-coarse:mr-20')}>{l.code}</span>}
                </button>
                <span className="absolute inset-y-0 right-0 flex items-center">
                  <button type="button" aria-pressed={only} onClick={() => isolate(l.code)} title={t('mep.systems.isolateTip')} aria-label={`${t('mep.systems.isolateTip')}: ${nameOf(l)}`}
                    className={cn('flex size-6 cursor-pointer items-center justify-center rounded-md border-none bg-transparent hover:bg-foreground/10 focus-visible:opacity-100 group-hover:opacity-100 pointer-coarse:size-10 pointer-coarse:opacity-100',
                      only ? 'text-primary group-hover:mr-0' : 'text-muted-foreground opacity-0 hover:text-foreground')}>
                    <ScanEye size={13} aria-hidden />
                  </button>
                  <button type="button" title={t('panel.more')} aria-label={`${nameOf(l)}: ${t('panel.more')}`} aria-haspopup="menu" data-testid="system-menu"
                    className={cn('size-6 cursor-pointer items-center justify-center rounded-md border-none bg-transparent text-muted-foreground hover:bg-foreground/10 hover:text-foreground focus-visible:opacity-100 group-hover:opacity-100 pointer-coarse:size-10 pointer-coarse:opacity-100',
                      only ? 'hidden group-hover:flex group-focus-within:flex pointer-coarse:flex' : 'flex opacity-0')}
                    onClick={e => { const r = e.currentTarget.getBoundingClientRect(); setMenu({ x: r.right + 6, y: r.top, line: l }); }}>
                    <MoreHorizontal size={13} aria-hidden />
                  </button>
                </span>
              </div>
            );
          })}
        </div>
      )}

      {menu && (
        <MenuAt x={menu.x} y={menu.y} onClose={() => setMenu(null)} className="w-max" data-testid="system-actions">
          <DropdownMenuItem onClick={() => select(menu.line.code)}>{t('mep.systems.select')}</DropdownMenuItem>
          <DropdownMenuItem onClick={() => isolate(menu.line.code)}>{t(view.isolate === menu.line.code ? 'mep.systems.showAll' : 'mep.systems.isolateTip')}</DropdownMenuItem>
          {!readonly && menu.line.code !== UNASSIGNED && <DropdownMenuItem onClick={() => size(menu.line.code)} title={t('mep.systems.sizeTip')}>{t('mep.systems.size')}</DropdownMenuItem>}
          {!readonly && !menu.line.def && menu.line.code !== UNASSIGNED && <DropdownMenuItem onClick={() => save([...defs, { ...defOf(menu.line), id: freeId('sys', new Set(defs.map(s => s.id))) }])}>{t('mep.systems.define')}</DropdownMenuItem>}
          {!readonly && menu.line.def && <DropdownMenuItem onClick={() => setDialog({ initial: menu.line.def })}>{t('mep.systems.edit')}…</DropdownMenuItem>}
          {!readonly && menu.line.def && <DropdownMenuItem variant="destructive" onClick={() => remove(menu.line.def!)}>{t('panel.delete')}</DropdownMenuItem>}
        </MenuAt>
      )}
      <MepSystemDialog open={!!dialog} initial={dialog?.initial} onClose={() => setDialog(null)} onConfirm={submit} existing={defs} />
      <MepSystemPresetsDialog open={presetCodes !== null} onClose={() => setPresetCodes(null)} existing={defs} usedCodes={presetCodes ?? new Set()}
        onAdd={rows => save([...defs, ...rows])} />
    </div>
  );
}
