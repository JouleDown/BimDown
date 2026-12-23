import { metre } from '../annotation/geometry.ts';
import { memo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useTouchText } from '../hooks/useTouchText.ts';
import type { Level, ProjectUnit, SystemDef } from '../types.ts';
import { LAYER_STYLES } from '../types.ts';
import { useEditorState, useEditorDispatch } from '../state/EditorContext.tsx';
import type { LayerGroup } from '../state/editorTypes.ts';
import { listedLayers, STRUCTURE_IN_ARCH_TABLES } from '../state/selectors.ts';
import { Focus, MoreHorizontal, Plus, SlidersHorizontal, X } from 'lucide-react';
import { ScrollArea } from './ui/scroll-area';
import { Icon } from './Icons.tsx';
import { cn } from '../lib/utils';
import LayerElementList from './LayerElementList.tsx';
import AddLevelDialog from './AddLevelDialog.tsx';
import ConfirmDialog from './ConfirmDialog.tsx';
import MepSystemDialog from './MepSystemDialog.tsx';
import MepSystemPresetsDialog from './MepSystemPresetsDialog.tsx';
import { usedSystemCodes } from '../mep/systemPresets.ts';
import { collectLevels } from '../schedule/quantities.ts';
import MepPanel from '../mep/MepPanel.tsx';
import { resolveMepSystemColor } from '../elements/_mepLineShared.tsx';
import { formatElevation, getProjectUnits, shownUnitLabel } from '../utils/units.ts';
import { freeLevelId } from '../state/levelEdits.ts';
import { nextLevelName } from '../state/typicalFloors.ts';
import { LengthInput } from './LengthInput.tsx';
import ViewsList from '../views/ViewsList.tsx';
import UnderlayPanel from '../underlay/UnderlayPanel.tsx';
import { openDialog, showNotice } from '../state/modifyUi.ts';
import { DropdownMenuItem, MenuAt } from './ui/dropdown-menu';
import { applyTempHide, setTempHide, useTempHide } from '../state/tempHide.ts';
import { useTempHideText } from './TempHideFrame.tsx';
import { copyToLevels } from '../state/clipboardCommands.ts';
import { keyText } from '../utils/keyText.ts';
import { keptWithout } from '../state/removeLevel.ts';
import { layerLabel, levelLabel, typedLevelName, systemLabel } from '../model/displayNames.ts';

interface LeftPanelProps {
  levels: Level[];
  currentLevel: string;
  layerGroups: LayerGroup[];
  visibleLayers: Set<string>;
}

/** Context menu for level items. In the body: the left column is a stacking context of its own, below the other panels. */
function LevelContextMenu({
  x, y, onRename, onDuplicate, onCopyHere, onDelete, onClose,
}: {
  x: number; y: number;
  onRename: () => void; onDuplicate: () => void; onCopyHere?: () => void; onDelete: () => void; onClose: () => void;
}) {
  const { t } = useTranslation();
  return (
    <MenuAt x={x} y={y} onClose={onClose} className="w-max" data-testid="level-menu">
      <DropdownMenuItem onClick={onRename}>{t('levels.edit')}…</DropdownMenuItem>
      <DropdownMenuItem onClick={onDuplicate} data-testid="level-duplicate">{t('levels.duplicate')}…</DropdownMenuItem>
      {onCopyHere && <DropdownMenuItem onClick={onCopyHere} data-testid="level-copy-here">{t('levels.copySelectionHere')}</DropdownMenuItem>}
      <DropdownMenuItem variant="destructive" onClick={onDelete}>{t('panel.delete')}</DropdownMenuItem>
    </MenuAt>
  );
}

