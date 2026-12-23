import { useRef, useSyncExternalStore, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, Magnet, RotateCw, SlidersHorizontal, Undo2, X } from 'lucide-react';
import { useEditorState, useEditorDispatch } from '../state/EditorContext.tsx';
import type { EditorState } from '../state/editorTypes.ts';
import type { ProjectUnit } from '../types.ts';
import { getProjectUnits } from '../utils/units.ts';
import { typedUnit } from '../utils/lengthText.ts';
import { readsAsBuilt } from '../tools/typedInput.ts';
import { cn } from '../lib/utils';
import { getRouteSnapshot, subscribeRoute, typedSegment } from '../mep/routeTool.ts';
import { useUnderlaySnapshot } from '../underlay/UnderlayContext.tsx';
import { rotatePlacement } from '../tools/placementRotate.ts';
import { getElementModule } from '../elements/registry.ts';
import {
  canFinish, cancelDrawing, finishDrawing, hasStarted, leaveTool, pressKey, stepBack, typedEntry, typeText, type TypedEntry,
} from '../tools/drawingControl.ts';

/** Tools that place or pick something by point (the rest only look and select). */
export const isPlacingTool = (tool: EditorState['activeTool']) => tool !== 'select' && tool !== 'pan' && tool !== 'orbit' && tool !== 'zoom';

const canTurn = ({ activeTool, drawingTarget }: EditorState) =>
  (activeTool === 'draw_point' && !!drawingTarget && !!getElementModule(drawingTarget.tableName)?.csvHeaders.includes('rotation'))
  || (activeTool === 'draw_hosted' && drawingTarget?.tableName === 'door');

/** Where the keyboard would be used while drawing: type a length, step back, finish, cancel. */
export default function TouchDrawBar({ snapOpen, onToggleSnap, optionsOpen = false, onToggleOptions }: {
  snapOpen: boolean;
  onToggleSnap: () => void;
  /** Given where the tool's options have no room of their own. */
  optionsOpen?: boolean;
  onToggleOptions?: () => void;
}) {
  const { t } = useTranslation();
  const state = useEditorState();
  const dispatch = useEditorDispatch();
  // Pipe runs and underlay moves keep their typed length outside the editor state
  useSyncExternalStore(subscribeRoute, getRouteSnapshot, getRouteSnapshot);
  useUnderlaySnapshot();

  const started = hasStarted(state);
  // The 3D view takes no typed values
  const entry = state.viewMode === '2d' ? typedEntry(state) : null;
  const finish = canFinish(state);
  // One button for what comes next, always there: set a typed length, finish the shape, end the tool
  const next = entry && typedComplete(entry) ? { id: 'apply', on: true, run: () => { pressKey('Enter'); } }
    : started ? { id: 'finish', on: finish, run: () => finishDrawing(state) }
    : { id: 'done', on: true, run: () => leaveTool(dispatch) };

  return (
    <div data-testid="touch-draw-bar" data-bar data-dock
      className="glass-panel flex w-[min(100%,26rem)] items-center gap-1 phone:gap-0.5 short:w-auto rounded-xl border border-border px-1.5 phone:px-1 py-1 shadow-[var(--shadow-panel)] select-none">
      {/* The buttons keep their places at the right, whatever the step */}
      {!entry && <span className="flex-1 short:hidden" />}
      {entry && <TypedFields entry={entry} unit={getProjectUnits(state)} />}
      {canTurn(state) && (
        <BarButton label={t(state.activeTool === 'draw_hosted' ? 'touch.hinge' : 'touch.rotate')} testId="touch-rotate" onClick={() => rotatePlacement(state, dispatch)}><RotateCw size={18} /></BarButton>
      )}
      <BarButton label={t('touch.back')} testId="touch-back" disabled={!started} onClick={() => { if (!stepBack(state, dispatch)) cancelDrawing(state); }}><Undo2 size={18} /></BarButton>
      <BarButton label={t('touch.cancel')} testId="touch-cancel" disabled={!started} onClick={() => cancelDrawing(state)}><X size={18} /></BarButton>
      <BarButton label={t(`touch.${next.id}`)} testId={`touch-${next.id}`} primary disabled={!next.on} onClick={next.run}><Check size={18} /></BarButton>
      {onToggleOptions && (
        <BarButton label={t('touch.options')} testId="touch-options" on={optionsOpen} onClick={onToggleOptions}><SlidersHorizontal size={18} /></BarButton>
      )}
      <BarButton label={t('snap.title')} testId="touch-snap" on={snapOpen} onClick={onToggleSnap}><Magnet size={18} /></BarButton>
    </div>
  );
}

