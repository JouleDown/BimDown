/**
 * Editor-wide pieces of the modify workflow: clipboard events (Ctrl+C / X /
 * V), the two-letter shortcuts and "?" cheat sheet, the group-edit bar, the
 * modify options bar, dialogs, the large / hidden delete confirmation and
 * the notice line.
 */
import { useEffect, useLayoutEffect, useRef, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { Check, X } from 'lucide-react';
import { useCoreEditorState, useEditorDispatch, useEditorState } from '../state/EditorContext.tsx';
import type { EditorState } from '../state/editorTypes.ts';
import { clearNotice, currentNotice, noticedSince, setLetter, showNotice, toggleShortcuts, useModifyUi } from '../state/modifyUi.ts';
import { clipboardFromSelection, copySelection, pasteAtCursor } from '../state/clipboardCommands.ts';
import { parseClipboard, rememberClipboard, rememberedClipboard, serializeClipboard } from '../model/clipboard.ts';
import { createSequence, DRAW_TOOL_SHORTCUTS, firstLetterWait, PLAN_ONLY, pressedAt, WINDOW_MS } from '../tools/shortcuts.ts';
import { stepNotice } from '../state/stepNotice.ts';
import { addToEditedGroup, pendingDeleteStore, removeFromEditedGroup, selectedElements } from '../state/selectionOps.ts';
import type { Level } from '../types.ts';
import { levelLabel, groupLabel, typeLabel } from '../model/displayNames.ts';
import type { ElementType } from '../model/types/catalog.ts';
import { notForPlan, topLayer } from '../utils/typing.ts';
import { leaveTool } from '../tools/drawingControl.ts';
import ConfirmDialog from './ConfirmDialog.tsx';
import ModifyOptionsBar from './ModifyOptionsBar.tsx';
import ModifyDialogs from './ModifyDialogs.tsx';

/** Text the user selected on the page (then Ctrl+C copies that, not elements). */
function pageTextSelected(): boolean {
  const s = window.getSelection?.();
  return !!s && !s.isCollapsed && s.toString().trim() !== '';
}

function useClipboard(stateRef: React.MutableRefObject<EditorState>, dispatch: ReturnType<typeof useEditorDispatch>) {
  const pasteHandled = useRef(0);
  useEffect(() => {
    const usable = (e: Event) => {
      return !notForPlan(e.target) && !pageTextSelected();
    };
    const active = (e: Event) => usable(e) && !stateRef.current.readonly;
    const onCopy = (e: ClipboardEvent) => {
      if (!usable(e) || (e.type === 'cut' && stateRef.current.readonly)) return;
      const p = clipboardFromSelection(stateRef.current);
      if (!p) return;
      rememberClipboard(p);
      e.clipboardData?.setData('text/plain', serializeClipboard(p));
      e.preventDefault();
      if (e.type === 'cut') dispatch({ type: 'DELETE_ELEMENTS', ids: [...stateRef.current.selectedIds], cut: true });
      showNotice(e.type === 'cut' ? 'notice.cut' : 'notice.copied', { count: p.selected.length });
    };
    const onPaste = (e: ClipboardEvent) => {
      if (!active(e)) return;
      const text = e.clipboardData?.getData('text/plain');
      const p = parseClipboard(text) ?? (text ? null : rememberedClipboard());
      if (!p) return;
      e.preventDefault();
      pasteHandled.current = Date.now();
      const err = pasteAtCursor(stateRef.current, dispatch, p);
      if (err) showNotice(err);
    };
    // Keyboard fallback where clipboard events don't fire (embedded / headless):
    // copy goes to memory (and the system clipboard when allowed); paste
    // reads the clipboard after a moment unless a paste event came first.
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || !usable(e)) return;
      const k = e.key.toLowerCase();
      if (k !== 'c' && !active(e)) return;
      if (k === 'c' || k === 'x') {
        if (stateRef.current.selectedIds.size === 0) return;
        if (k === 'c') {
          if (copySelection(stateRef.current)) showNotice('notice.copied', { count: rememberedClipboard()?.selected.length ?? 0 });
        } else {
          const copied = copySelection(stateRef.current);
          // The cut event deletes; without one, delete here
          if (copied) setTimeout(() => {
            const s = stateRef.current;
            if (s.selectedIds.size > 0 && rememberedClipboard()?.selected.every(id => s.document?.elements.has(id))) {
              dispatch({ type: 'DELETE_ELEMENTS', ids: [...s.selectedIds], cut: true });
              showNotice('notice.cut', { count: rememberedClipboard()?.selected.length ?? 0 });
            }
          }, 60);
        }
      } else if (k === 'v' && !e.shiftKey) {
        const at = Date.now();
        setTimeout(async () => {
          if (pasteHandled.current >= at) return;
          let p = rememberedClipboard();
          try { p = parseClipboard(await navigator.clipboard?.readText()) ?? p; } catch { /* not allowed */ }
          if (pasteHandled.current >= at || !p) return;
          const err = pasteAtCursor(stateRef.current, dispatch, p);
          if (err) showNotice(err);
        }, 80);
      }
    };
    document.addEventListener('copy', onCopy);
    document.addEventListener('cut', onCopy);
    document.addEventListener('paste', onPaste);
    window.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('copy', onCopy);
      document.removeEventListener('cut', onCopy);
      document.removeEventListener('paste', onPaste);
      window.removeEventListener('keydown', onKey);
    };
  }, [stateRef, dispatch]);
}