/** A level: click opens it, double-click renames it, a click on the open one's elevation (a double-click on any) edits that; right-click or "…" for the rest. */
function LevelRow({ level, above, current, readonly, unit, onMenu }: {
  level: Level; /** How many levels are above it. */ above: number; current: boolean; readonly: boolean; unit: ProjectUnit; onMenu: (x: number, y: number) => void;
}) {
  const { t } = useTranslation();
  const dispatch = useEditorDispatch();
  const [renaming, setRenaming] = useState(false);
  const [moving, setMoving] = useState(false);
  const name = levelLabel(t, level), elevation = formatElevation(level.elevation, unit);
  const color = current
    ? 'border-primary bg-[var(--accent-dim)] font-medium text-primary'
    : 'border-transparent text-muted-foreground hover:bg-accent hover:text-foreground';

  if (renaming) {
    const commit = (text: string) => {
      setRenaming(false);
      const next = typedLevelName(t, level, text);
      if (next !== (level.name ?? '')) dispatch({ type: 'RENAME_LEVEL', levelId: level.id, name: next, number: level.number, elevation: level.elevation });
    };
    return (
      <input autoFocus defaultValue={name} aria-label={t('dialog.name')} data-testid="level-rename"
        className="w-full rounded-md border border-primary bg-background px-2 py-[5px] text-2xs text-foreground outline-none select-text"
        onFocus={e => e.target.select()}
        onBlur={e => commit(e.target.value)}
        onKeyDown={e => {
          if (e.key === 'Enter') e.currentTarget.blur();
          if (e.key === 'Escape') { e.stopPropagation(); setRenaming(false); }
        }} />
    );
  }
  if (moving) {
    // As in the dialog, the levels above keep their storey heights
    const move = (v: string) => {
      const to = parseFloat(v);
      if (!Number.isFinite(to) || to === level.elevation) return;
      dispatch({ type: 'RENAME_LEVEL', levelId: level.id, name: level.name ?? '', number: level.number, elevation: to, moveAbove: true });
      showNotice(above > 0 ? 'notice.levelMovedAbove' : 'notice.levelMoved', { name, at: formatElevation(to, unit), count: above });
    };
    return (
      <div className={cn('flex items-center justify-between gap-2 rounded-md border px-2 py-px text-2xs', color)}
        ref={el => { const input = el?.querySelector('input'); if (input && !el!.contains(document.activeElement)) { input.focus(); input.select(); } }}
        onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget)) setMoving(false); }}
        onKeyDown={e => {
          if (e.key === 'Escape') { e.stopPropagation(); setMoving(false); }
          if (e.key === 'Enter' && !e.currentTarget.querySelector('[aria-invalid="true"]')) setMoving(false);
        }}>
        <span className="min-w-0 flex-1 truncate">{name}</span>
        <LengthInput unit={unit} kind="elevation" step={0.1} value={String(level.elevation)} onCommit={move} testId="level-elevation-inline"
          className="h-6 w-20 rounded-sm bg-background px-1 text-right text-2xs text-foreground" />
        <span className="shrink-0 text-muted-foreground">{shownUnitLabel(unit, 'elevation')}</span>
      </div>
    );
  }
  return (
    <div className="group relative flex">
      <button
        className={cn('flex min-w-0 flex-1 items-center justify-between rounded-md px-2 py-[5px] text-2xs transition-all', 'border cursor-pointer text-left', color)}
        onClick={() => dispatch({ type: 'SET_LEVEL', levelId: level.id })}
        onDoubleClick={() => { if (!readonly) setRenaming(true); }}
        onContextMenu={e => {
          e.preventDefault();
          if (!readonly) onMenu(e.clientX, e.clientY);
        }}
        title={`${name} (${elevation})`}
      >
        <span className="flex-1 truncate">{name}</span>
        <span data-testid="level-elevation-text" title={readonly ? undefined : t('levels.editElevation')}
          className={cn('ml-2 rounded-sm px-0.5 text-2xs tabular-nums text-muted-foreground', !readonly && 'transition-[margin] group-hover:mr-6 group-focus-within:mr-6 pointer-coarse:mr-10', !readonly && current && 'cursor-text hover:bg-foreground/10 hover:text-foreground')}
          onClick={e => { if (!readonly && current) { e.stopPropagation(); setMoving(true); } }}
          onDoubleClick={e => { if (!readonly) { e.stopPropagation(); setMoving(true); } }}>
          {elevation}
        </span>
      </button>
      {!readonly && (
        <button
          className="absolute inset-y-0 right-1 my-auto flex size-7 cursor-pointer items-center justify-center rounded-md border-none bg-transparent text-muted-foreground opacity-0 hover:bg-foreground/10 hover:text-foreground focus-visible:opacity-100 group-hover:opacity-100 pointer-coarse:right-0 pointer-coarse:opacity-100"
          onClick={e => { const r = e.currentTarget.getBoundingClientRect(); onMenu(r.right + 6, r.top); }}
          title={t('levels.more')} aria-label={`${name}: ${t('levels.more')}`} aria-haspopup="menu" data-testid="level-menu"
        >
          <MoreHorizontal size={13} />
        </button>
      )}
    </div>
  );
}

