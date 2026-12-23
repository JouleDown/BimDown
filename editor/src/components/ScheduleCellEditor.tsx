import { useEffect, useRef, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { useEditorDispatch, useEditorState } from '../state/EditorContext.tsx';
import type { CanonicalElement } from '../model/elements.ts';
import type { EditorAction } from '../state/editorTypes.ts';
import type { CsvRow } from '../types.ts';
import { placeName, typedText } from '../model/displayNames.ts';
import { typeParamState } from '../model/types/catalog.ts';
import { rememberDrawingType } from '../model/types/drawingType.ts';
import { spanHeight, VERTICAL } from '../schedule/quantities.ts';
import { fieldOfColumn, TYPE_COLUMN, type CellTarget } from '../schedule/editCells.ts';
import { levelElements } from '../state/levelEdits.ts';
import { getProjectUnits } from '../utils/units.ts';
import { cn } from '../lib/utils';
import { FieldControl, limitOfField, withOptions } from './FieldControl.tsx';
import { TypeSelect } from './TypeSelect.tsx';

// As high as a row, no wider than its column: the table must not jump
const BOX = 'h-[22px] data-[size=default]:h-[22px] pointer-coarse:h-9 pointer-coarse:data-[size=default]:h-9 w-0 min-w-16 flex-1 rounded-sm border border-primary bg-card px-[7px] text-2xs md:text-2xs text-foreground focus-visible:ring-0';

/**
 * A schedule cell being edited: the field of the properties panel, for every
 * element in `targets` at once (one undo step). Enter saves and goes on to the
 * next row, Tab to the next cell, Esc takes the text back.
 */
export default function ScheduleCellEditor({ column, label, right, targets, onMove, onClose }: {
  column: string;
  label: string;
  /** A column of numbers. */
  right?: boolean;
  targets: CellTarget[];
  /** 'down': the next row; 'next' / 'back': the cell beside it. */
  onMove: (to: 'down' | 'next' | 'back') => void;
  onClose: () => void;
}) {
  const { t, i18n } = useTranslation();
  const state = useEditorState();
  const dispatch = useEditorDispatch();
  const ref = useRef<HTMLDivElement>(null);
  const levels = state.project?.levels ?? [], unit = getProjectUnits(state);

  // Straight into the text, all of it selected
  useEffect(() => {
    const box = ref.current?.querySelector('input');
    box?.focus({ preventScroll: true });
    box?.select();
    ref.current?.scrollIntoView?.({ block: 'nearest' });
  }, []);

  const found = targets.flatMap(r => {
    const el = levelElements(state, r.levelId).get(r.id);
    return el ? [{ r, el }] : [];
  });
  const table = targets[0].table, tables = [...new Set(targets.map(r => r.table))];
  const attrsOf = ({ r, el }: { r: CellTarget; el: CanonicalElement }): CsvRow => {
    const level = VERTICAL.has(el.tableName) ? levels.find(l => l.id === r.levelId) : undefined;
    const h = level && spanHeight(el, level, levels);
    return h ? { ...el.attrs, height: String(Number(h.toFixed(6))) } : el.attrs;
  };
  const all = found.map(attrsOf), first = all[0] ?? {};
  const ids = targets.map(r => r.sid);
  const field = column === TYPE_COLUMN ? null : fieldOfColumn(column, table);
  const same = (key: string) => all.every(a => (a[key] ?? '') === (first[key] ?? ''));

  /** These elements and no others: a selection over several levels would add what the list does not show. */
  const change = (action: EditorAction) => {
    const kept = state.projectSelection;
    if (kept) dispatch({ type: 'SET_PROJECT_SELECTION', levels: null });
    dispatch(action);
    if (kept) dispatch({ type: 'SET_PROJECT_SELECTION', levels: kept });
  };
  const save = (value: string) => {
    if (!field) return;
    const stored = field.key === 'name' && first.name && same('name') ? typedText(value, placeName(first.name), first.name) : value;
    change({ type: 'UPDATE_ATTRS_MANY', ids, attrs: { [field.key]: stored } });
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.nativeEvent.isComposing || !(e.target instanceof HTMLInputElement)) return;
    if (e.key === 'Tab') {
      e.preventDefault(); e.stopPropagation();
      e.target.blur(); // hands the text over
      onMove(e.shiftKey ? 'back' : 'next');
    } else if (e.key === 'Enter') {
      // The box takes the key first; one that refuses the text keeps the focus
      const box = e.target;
      setTimeout(() => { if (document.activeElement !== box) onMove('down'); });
    }
  };

  const shown = field?.key === 'name' ? placeName(first.name ?? '') : first[field?.key ?? ''] ?? '';
  const fromType = field && targets.length === 1 && typeParamState(table, first, field.key, state.project?.types) === 'type';
  return (
    <div ref={ref} className="relative flex scroll-my-8 items-center" data-testid="schedule-edit" onKeyDownCapture={onKeyDown}
      onClick={e => e.stopPropagation()} onDoubleClick={e => e.stopPropagation()}
      onBlur={e => { if (e.target instanceof HTMLInputElement) onClose(); }}>
      {field ? (
        <FieldControl field={withOptions(field, { levels, mepSystems: state.project?.mepSystems, tables, csv: first, language: i18n.language, t })} label={label}
          value={same(field.key) ? shown : ''} mixed={!same(field.key)} onChange={save} projectUnit={unit} table={table} rowAttrs={first}
          limit={limitOfField(field, tables, found.map(f => f.el), state, unit)} clearable={all.every(a => typeParamState(table, a, field.key, state.project?.types) !== null)} inputClass={cn(BOX, right && 'text-right')} selectClass={BOX} bare defaultOpen onOpenChange={open => { if (!open) onClose(); }} />
      ) : (
        <TypeSelect instanceTable={table} value={same('type_id') ? first.type_id ?? '' : ''} mixed={!same('type_id')} triggerClassName={BOX}
          onChange={id => { change({ type: 'SET_ELEMENT_TYPE', ids, typeId: id }); rememberDrawingType(table, id); }}
          defaultOpen onOpenChange={open => { if (!open) onClose(); }} />
      )}
      {/* Beside the box, over the next cells: the columns keep their widths */}
      {(targets.length > 1 || fromType) && (
        <span className={cn('pointer-events-none absolute top-1/2 z-10 -translate-y-1/2 rounded-sm px-1.5 py-0.5 text-2xs shadow-sm', right ? 'right-full mr-1' : 'left-full ml-1',
          targets.length > 1 ? 'bg-primary font-medium text-primary-foreground' : 'border border-border bg-card text-muted-foreground')} data-testid="schedule-edit-note">
          {targets.length > 1 ? t('schedule.changes', { count: targets.length }) : t('schedule.onlyThis')}
        </span>
      )}
    </div>
  );
}