function useShortcuts(stateRef: React.MutableRefObject<EditorState>, dispatch: ReturnType<typeof useEditorDispatch>) {
  useEffect(() => {
    const seq = createSequence();
    let shows: ReturnType<typeof setTimeout> | undefined, hides: ReturnType<typeof setTimeout> | undefined;
    const quiet = () => { clearTimeout(shows); clearTimeout(hides); setLetter(null); };
    /** The first letter shows while it waits, unless it did something of its own (or is about to). */
    const await2nd = () => {
      const w = seq.waiting(), { activeTool, drawingTarget, viewMode } = stateRef.current;
      if (!w || ACTS_AT_ONCE.has(w.key) || (viewMode === '3d' && w.key in DRAW_TOOL_SHORTCUTS && firstLetterWait(w.key, stateRef.current) < WINDOW_MS)) return;
      shows = setTimeout(() => {
        const s = stateRef.current;
        if (s.activeTool !== activeTool || s.drawingTarget !== drawingTarget) return;
        setLetter(w.key);
        hides = setTimeout(quiet, w.until - performance.timeOrigin - performance.now());
      }, 100);
    };
    const onKey = (e: KeyboardEvent) => {
      if (!['Shift', 'Control', 'Alt', 'Meta'].includes(e.key)) quiet();
      if (e.key === '?' && topLayer()?.getAttribute('data-testid') === 'shortcuts-panel') { toggleShortcuts(); return; }
      if (notForPlan(e.target) || e.ctrlKey || e.metaKey || e.altKey) return;
      const s = stateRef.current;
      if (e.key === '?') { e.preventDefault(); e.stopImmediatePropagation(); toggleShortcuts(); seq.reset(); return; }
      if (s.readonly) return;
      const hit = seq.onKey(e.key, s, pressedAt(e));
      if (!hit) { await2nd(); return; }
      // The second letter is ours: no single-key action for it
      e.preventDefault();
      e.stopImmediatePropagation();
      // Undo what the first letter's single-key action changed
      dispatch({ type: 'SET_TOOL', tool: 'select' });
      dispatch({ type: 'SET_DRAWING_TARGET', target: null });
      dispatch({ type: 'SET_DRAWING_STATE', state: null });
      if (hit.before.selection !== s.selectedIds) dispatch({ type: 'SELECT', ids: [...hit.before.selection], exact: true });
      // Run against the restored state (the reducer has queued the same restore)
      const restored: EditorState = {
        ...stateRef.current, activeTool: 'select', drawingTarget: null, drawingState: null, selectedIds: hit.before.selection,
      };
      if (restored.viewMode === '3d' && PLAN_ONLY.has(hit.shortcut.keys)) showNotice('notice.planOnly');
      else hit.shortcut.run?.({ state: restored, dispatch });
    };
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('pointerdown', quiet, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('pointerdown', quiet, true);
      quiet();
    };
  }, [stateRef, dispatch]);
}

/** Letters whose own action may leave nothing to see (Select while it is on). */
const ACTS_AT_ONCE = new Set(['V', 'H', 'O']);

/** "C…" at the pointer while a two-letter shortcut waits for its second letter; looks like the typed-length badge. */
function PendingLetter() {
  const { letter } = useModifyUi();
  const ref = useRef<HTMLDivElement>(null);
  const at = useRef<{ x: number; y: number } | null>(null);
  const place = () => {
    const el = ref.current;
    if (!el) return;
    const p = at.current ?? { x: window.innerWidth / 2, y: window.innerHeight / 2 };
    el.style.transform = `translate(${Math.min(p.x + 14, window.innerWidth - el.offsetWidth - 8)}px, ${Math.min(p.y + 18, window.innerHeight - el.offsetHeight - 8)}px)`;
  };
  useEffect(() => {
    const onMove = (e: PointerEvent) => { at.current = { x: e.clientX, y: e.clientY }; place(); };
    window.addEventListener('pointermove', onMove, true);
    return () => window.removeEventListener('pointermove', onMove, true);
  }, []);
  useLayoutEffect(place, [letter]);
  if (!letter) return null;
  return createPortal(
    <div ref={ref} data-testid="pending-letter" className="pointer-events-none fixed top-0 left-0 z-50 rounded-sm border border-[#4fc3f7] bg-[#0b1724]/85 px-1.5 py-0.5 font-mono text-sm leading-none text-white">{letter}…</div>,
    document.body,
  );
}

