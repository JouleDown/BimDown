/**
 * MEP drawing HUD: while routing, shows the run height and the typed
 * segment length (type digits, Enter to place a segment of that length
 * towards the cursor, Backspace to edit, Esc to cancel); while placing a
 * terminal array, the spacing and the "with pipe" option.
 */
import { showNotice } from '../state/modifyUi.ts';
import { typesInto } from '../tools/typedInput.ts';
import { lengthLimitOf, typedUnit } from '../utils/lengthText.ts';
import { isTyping } from '../utils/typing.ts';
import { formatElevation, getProjectUnits, shownUnitLabel } from '../utils/units.ts';
import { LengthInput } from '../components/LengthInput.tsx';
import { useEffect, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { useTouchText } from '../hooks/useTouchText.ts';
import { useEditorDispatch, useEditorState } from '../state/EditorContext.tsx';
import { commitTyped, getRouteSnapshot, isRouteTool, isRouting, setTypedLength, subscribeRoute, ORTHO_KEY, SLOPE_KEY } from './routeTool.ts';
import { ARRAY_PIPE_KEY, SPACING_KEY, arrayLayout } from './arrayTool.ts';
import type { EditorAction, EditorState } from '../state/editorTypes.ts';

/** Between the two values of @3,2 and 5<45. */
const SEPARATORS = /[@,，<]/;
const refuse = (key: string) => showNotice('notice.typedKey', { key });

export default function MepOverlay() {
  const { t } = useTranslation();
  const tt = useTouchText();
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
      if (isTyping(e.target) || e.ctrlKey || e.metaKey || e.altKey) return;
      const typed = getRouteSnapshot().typed;
      if (typed ? typesInto(typed.split(/[@,，<]/).pop() ?? '', e.key) || SEPARATORS.test(e.key) : /^[0-9.@]$/.test(e.key)) {
        if (e.key === '@' && typed || e.key !== '@' && SEPARATORS.test(e.key) && SEPARATORS.test(typed.slice(1))) refuse(e.key);
        else setTypedLength(typed + e.key);
      } else if (e.key === 'Backspace' && typed) {
        setTypedLength(typed.slice(0, -1));
      } else if (e.key === 'Enter' && typed) {
        if (commitTyped({ dispatch: dispatch as (a: EditorAction) => void, getState: () => stateRef.current }, typed)) setTypedLength('');
        else showNotice('notice.typedUnread', { text: typed });
      } else if (e.key === 'Escape' && typed) {
        setTypedLength('');
      } else if (typed && e.key.length === 1 && e.key !== ' ' && e.key !== '?') {
        refuse(e.key);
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
  const isArray = target?.tableName === 'terminal' && target.variantId === 'array';
  if (!routing && !isArray && !armed) return null;

  if (isArray) {
    const da = state.drawingAttrs;
    const set = (k: string, v: string) => dispatch({ type: 'SET_DRAWING_ATTRS', attrs: { ...da, [k]: v } });
    const pts = state.drawingState?.points ?? [];
    const cur = state.drawingState?.cursor;
    const n = pts.length === 1 && cur ? arrayLayout(pts[0].x, pts[0].y, cur.x, cur.y, parseFloat(da[SPACING_KEY] || '3') || 3) : null;
    return (
      <div data-dock className="absolute bottom-[124px] left-1/2 z-30 flex -translate-x-1/2 items-center gap-2 glass-panel rounded-[10px] border border-border px-3 py-[5px] text-[11px] shadow-[var(--shadow-panel)]" data-testid="mep-array-hud">
        <span className="text-muted-foreground">{tt('mep.array.hint')}</span>
        <label className="flex items-center gap-1 text-[10px] text-muted-foreground">{t('mep.array.spacing')}
          <LengthInput unit={unit} className="h-6 w-14 rounded px-1 text-right text-[10px]" value={da[SPACING_KEY] ?? '3'} onCommit={v => set(SPACING_KEY, v)} step={0.1} min={0.1} limit={lengthLimitOf('terminal', 'spacing', unit)} />
          <span>{shownUnitLabel(unit)}</span>
        </label>
        <label className="flex cursor-pointer items-center gap-1 text-[10px] text-muted-foreground">
          <input type="checkbox" checked={da[ARRAY_PIPE_KEY] !== 'false'} onChange={e => set(ARRAY_PIPE_KEY, e.target.checked ? 'true' : 'false')} />
          {t('mep.array.pipe')}
        </label>
        {n && <span className="tabular-nums text-foreground">{n.xs.length} × {n.ys.length}</span>}
      </div>
    );
  }

  const wanted = parseFloat(state.drawingAttrs.start_z ?? '');
  const pending = Number.isFinite(route.z) && Number.isFinite(wanted) && Math.abs(wanted - route.z) > 1e-3;
  const slope = parseFloat(state.drawingAttrs[SLOPE_KEY] || '0') || 0;
  const ortho = state.drawingAttrs[ORTHO_KEY] !== 'false';
  const toggleOrtho = () => dispatch({ type: 'SET_DRAWING_ATTRS', attrs: { ...state.drawingAttrs, [ORTHO_KEY]: ortho ? 'false' : 'true' } });
  return (
    <div data-dock className="pointer-events-none absolute bottom-[124px] left-1/2 z-30 flex -translate-x-1/2 items-center gap-3 glass-panel rounded-[10px] border border-border px-3 py-[5px] text-[11px] shadow-[var(--shadow-panel)]" data-testid="mep-route-hud">
      <button type="button" data-testid="mep-ortho" aria-pressed={ortho} title={t('mep.route.orthoTip')} onClick={toggleOrtho}
        className={`pointer-events-auto cursor-pointer rounded border border-border px-1.5 py-[1px] text-[10px] font-semibold ${ortho ? 'bg-accent text-foreground' : 'bg-transparent text-muted-foreground'}`}>
        {ortho ? t('mep.route.ortho') : t('mep.route.free')}
      </button>
      <span className="tabular-nums text-muted-foreground">{t('mep.route.height', { z: Number.isFinite(route.z) && routing ? formatElevation(route.z, unit) : '—' })}</span>
      {pending && <span className="tabular-nums text-amber-600">{wanted > route.z ? t('mep.route.rise', { z: formatElevation(wanted, unit) }) : t('mep.route.drop', { z: formatElevation(wanted, unit) })}</span>}
      {target?.tableName === 'pipe' && slope !== 0 && <span className="tabular-nums text-muted-foreground">{t('mep.route.slope', { s: slope })}</span>}
      {routing
        ? <span className="tabular-nums text-foreground pointer-coarse:hidden">{route.typed ? t('mep.route.typed', { l: `${route.typed} ${typedUnit(route.typed, unit)}`.trim() }) : t('mep.route.typeHint')}</span>
        : <span className="text-muted-foreground pointer-coarse:hidden">{t('mep.route.startHint')}</span>}
    </div>
  );
}

const stateRef: { current: EditorState } = { current: null as unknown as EditorState };
