import { takenIds } from '../model/takenIds.ts';
import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import FoundationLayoutDialog, { type FoundationLayoutMode } from './FoundationLayoutDialog.tsx';
import { useEditorDispatch, useCoreEditorState } from '../state/EditorContext.tsx';
import { Move, Copy, Trash2, FlipHorizontal, FlipVertical, RotateCw, ArrowLeftRight, FlipHorizontal2, Grid3x3, Layers, Pin, PinOff, Group, Ungroup, PencilRuler, Filter, MoreHorizontal } from 'lucide-react';
import { enterModifyToolFor } from '../tools/modifyTools.ts';
import { startRelocate } from '../tools/relocateHostedTool.ts';
import { allPinned, createGroup, flipSelectedWalls, requestDelete, selectedGroup, setPinned, ungroup } from '../state/selectionOps.ts';
import { openDialog } from '../state/modifyUi.ts';
import type { EditorState } from '../state/editorTypes.ts';
import { idOnLevel } from '../model/ids.ts';
import type { Point } from '../model/elements.ts';
import { canFlipWalls } from '../state/typeEdits.ts';
import { cn } from '../lib/utils';
import { Icon } from './Icons.tsx';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuShortcut, DropdownMenuTrigger } from './ui/dropdown-menu';
import { beamsBetweenColumns, gridDirections, type Segment } from '../model/structuralLayout.ts';
import { beamElements } from '../tools/drawRegionTool.ts';
import { getDefaultDrawingAttrs } from '../model/drawingSchema.ts';
import { defaultAttrs } from '../model/defaults.ts';

const btnClass = 'flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground hover:text-foreground hover:bg-[var(--bg-hover)] transition-colors';

/** What can be done with the selection; `keys` its two letters. */
interface Action { label: string; keys?: string; icon: ReactNode; run: () => void; testId?: string }