function GroupEditBar() {
  const { t } = useTranslation();
  const state = useEditorState();
  const dispatch = useEditorDispatch();
  const ge = state.groupEdit;
  if (!ge || state.document?.levelId !== ge.levelId) return null;
  const name = state.document?.elements.get(ge.groupId)?.attrs.name ?? '';
  const sel = selectedElements(state);
  const canAdd = sel.some(e => e.attrs.group_id !== ge.groupId);
  const canRemove = sel.some(e => e.attrs.group_id === ge.groupId);
  const btn = 'flex h-7 cursor-pointer items-center gap-1 rounded-md border-none px-2 text-2xs transition-colors';
  return (
    <div data-testid="group-edit-bar" data-dock className="absolute top-16 mid-free z-30 mt-10 flex -translate-x-1/2 items-center gap-2 rounded-xl border border-success bg-card/95 px-3 py-1 shadow-[var(--shadow-panel)]">
      <span className="text-2xs font-medium text-success">{t('group.editing', { name: groupLabel(t, name) })}</span>
      <button type="button" disabled={!canAdd} className={`${btn} bg-transparent text-muted-foreground hover:bg-accent disabled:opacity-40`} onClick={() => addToEditedGroup(state, dispatch)}>{t('group.add')}</button>
      <button type="button" disabled={!canRemove} className={`${btn} bg-transparent text-muted-foreground hover:bg-accent disabled:opacity-40`} onClick={() => removeFromEditedGroup(state, dispatch)}>{t('group.remove')}</button>
      <button type="button" data-testid="group-finish" className={`${btn} bg-success text-background hover:opacity-90`} onClick={() => dispatch({ type: 'FINISH_GROUP_EDIT' })}><Check size={13} />{t('group.finish')}</button>
      <button type="button" data-testid="group-cancel" className={`${btn} bg-transparent text-muted-foreground hover:bg-accent`} onClick={() => dispatch({ type: 'CANCEL_GROUP_EDIT' })}><X size={13} />{t('dialog.cancel')}</button>
    </div>
  );
}

function Notice() {
  const { t } = useTranslation();
  const ui = useModifyUi();
  const n = ui.notice;
  const ref = useRef<HTMLDivElement>(null);
  // Above the options bar, however many rows that has (the bar changes with the state)
  useEditorState();
  useLayoutEffect(() => {
    const bar = document.querySelector<HTMLElement>('.options-bar:not(.dock > *)');
    ref.current?.style.setProperty('--notice-bottom', `${Math.max(124, bar ? 80 + bar.offsetHeight + 8 : 0)}px`);
  });
  useEffect(() => {
    if (!n) return;
    const id = setTimeout(clearNotice, Math.max(n.action ? 8000 : 3500, t(n.key, n.values).length * 90));
    return () => clearTimeout(id);
  }, [n, t]);
  // Another tool: what was said about the last one goes, unless it is about the change itself
  const { activeTool } = useCoreEditorState();
  useEffect(() => { if (!noticedSince(Date.now() - 300)) clearNotice(); }, [activeTool]);
  if (!n) return null;
  return (
    <div ref={ref} data-testid="modify-notice" data-dock="text" data-over-canvas className="pointer-events-none absolute bottom-(--notice-bottom) mid-free z-50 -translate-x-1/2 rounded-xl border border-border bg-card/95 px-3 py-1.5 text-2xs text-foreground shadow-[var(--shadow-panel)]">
      {t(n.key, n.values)}
      {n.action && (
        <button type="button" data-testid="notice-action" className="pointer-events-auto -my-1 ml-2 h-7 cursor-pointer rounded-md border-none bg-transparent px-2 text-2xs text-primary hover:bg-accent"
          onClick={() => { n.action!.run(); clearNotice(); }}>{t(n.action.key)}</button>
      )}
    </div>
  );
}