/** Something is hidden, and the click that shows it again. */
function HiddenRow({ text, action, onClick }: { text: string; action: string; onClick: () => void }) {
  return (
    <div className="flex items-center gap-2">
      <span className="min-w-0 flex-1">{text}</span>
      <button type="button" onClick={onClick}
        className="shrink-0 cursor-pointer border-none bg-transparent p-0 text-2xs font-medium text-primary hover:underline pointer-coarse:min-h-10 pointer-coarse:px-1">{action}</button>
    </div>
  );
}

// ─── Main LeftPanel ──────────────────────────────────────────────────────────

function LeftPanel({
  levels,
  currentLevel,
  layerGroups,
  visibleLayers,
}: LeftPanelProps) {
  const { t } = useTranslation();
  const tt = useTouchText();
  const dispatch = useEditorDispatch();
  const editorState = useEditorState();
  const { activeDiscipline, selectedIds, readonly, project, hiddenLayers, viewMode } = editorState;
  const tempHide = useTempHide();
  const tempHideText = useTempHideText(tempHide);
  const projectUnit = getProjectUnits(editorState);
  const mepSystems: SystemDef[] = project?.mepSystems ?? [];
  const deleteMessage = (level: Level) => {
    const { count, stairs } = keptWithout(editorState, level.id);
    return [t('dialog.deleteLevelMessage', { name: levelLabel(t, level), undo: keyText('⌘Z') }),
      count > 0 && t('dialog.deleteLevelKept', { count }), stairs > 0 && t('dialog.deleteLevelStairs', { count: stairs })].filter(Boolean).join(' ');
  };
  const [showAddLevel, setShowAddLevel] = useState(false);
  const [expandedLayer, setExpandedLayer] = useState<string | null>(null);
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number; level: Level } | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Level | null>(null);
  /** When non-null, opens the MEP system dialog. `null` slot is the add path;
   *  passing an existing SystemDef opens it in edit mode. */
  const [mepSystemDialog, setMepSystemDialog] = useState<{ open: boolean; initial?: SystemDef }>({ open: false });
  /** System library picker; holds the system codes the model uses while open. */
  const [presetCodes, setPresetCodes] = useState<Set<string> | null>(null);
  const openPresets = () => {
    if (!project) return;
    const { levels, global } = collectLevels(project, editorState.document?.levelId, editorState.document?.elements);
    setPresetCodes(usedSystemCodes([...global, ...levels.flatMap(l => l.elements)]));
  };

  // An undo step, saved by EditorShell
  const saveMepSystems = (next: SystemDef[]) => dispatch({ type: 'UPDATE_MEP_SYSTEMS', mepSystems: next });

  const handleMepSystemSubmit = (system: SystemDef) => {
    if (system.id) {
      // Edit: replace by id.
      saveMepSystems(mepSystems.map(s => s.id === system.id ? system : s));
    } else {
      // Add: generate the next sys-N id.
      const existing = new Set(mepSystems.map(s => s.id));
      let n = 1;
      while (existing.has(`sys-${n}`)) n++;
      saveMepSystems([...mepSystems, { ...system, id: `sys-${n}` }]);
    }
  };

  const handleMepSystemDelete = (id: string) => {
    const gone = mepSystems.find(s => s.id === id);
    if (!gone) return;
    saveMepSystems(mepSystems.filter(s => s !== gone));
    showNotice('notice.deleted', { what: gone.name || gone.system_type, undo: keyText('⌘Z') });
  };

  /** What the Add level dialog offers: the default name after the highest */
  const newLevel = { id: '', name: nextLevelName(levels) };

  // The systems legend is relevant when the user is working in MEP, OR when
  // any system has already been defined (so other disciplines can still see
  // the legend's colors as reference). Read-only sessions still see the
  // legend; the add/edit/delete affordances are gated on !readonly below.
  const showMepSystemsPanel = activeDiscipline === 'mep' || mepSystems.length > 0;

  const currentGroupLayers = (() => {
    let layers: typeof layerGroups[0]['layers'];
    if (activeDiscipline === 'all') {
      layers = layerGroups.flatMap(g => g.layers);
    } else {
      const group = layerGroups.find(g => g.discipline === activeDiscipline);
      layers = group ? group.layers : [];
      // Architecture view also lists the structure it shows (columns, walls, slabs).
      if (activeDiscipline === 'architecture' && editorState.viewOptions?.showStructureInArch) {
        const str = layerGroups.find(g => g.discipline === 'structure');
        layers = [...layers, ...(str?.layers ?? []).filter(l => STRUCTURE_IN_ARCH_TABLES.has(l.tableName))];
      }
      // The grid is drawn in every discipline
      if (activeDiscipline !== 'reference') layers = [...layers, ...(layerGroups.find(g => g.discipline === 'reference')?.layers ?? [])];
    }
    return listedLayers(layers).sort((a, b) => {
      const oa = LAYER_STYLES[a.tableName]?.order ?? 99;
      const ob = LAYER_STYLES[b.tableName]?.order ?? 99;
      return oa - ob;
    });
  })();

  // What the user switched off among the layers of this level
  const listed = new Set(layerGroups.flatMap(g => listedLayers(g.layers).map(l => `${l.discipline}/${l.tableName}`)));
  const hiddenHere = [...hiddenLayers].filter(k => listed.has(k));

  return (
    <div data-canvas-overlay="left" className="pointer-events-none [&>*]:pointer-events-auto absolute left-3 top-[var(--bars-top)] bottom-[var(--bars-bottom)] phone:top-3 phone:bottom-3 phone:z-50 z-30 flex w-52 phone:w-72 flex-col gap-2 select-none">
      {/* Floor Switcher */}
      <div data-tour="floors" className="glass-panel flex min-h-24 shrink max-h-[40%] flex-col rounded-2xl border border-[var(--panel-border)] shadow-[var(--shadow-panel)]">
        <div className="flex shrink-0 items-center justify-between px-4 pb-1.5 pt-2.5">
          <span className="whitespace-nowrap text-2xs font-semibold text-muted-foreground">
            {t('panel.floors')}
          </span>
          {!readonly && (
            <button
              className="-my-1.5 -mr-1.5 flex size-7 cursor-pointer items-center justify-center rounded-md border-none bg-transparent text-sm text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
              onClick={() => setShowAddLevel(true)}
              title={t('panel.addLevel')}
              aria-label={t('panel.addLevel')}
            >
              <Plus size={14} aria-hidden />
            </button>
          )}
        </div>
        <div className="flex min-h-0 flex-1 flex-col gap-px overflow-y-auto px-2 pb-2">
          {levels.map(level => (
            <LevelRow key={level.id} level={level} above={levels.filter(l => l.elevation > level.elevation).length} current={currentLevel === level.id} readonly={readonly}
              unit={projectUnit}
              onMenu={(x, y) => setContextMenu({ x, y, level })} />
          ))}
        </div>
      </div>

      <ViewsList />

      {/* Layers: never squeezed below ~4 rows by the panels under it (MEP view) */}
      <div data-testid="layers-panel" className="glass-panel flex min-h-[7.5rem] shrink-[20] flex-col overflow-hidden rounded-2xl border border-[var(--panel-border)] shadow-[var(--shadow-panel)]">
        <div className="flex shrink-0 items-center justify-between px-4 pb-1 pt-2.5">
          <span className="whitespace-nowrap text-2xs font-semibold text-muted-foreground">{t('panel.layers')}</span>
          <button type="button" title={`${t('vv.title')} (VV)`} aria-label={t('vv.title')} data-testid="layers-visibility"
            className="-my-1.5 -mr-1.5 flex size-7 cursor-pointer items-center justify-center rounded-md border-none bg-transparent text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
            onClick={() => openDialog({ kind: 'visibility' })}>
            <SlidersHorizontal size={13} aria-hidden />
          </button>
        </div>
        {(tempHide || hiddenHere.length > 0) && (
          <div className="mx-2 mb-1 flex shrink-0 flex-col gap-1 rounded-md bg-accent/60 px-2 py-1 text-2xs text-muted-foreground" data-testid="hidden-content">
            {hiddenHere.length > 0 && (
              <HiddenRow text={t('panel.layersHidden', { count: hiddenHere.length })} action={t('panel.showAll')}
                onClick={() => dispatch({ type: 'SET_VISIBLE_LAYERS', keys: new Set([...visibleLayers, ...hiddenLayers]) })} />
            )}
            {tempHide && <HiddenRow text={tempHideText} action={t('tempHide.restore')} onClick={() => setTempHide(null)} />}
          </div>
        )}
        <ScrollArea className="min-h-0 flex-1 px-2 pb-2">
          <div className="mb-1">
            {currentGroupLayers.every(l => l.discipline === 'reference') && (
              <p className="m-0 px-2 py-1.5 text-2xs leading-relaxed text-muted-foreground" data-testid="layers-empty">{t(readonly ? 'panel.layersNone' : 'panel.layersEmpty')}</p>
            )}
            {currentGroupLayers.map(layer => {
              const key = `${layer.discipline}/${layer.tableName}`;
              const isVisible = visibleLayers.has(key), only = tempHide?.mode === 'isolate' && tempHide.ids.length === 0 && tempHide.layers.length === 1 && tempHide.layers[0] === key;
              const name = layerLabel(t, layer.tableName);
                const isExpanded = expandedLayer === key;
                return (
                  <div key={key}>
                    <div className={cn('group flex items-center rounded-md pr-1 text-2xs text-muted-foreground transition-colors hover:bg-accent', isExpanded && 'bg-accent/50')}>
                      <button type="button" aria-expanded={isExpanded}
                        className={cn('flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 rounded-md border-none bg-transparent py-1 pl-2 text-left text-2xs text-inherit pointer-coarse:min-h-10', !isVisible && 'opacity-35')}
                        onClick={() => setExpandedLayer(isExpanded ? null : key)}
                      >
                        <svg
                          width="10" height="10" viewBox="0 0 10 10"
                          className={cn('shrink-0 transition-transform duration-150', isExpanded && 'rotate-90')}
                        >
                          <path d="M3 1.5 L7 5 L3 8.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
                        </svg>
                        <span className="w-4.5 shrink-0 text-center"><Icon name={layer.tableName} width={16} height={16} /></span>
                        <span className="min-w-0 flex-1 truncate">{name}</span>
                      </button>
                      {viewMode === '2d' && isVisible && (
                        <button type="button" aria-pressed={only} title={t(only ? 'tempHide.restore' : 'panel.onlyLayer')} aria-label={`${name}: ${t(only ? 'tempHide.restore' : 'panel.onlyLayer')}`} data-testid="layer-only"
                          className={cn('flex h-6 shrink-0 cursor-pointer items-center justify-center overflow-hidden rounded-md border-none bg-transparent p-0 hover:bg-foreground/10 hover:text-foreground pointer-coarse:size-9',
                            // Its room is the name's until it is wanted
                            only ? 'w-6 text-primary' : 'w-0 focus-visible:w-6 group-hover:w-6')}
                          onClick={() => { if (only) setTempHide(null); else applyTempHide('isolate', [], [key]); }}>
                          <Focus size={13} aria-hidden />
                        </button>
                      )}
                      <span className="min-w-6 px-1 text-right tabular-nums">{layer.csvRows.size}</span>
                      <button type="button" aria-pressed={isVisible} title={t(isVisible ? 'panel.hideLayer' : 'panel.showLayer')} aria-label={`${name}: ${t(isVisible ? 'panel.hideLayer' : 'panel.showLayer')}`} data-testid="layer-eye"
                        className={cn('flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-md border-none bg-transparent hover:bg-foreground/10 pointer-coarse:size-9', isVisible ? 'text-primary' : 'text-muted-foreground opacity-35 hover:opacity-100')}
                        onClick={() => dispatch({ type: 'TOGGLE_LAYER', key })}
                      >
                        <Icon name={isVisible ? 'eye-visible' : 'eye-hidden'} width={18} height={18} />
                      </button>
                    </div>
                    {isExpanded && (
                      <LayerElementList tableName={layer.tableName} csvRows={layer.csvRows} />
                    )}
                  </div>
                );
              })}
            </div>
        </ScrollArea>
      </div>

      <UnderlayPanel />

      {/* MEP Systems Legend + editor. Header "+" adds a new system; each row
          has hover-revealed edit / delete actions. */}
      {showMepSystemsPanel && (
        <div className="glass-panel flex min-h-[5rem] shrink max-h-[30%] flex-col rounded-2xl border border-[var(--panel-border)] shadow-[var(--shadow-panel)]">
          <div className="flex shrink-0 items-center justify-between px-4 pb-1 pt-2.5">
            <span className="whitespace-nowrap text-2xs font-semibold text-muted-foreground">
              {t('panel.mepSystems', 'MEP Systems')}
            </span>
            <div className="flex items-center gap-1">
              <span className="text-2xs text-muted-foreground tabular-nums">{mepSystems.length}</span>
              {!readonly && (
                <button
                  className="-my-1.5 flex h-7 cursor-pointer items-center justify-center rounded-md border-none bg-transparent px-1.5 text-2xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                  onClick={openPresets}
                  title={t('panel.mepSystem.presetsHint')}
                  data-testid="mep-system-presets-open"
                >
                  {t('panel.mepSystem.presets')}
                </button>
              )}
              {!readonly && (
                <button
                  className="-my-1.5 -mr-1.5 flex size-7 cursor-pointer items-center justify-center rounded-md border-none bg-transparent text-sm text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                  onClick={() => setMepSystemDialog({ open: true })}
                  title={t('panel.addMepSystem', 'Add system')}
                >
                  <Plus size={14} aria-hidden />
                </button>
              )}
            </div>
          </div>
          <ScrollArea className="min-h-0 flex-1 px-2 pb-2">
            {mepSystems.length === 0 ? (
              <div className="px-2 py-3 text-center text-2xs text-muted-foreground">
                {tt('panel.mepSystem.empty')}
                {!readonly && (
                  <button type="button" className="mt-1 block w-full cursor-pointer border-none bg-transparent p-0 text-2xs text-primary hover:underline"
                    onClick={openPresets}>{t('panel.mepSystem.addPresets')}</button>
                )}
              </div>
            ) : (
              <div className="flex flex-col gap-px">
                {mepSystems.map(sys => {
                  const color = resolveMepSystemColor(sys.system_type, sys.color);
                  const label = systemLabel(sys) || sys.id;
                  return (
                    <div
                      key={sys.id || `${sys.system_type}-${sys.name}`}
                      className="group flex items-center gap-2 rounded-md px-2 py-[3px] text-2xs text-muted-foreground hover:bg-accent"
                      title={sys.discipline ? `${label} · ${t(`mepDiscipline.${sys.discipline}`, sys.discipline)}` : label}
                    >
                      <span
                        className="size-3 shrink-0 rounded-sm border border-black/20"
                        style={{ backgroundColor: color }}
                      />
                      <button
                        type="button"
                        className="flex-1 truncate text-left bg-transparent border-none p-0 cursor-pointer text-inherit hover:text-foreground"
                        onClick={() => !readonly && setMepSystemDialog({ open: true, initial: sys })}
                        disabled={readonly}
                      >
                        {label}
                      </button>
                      <span className="shrink-0 text-2xs uppercase tracking-[0.05em] text-muted-foreground tabular-nums">
                        {sys.system_type}
                      </span>
                      {!readonly && (
                        <button
                          type="button"
                          className="shrink-0 opacity-0 group-hover:opacity-100 text-muted-foreground hover:text-destructive cursor-pointer bg-transparent border-none p-0 text-2xs leading-none"
                          onClick={(e) => { e.stopPropagation(); handleMepSystemDelete(sys.id); }}
                          title={t('panel.mepSystem.delete', 'Delete system')}
                        >
                          <X size={14} aria-hidden />
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </ScrollArea>
        </div>
      )}

      {activeDiscipline === 'mep' && <MepPanel />}

      <MepSystemDialog
        open={mepSystemDialog.open}
        initial={mepSystemDialog.initial}
        onClose={() => setMepSystemDialog({ open: false })}
        onConfirm={handleMepSystemSubmit}
        existing={mepSystems}
      />
      <MepSystemPresetsDialog
        open={presetCodes !== null}
        onClose={() => setPresetCodes(null)}
        existing={mepSystems}
        usedCodes={presetCodes ?? new Set()}
        onAdd={rows => saveMepSystems([...mepSystems, ...rows])}
      />

      {/* Add Level Dialog */}
      <AddLevelDialog
        open={showAddLevel}
        onClose={() => setShowAddLevel(false)}
        onConfirm={(typed, elevation) => {
          const name = typedLevelName(t, newLevel, typed);
          const { id, n } = freeLevelId(editorState);
          dispatch({
            type: 'ADD_LEVEL',
            level: { id, number: String(n), name, elevation },
          });
        }}
        defaultName={levelLabel(t, newLevel)}
        defaultElevation={levels.length > 0 ? Math.max(...levels.map(l => l.elevation)) + Number((3 * metre()).toFixed(3)) : 0}
      />

      {deleteTarget && (
        <ConfirmDialog
          title={t('dialog.deleteLevel')}
          message={deleteMessage(deleteTarget)}
          confirmLabel={t('panel.delete')}
          danger
          onConfirm={() => dispatch({ type: 'REMOVE_LEVEL', levelId: deleteTarget.id })}
          onClose={() => setDeleteTarget(null)}
        />
      )}

      {/* Context Menu */}
      {contextMenu && (
        <LevelContextMenu
          x={contextMenu.x}
          y={contextMenu.y}
          onRename={() => openDialog({ kind: 'editLevel', levelId: contextMenu.level.id })}
          onDuplicate={() => openDialog({ kind: 'duplicateLevel', levelId: contextMenu.level.id })}
          onCopyHere={selectedIds.size > 0 && contextMenu.level.id !== currentLevel
            ? () => copyToLevels(editorState, dispatch, [contextMenu.level.id])
            : undefined}
          onDelete={() => setDeleteTarget(contextMenu.level)}
          onClose={() => setContextMenu(null)}
        />
      )}
    </div>
  );
}

export default memo(LeftPanel);
