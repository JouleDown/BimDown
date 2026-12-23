/**
 * MEP drawing HUD: while routing, shows the run height and the typed
 * segment length (type digits, Enter to place a segment of that length
 * towards the cursor, Backspace to edit, Esc to cancel). Its settings, and those
 * of a terminal array, are in the settings bar.
 */
import { showNotice } from '../state/modifyUi.ts';
import { plainKey, strayKey } from '../tools/typedInput.ts';
import { lengthLimitOf, typedReading } from '../utils/lengthText.ts';
import { notForPlan } from '../utils/typing.ts';
import { formatElevation, getProjectUnits, shownUnitLabel } from '../utils/units.ts';
import { LengthInput } from '../components/LengthInput.tsx';
import { boxClass, switchItem, type BarItem } from '../components/OptionsBar.tsx';
import { useEffect, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { useEditorDispatch, useEditorState } from '../state/EditorContext.tsx';
import { commitTyped, getRouteSnapshot, isRouteTool, isRouting, sayNoSegment, segmentWith, setTypedLength, typedSegment, subscribeRoute, ORTHO_KEY, SLOPE_KEY } from './routeTool.ts';
import { ARRAY_PIPE_KEY, SPACING_KEY, arrayLayout } from './arrayTool.ts';
import type { EditorAction, EditorState } from '../state/editorTypes.ts';
import { metre } from '../annotation/geometry.ts';

export default function MepOverlay() {
  const { t } = useTranslation();
  const state = useEditorState();
  const dispatch = useEditorDispatch();
  const route = useSyncExternalStore(subscribeRoute, getRouteSnapshot, getRouteSnapshot);
  const routing = isRouting(state);
  const armed = isRouteTool(state) && !state.readonly;

  // F8 flips ortho (as in CAD) while the routing tool is armed.
  useEffect(() => {
    if (!armed) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'F8') return;
      const da = stateRef.current.drawingAttrs;
      dispatch({ type: 'SET_DRAWING_ATTRS', attrs: { ...da, [ORTHO_KEY]: da[ORTHO_KEY] === 'false' ? 'true' : 'false' } });
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [armed, dispatch]);

  // Capture digits before the canvas shortcuts see them.
  useEffect(() => {
    if (!routing) return;
    const onKey = (e: KeyboardEvent) => {
      if (notForPlan(e.target) || e.ctrlKey || e.metaKey || e.altKey) return;
      const typed = getRouteSnapshot().typed;
      const next = segmentWith(typed, plainKey(e.key));
      if (next !== null) {
        setTypedLength(next);
      } else if (e.key === 'Backspace' && typed) {
        setTypedLength(typed.slice(0, -1));
      } else if (e.key === 'Enter' && typed) {
        if (commitTyped({ dispatch: dispatch as (a: EditorAction) => void, getState: () => stateRef.current }, typed)) setTypedLength('');
        else sayNoSegment(typed, getProjectUnits(stateRef.current));
      } else if (e.key === 'Escape' && typed) {
        setTypedLength('');
      } else if (typed && strayKey(e.key, true)) {
        showNotice('notice.typedKey', { key: e.key });
      } else {
        return;
      }
      e.preventDefault();
      e.stopImmediatePropagation();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [routing, dispatch]);

  stateRef.current = state;
  const target = state.drawingTarget;
  const unit = getProjectUnits(state);
  if (!routing) return null;

  const wanted = parseFloat(state.drawingAttrs.start_z ?? '');
  const pending = Number.isFinite(route.z) && Number.isFinite(wanted) && Math.abs(wanted - route.z) > 1e-3 * metre();
  const slope = parseFloat(state.drawingAttrs[SLOPE_KEY] || '0') || 0;
  return (
    <div data-dock className="pointer-events-none absolute bottom-[124px] mid-free z-20 flex -translate-x-1/2 items-center gap-3 glass-panel rounded-xl border border-border px-3 py-[5px] text-2xs shadow-[var(--shadow-panel)]" data-testid="mep-route-hud">
      <span className="tabular-nums text-muted-foreground">{t('mep.route.height', { z: Number.isFinite(route.z) ? formatElevation(route.z, unit) : '—' })}</span>
      {pending && <span className="tabular-nums text-warning">{wanted > route.z ? t('mep.route.rise', { z: formatElevation(wanted, unit) }) : t('mep.route.drop', { z: formatElevation(wanted, unit) })}</span>}
      {target?.tableName === 'pipe' && slope !== 0 && <span className="tabular-nums text-muted-foreground">{t('mep.route.slope', { s: slope })}</span>}
      <span className="tabular-nums text-foreground pointer-coarse:hidden">{route.typed ? t('mep.route.typed', { l: typedSegment(route.typed).field === 'angle' || route.typed.startsWith('@') ? route.typed : `${route.typed}${typedReading(route.typed, unit, true)}` }) : t('mep.route.typeHint')}</span>
    </div>
  );
}

/** What pipes, ducts and terminal arrays add to the drawing settings. */
export function useMepItems(): BarItem[] {
  const { t } = useTranslation();
  const state = useEditorState();
  const dispatch = useEditorDispatch();
  const da = state.drawingAttrs, unit = getProjectUnits(state);
  const set = (k: string, v: string) => dispatch({ type: 'SET_DRAWING_ATTRS', attrs: { ...da, [k]: v } });
  if (isRouteTool(state)) {
    const ortho = da[ORTHO_KEY] !== 'false';
    return [switchItem('ortho', t('mep.route.ortho'), ortho, on => set(ORTHO_KEY, String(on)), { changed: !ortho, title: t('mep.route.orthoTip') })];
  }
  if (state.drawingTarget?.tableName !== 'terminal' || state.drawingTarget.variantId !== 'array') return [];
  const spacing = da[SPACING_KEY] ?? String(3 * metre()), piped = da[ARRAY_PIPE_KEY] !== 'false';
  const [from] = state.drawingState?.points ?? [], to = state.drawingState?.cursor;
  const n = from && to ? arrayLayout(from.x, from.y, to.x, to.y, parseFloat(spacing) || 3) : null;
  return [
    { id: 'array_spacing', label: t('mep.array.spacing'), short: t('mep.array.spacing'), unit: shownUnitLabel(unit), changed: Number(spacing) !== 3 * metre(), control: place => (
      <LengthInput unit={unit} className={boxClass(place)} value={spacing} onCommit={v => set(SPACING_KEY, v)} step={0.1} min={0.1 * metre()} limit={lengthLimitOf('terminal', 'spacing', unit)} testId="array-spacing-box" />
    ) },
    switchItem('array_pipe', t('mep.array.pipe'), piped, on => set(ARRAY_PIPE_KEY, String(on)), { changed: !piped }),
    // As wide with and without a number, so that the bar holds still
    { id: 'array_count', label: t('modify.count'), control: () => <span className="inline-block w-14 text-center text-xs tabular-nums text-foreground" data-testid="mep-array-count">{n ? `${n.xs.length} × ${n.ys.length}` : '—'}</span> },
  ];
}

const stateRef: { current: EditorState } = { current: null as unknown as EditorState };