/** Asks before a Delete that removes many elements or ones the view doesn't show. */
function DeleteConfirm() {
  const { t } = useTranslation();
  const p = useSyncExternalStore(pendingDeleteStore.subscribe, pendingDeleteStore.get);
  if (!p) return null;
  const message = t('delete.confirmMany', { count: p.count })
    + (p.hidden > 0 ? ' ' + t('delete.confirmHidden', { count: p.hidden }) : '');
  return (
    <ConfirmDialog title={t('delete.confirmTitle')} message={message} confirmLabel={t('ctx.delete')} danger
      onConfirm={pendingDeleteStore.confirm} onClose={pendingDeleteStore.cancel} />
  );
}

/** Says what an undo or redo did when the canvas does not show it. */
function useStepNotice(state: EditorState, covered: boolean) {
  const { t } = useTranslation();
  const step = state.historyStep;
  const seen = useRef(step?.seq ?? 0);
  useEffect(() => {
    if (!step || step.seq === seen.current) return;
    seen.current = step.seq;
    const n = stepNotice(t, state, covered);
    if (n) showNotice(n.key, n.values); else clearNotice();
  }, [step, state, covered, t]);
}

interface RunEnds { asked: number; held: number; why: string[]; runs: number }

/** The heights of runs: how many went along with an end, how many were not changed and why. */
function runEndsNotice(t: TFunction, { asked, held, why, runs }: RunEnds): [string, Record<string, unknown>] {
  const along = t('notice.runEnds.along', { count: runs });
  if (held === 0) return ['notice.runEnds.along', { count: runs }];
  const values = { count: held, why: why.map(w => t(`notice.runEnds.why.${w}`)).join(t('notice.runEnds.comma')) };
  const key = asked === 1 ? 'notice.runEnds.held' : 'notice.runEnds.heldSome';
  return runs === 0 ? [key, values] : ['notice.runEnds.both', { held: t(key, values), along }];
}

/** Says why an edit did less than asked. */
function useRefusalNotice(state: EditorState, stateRef: React.MutableRefObject<EditorState>, dispatch: ReturnType<typeof useEditorDispatch>, covered: boolean) {
  const { t } = useTranslation();
  const refusal = state.refusal;
  const seen = useRef(refusal?.seq ?? 0);
  // The step the notice offers to undo; gone from the top, so is the offer
  const undoes = useRef<{ key: string; step: unknown } | null>(null), top = state.history.undoStack.at(-1)?.before;
  useEffect(() => {
    if (!refusal || refusal.seq === seen.current) return;
    seen.current = refusal.seq;
    if (refusal.key === 'runEnds') {
      const cmd = state.history.undoStack.at(-1), runs = Number(refusal.values?.runs);
      const [key, values] = runEndsNotice(t, refusal.values as unknown as RunEnds);
      showNotice(key, values, runs > 0 && cmd ? { key: 'tool.undo', run: () => dispatch({ type: 'UNDO' }) } : undefined);
      undoes.current = runs > 0 && cmd ? { key, step: cmd.before } : null;
      return;
    }
    const levels = refusal.values?.levels as Level[] | undefined;
    const type = refusal.values?.type as ElementType | undefined;
    // What an undo left can be picked, on the plan it is on
    const ids = refusal.values?.ids as string[] | undefined, at = state.currentLevel;
    showNotice(refusal.key, { ...refusal.values, ...(levels ? { levels: levels.map(l => levelLabel(t, l)).join(', ') } : {}), ...(type ? { type: typeLabel(t, type) } : {}) }, ids && !covered ? { key: 'notice.selectKept', run: () => {
      const now = stateRef.current;
      if (now.currentLevel !== at) return;
      if (now.activeTool !== 'select') leaveTool(dispatch);
      dispatch({ type: 'SELECT', ids: ids.filter(id => now.document?.elements.has(id)), exact: true });
    } } : undefined);
  }, [refusal, state.currentLevel, state.history, stateRef, dispatch, covered, t]);
  useEffect(() => {
    const offer = undoes.current;
    if (!offer || offer.step === top) return;
    undoes.current = null;
    if (currentNotice() === offer.key) clearNotice();
  }, [top]);
}

/** `covered`: a panel lies over the canvas (the sheets). */
export default function ModifyHost({ covered = false }: { covered?: boolean }) {
  const state = useEditorState();
  useStepNotice(state, covered);
  const dispatch = useEditorDispatch();
  const stateRef = useRef(state);
  stateRef.current = state;
  useRefusalNotice(state, stateRef, dispatch, covered);
  useClipboard(stateRef, dispatch);
  useShortcuts(stateRef, dispatch);
  return (
    <>
      {!state.readonly && <ModifyOptionsBar />}
      {!state.readonly && <GroupEditBar />}
      <ModifyDialogs />
      <DeleteConfirm />
      <Notice />
      <PendingLetter />
    </>
  );
}