/** A length alone gets its direction from a tap; with the second value nothing is missing. */
const typedComplete = (entry: TypedEntry) => !!entry.length && (entry.kind === 'angle' || !!entry.angle || entry.kind === 'segment' && !!typedSegment(entry.length).angle);

function TypedFields({ entry, unit }: { entry: TypedEntry; unit: ProjectUnit }) {
  const { t } = useTranslation();
  const [first, second] = entry.kind === 'rect' ? ['touch.width', 'touch.height'] : entry.kind === 'angle' ? ['touch.angle', ''] : entry.kind === 'offset' ? ['ΔX', 'ΔY'] : ['touch.length', 'touch.angle'];
  const complete = typedComplete(entry);
  const asBuilt = readsAsBuilt({ length: entry.length, angle: entry.angle ?? '', relative: entry.kind === 'offset' }, unit, entry.built);
  // The unit sits inside the box: the bar has no room to spare on a phone
  const unitOf = (name: TypedEntry['field'], value: string) => (name === 'length' ? entry.kind !== 'angle' : entry.kind !== 'length')
    ? (/[@<]/.test(value) ? '' : typedUnit(value, unit, asBuilt)) : '°';
  const secondBox = useRef<HTMLInputElement>(null);
  const field = (name: TypedEntry['field'], label: string, value: string) => (
    <span className="relative flex min-w-0 flex-1">
    <input
      className="w-full rounded-md border border-input bg-[var(--bg-input)] pl-1 pr-5 text-center tabular-nums text-foreground outline-none placeholder:text-sm focus:border-primary"
      inputMode="decimal" autoComplete="off" enterKeyHint="done" value={value} data-testid={`touch-${name}`}
      placeholder={label} aria-label={label}
      ref={name === 'angle' ? secondBox : undefined}
      onChange={e => { if (typeText(entry, name, e.target.value)) secondBox.current?.focus(); }}
      onKeyDown={e => {
        if (e.key !== 'Enter') return;
        e.preventDefault();
        e.stopPropagation();
        e.currentTarget.blur();
        if (complete) pressKey('Enter');
      }}
    />
    <span className="pointer-events-none absolute inset-y-0 right-1 flex items-center text-2xs text-muted-foreground">{unitOf(name, value)}</span>
    </span>
  );
  return (
    <div className="flex min-w-[132px] flex-1 gap-1 short:order-last">
      {field('length', t(first, first), entry.length)}
      {entry.angle !== undefined && field('angle', t(second, second), entry.angle)}
    </div>
  );
}

function BarButton({ label, testId, primary, on, disabled, onClick, children }: {
  label: string; testId: string; primary?: boolean; on?: boolean; disabled?: boolean; onClick: () => void; children: ReactNode;
}) {
  return (
    <button type="button" data-testid={testId} aria-pressed={on} disabled={disabled} onClick={onClick}
      className={cn('flex cursor-pointer flex-col items-center justify-center gap-0.5 rounded-md border-none px-1.5 text-2xs leading-none whitespace-nowrap disabled:opacity-40',
        primary && 'min-w-12',
        primary ? 'bg-primary text-primary-foreground' : on ? 'bg-[var(--accent-dim)] text-primary' : 'bg-transparent text-foreground')}>
      {children}
      {label}
    </button>
  );
}
