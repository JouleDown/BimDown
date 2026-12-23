/**
 * The elements of one layer: mark, type or size, and where each stands. Hover
 * outlines it in the plan, a click selects it (and brings it into view when it
 * is out of it), a double click zooms to it.
 */
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { useEditorDispatch, useEditorState } from '../state/EditorContext.tsx';
import type { CsvRow } from '../types.ts';
import { snapElements } from '../model/globalHosts.ts';
import { idOnLevel } from '../model/ids.ts';
import { gridPlace, placeReader } from '../annotation/elementPlace.ts';
import { findType } from '../model/types/catalog.ts';
import { groupLabel, placeName, typeLabel } from '../model/displayNames.ts';
import { elementBounds, lineLength } from '../schedule/quantities.ts';
import { materialLabel, sizeLabel } from '../schedule/schedules.ts';
import { formatLength, getProjectUnits } from '../utils/units.ts';
import { REVEAL_EVENT } from '../utils/fitView.ts';
import { cn } from '../lib/utils';
import { ZOOM_TO_EVENT } from './SchedulePanel.tsx';

export default function LayerElementList({ tableName, csvRows }: { tableName: string; csvRows: Map<string, CsvRow> }) {
  const { t, i18n } = useTranslation();
  const dispatch = useEditorDispatch();
  const state = useEditorState();
  const unit = getProjectUnits(state);
  const { document: doc, project, selectedIds, viewMode, grids } = state;
  const elements = useMemo(() => snapElements({ project, currentLevel: state.currentLevel, document: doc }), [project, state.currentLevel, doc]);
  const elementOf = (id: string) => elements?.get(id) ?? doc?.elements.get(idOnLevel(id, doc.levelId));
  // Where each one stands, in the UI language
  const places = useMemo(() => {
    const read = elements && placeReader(elements, grids);
    return new Map([...csvRows.keys()].map(id => {
      const el = elements?.get(id) ?? doc?.elements.get(idOnLevel(id, doc.levelId));
      return [id, read && el ? read(el) : ''] as const;
    }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [elements, grids, csvRows, i18n.language]);

  /** What it is: its type, else its name, material or size. Empty values are left out. */
  const what = (id: string, row: CsvRow): string => {
    if (row.name) return tableName === 'model_group' ? groupLabel(t, row.name) : placeName(row.name);
    const type = findType(project?.types, row.type_id);
    if (type) return typeLabel(t, type);
    const el = elementOf(id);
    return (el && sizeLabel(el, unit)) || materialLabel(row.material);
  };
  const show = (id: string, event: string) => {
    const el = elementOf(id);
    if (el) requestAnimationFrame(() => window.dispatchEvent(new CustomEvent(event, { detail: elementBounds(el) })));
  };

  const rows = [...csvRows].map(([id, row]) => ({ id, row, text: [what(id, row), places.get(id)].filter(Boolean).join(' · ') }));
  const times = new Map<string, number>();
  for (const r of rows) times.set(r.text, (times.get(r.text) ?? 0) + 1);
  /** Where the rest is the same as another's (walls of one type along one corridor): its grid lines, or its length, first. */
  const textOf = ({ id, text }: typeof rows[number]): string => {
    const el = times.get(text)! > 1 ? elementOf(id) : undefined;
    if (!el || (el.geometry !== 'line' && el.geometry !== 'spatial_line')) return text;
    const at = gridPlace([el.start, el.end].sort((a, b) => a.x - b.x || a.y - b.y), grids);
    return [at && !text.includes(at) ? at : formatLength(lineLength(el), unit), text].filter(Boolean).join(' · ');
  };

  return (
    <div className="mb-0.5 py-0.5 pl-7" data-testid="layer-elements" onPointerLeave={() => dispatch({ type: 'SET_HOVER', id: null })}>
      {rows.map(r => {
        const { id, row } = r;
        const colon = id.indexOf(':');
        const mark = row.number || (colon >= 0 ? id.slice(colon + 1) : id);
        const text = textOf(r);
        return (
          <button
            key={id}
            title={text ? `${mark} · ${text}` : mark}
            className={cn(
              'flex min-h-7 w-full cursor-pointer items-center gap-1.5 rounded-md border-none px-2 text-left text-2xs transition-colors pointer-coarse:min-h-10',
              selectedIds.has(id) ? 'bg-[var(--accent-dim)] text-primary' : 'text-muted-foreground hover:bg-accent hover:text-foreground',
            )}
            onPointerEnter={e => { if (e.pointerType === 'mouse') dispatch({ type: 'SET_HOVER', id }); }}
            onClick={() => { dispatch({ type: 'SELECT', ids: [id] }); if (viewMode === '2d') show(id, REVEAL_EVENT); }}
            onDoubleClick={() => { if (viewMode === '3d') window.dispatchEvent(new Event('zoom-to-selection-3d')); else show(id, ZOOM_TO_EVENT); }}
          >
            <span className="shrink-0 font-medium tabular-nums">{mark}</span>
            <span className="min-w-0 flex-1 truncate">{text}</span>
          </button>
        );
      })}
    </div>
  );
}