export default function SelectionActions() {
  const { t } = useTranslation();
  const state = useCoreEditorState();
  const dispatch = useEditorDispatch();
  const { selectedIds, document: doc } = state;
  const [fdnDialog, setFdnDialog] = useState<FoundationLayoutMode | null>(null);

  if (selectedIds.size === 0 && !fdnDialog) return null;

  // Inspect single-selected element for type-specific actions
  const singleId = selectedIds.size === 1 ? [...selectedIds][0] : null;
  const el = singleId && doc ? doc.elements.get(idOnLevel(singleId, doc.levelId)) : null;
  const isDoor = el?.tableName === 'door';
  const full = state as EditorState;
  const pinned = allPinned(full);
  const group = selectedGroup(full);
  const levelsCount = state.project?.levels.length ?? 0;
  const selectedEls = doc ? [...selectedIds].map(id => doc.elements.get(idOnLevel(id, doc.levelId))) : [];
  const flippable = canFlipWalls(selectedEls);

  // Two or more columns selected → "beams between them" (along the grid).
  const selectedColumns: Point[] = [];
  if (doc && selectedIds.size >= 2) {
    for (const sid of selectedIds) {
      const c = doc.elements.get(idOnLevel(sid, doc.levelId));
      if (c && c.geometry === 'point' && (c.tableName === 'structure_column' || c.tableName === 'column')) selectedColumns.push(c.position);
    }
  }
  // Columns selected → pads under them; one pile cap → piles in it.
  const anyColumn = !!doc && [...selectedIds].some(sid => {
    const c = doc.elements.get(idOnLevel(sid, doc.levelId));
    return c?.geometry === 'point' && (c.tableName === 'structure_column' || c.tableName === 'column');
  });
  const pileCap = el?.tableName === 'foundation' && el.attrs.kind === 'pile_cap' && el.geometry === 'polygon';

  const placeBeamsBetween = () => {
    if (!doc) return;
    const existing: Segment[] = [];
    for (const b of doc.elements.values()) {
      if (b.tableName === 'beam' && (b.geometry === 'line' || b.geometry === 'spatial_line')) existing.push([b.start, b.end]);
    }
    const segs = beamsBetweenColumns(selectedColumns, gridDirections(state.grids), existing);
    if (segs.length === 0) return;
    const attrs = {
      ...defaultAttrs('beam', state.currentLevel),
      ...getDefaultDrawingAttrs('beam', state.currentLevel, state.project?.levels, 'between_columns'),
    };
    dispatch({
      type: 'CREATE_ELEMENTS',
      elements: beamElements(segs, attrs, takenIds(state)),
      description: `Place ${segs.length} beams`,
      selectPrimary: false,
    });
  };

  const enterRelocate = (mode: 'move' | 'copy') => startRelocate(state, dispatch, mode, true);

  const in2d = !state.readonly && state.viewMode === '2d';
  const flip = (key: string, one: string, other: string) => () =>
    dispatch({ type: 'UPDATE_ATTRS', id: singleId!, attrs: { [key]: (el!.attrs[key] || one) === other ? one : other } });

  // By icon: what every selection has, and turning a door or a wall round
  const row: (Action | false)[] = [
    { label: t('ctx.move'), keys: 'MV', icon: <Move size={14} />, run: () => enterRelocate('move'), testId: 'sel-move' },
    { label: t('ctx.copy'), keys: 'CO', icon: <Copy size={14} />, run: () => enterRelocate('copy'), testId: 'sel-copy' },
    in2d && { label: t('modify.rotate'), keys: 'RO', icon: <RotateCw size={14} />, run: () => enterModifyToolFor(dispatch, state, 'rotate'), testId: 'sel-rotate' },
    in2d && { label: t('modify.mirror'), keys: 'MM', icon: <FlipHorizontal2 size={14} />, run: () => enterModifyToolFor(dispatch, state, 'mirror'), testId: 'sel-mirror' },
    isDoor && { label: t('ctx.flipHinge'), icon: <FlipHorizontal size={14} />, run: flip('hinge_position', 'start', 'end') },
    isDoor && { label: t('ctx.flipSwing'), icon: <FlipVertical size={14} />, run: flip('swing_side', 'left', 'right') },
    flippable && { label: t('ctx.flipWall'), icon: <ArrowLeftRight size={14} />, run: () => flipSelectedWalls(full, dispatch), testId: 'flip-wall' },
    { label: t('ctx.delete'), icon: <Trash2 size={14} />, run: () => requestDelete(full, dispatch), testId: 'sel-delete' },
  ];
  // The rest by name, in the list
  const more: (Action | false | null)[] = [
    !state.readonly && selectedColumns.length >= 2 && { label: t('ctx.beamsBetween'), icon: <Icon name="beams_between" width={16} height={16} />, run: placeBeamsBetween, testId: 'sel-beams-between' },
    !state.readonly && anyColumn && { label: t('fdn.padsTitle'), icon: <Icon name="isolated_foundation" width={16} height={16} />, run: () => setFdnDialog('pads'), testId: 'sel-pads-under' },
    !state.readonly && anyColumn && { label: t('fdn.capsTitle'), icon: <Icon name="pile_foundation" width={16} height={16} />, run: () => setFdnDialog('caps'), testId: 'sel-caps-under' },
    !state.readonly && pileCap && { label: t('fdn.pilesTitle'), icon: <Icon name="pile_foundation" width={16} height={16} />, run: () => setFdnDialog('piles'), testId: 'sel-piles-in-cap' },
    in2d && { label: t('modify.array'), keys: 'AR', icon: <Grid3x3 size={14} />, run: () => enterModifyToolFor(dispatch, state, 'array'), testId: 'sel-array' },
    in2d && levelsCount > 1 && { label: t('levels.copyTo'), icon: <Layers size={14} />, run: () => openDialog({ kind: 'levels', mode: 'copy' }), testId: 'sel-copy-levels' },
    in2d && { label: t(pinned ? 'ctx.unpin' : 'ctx.pin'), keys: pinned ? 'UP' : 'PN', icon: pinned ? <PinOff size={14} /> : <Pin size={14} />, run: () => setPinned(full, dispatch, !pinned), testId: 'sel-pin' },
    in2d && !!group && { label: t('ctx.editGroup'), keys: 'EG', icon: <PencilRuler size={14} />, run: () => dispatch({ type: 'START_GROUP_EDIT', groupId: group.id }), testId: 'sel-edit-group' },
    in2d && !!group && { label: t('ctx.ungroup'), keys: 'UG', icon: <Ungroup size={14} />, run: () => ungroup(full, dispatch), testId: 'sel-ungroup' },
    in2d && !group && !state.groupEdit && { label: t('ctx.createGroup'), keys: 'GP', icon: <Group size={14} />, run: () => createGroup(full, dispatch), testId: 'sel-group' },
    in2d && selectedIds.size > 1 && { label: t('ctx.selectionFilter'), keys: 'SF', icon: <Filter size={14} />, run: () => openDialog({ kind: 'filter' }), testId: 'sel-filter' },
  ];
  const listed = more.filter(a => !!a);

  return (
    <div
      className="flex items-center gap-0.5 phone:gap-0 phone:px-0 glass-panel rounded-xl border border-[var(--panel-border)] px-1 py-0.5 shadow-[var(--shadow-panel)]"
      onWheel={(e) => e.stopPropagation()} onPointerDown={(e) => e.stopPropagation()}
    >
      {row.filter(a => !!a).map(a => (
        <button key={a.label} className={cn(btnClass, a.testId === 'sel-delete' && 'hover:!text-destructive')} data-testid={a.testId}
          title={a.keys ? `${a.label} (${a.keys})` : a.label} aria-label={a.label}
          onClick={(e) => { e.stopPropagation(); a.run(); }}>
          {a.icon}
        </button>
      ))}
      {listed.length > 0 && (
        <DropdownMenu>
          <DropdownMenuTrigger className={cn(btnClass, 'data-popup-open:bg-accent data-popup-open:text-foreground')} title={t('sel.more')} aria-label={t('sel.more')} data-testid="sel-more">
            <MoreHorizontal size={14} />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-max">
            {listed.map(a => (
              <DropdownMenuItem key={a.label} className="gap-2" onClick={a.run} data-testid={a.testId}>
                <span className="flex size-4 shrink-0 items-center justify-center text-muted-foreground">{a.icon}</span>
                {a.label}
                {a.keys && <DropdownMenuShortcut className="pl-4">{a.keys}</DropdownMenuShortcut>}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
      <FoundationLayoutDialog mode={fdnDialog ?? 'pads'} open={!!fdnDialog} onClose={() => setFdnDialog(null)} />
    </div>
  );
}
