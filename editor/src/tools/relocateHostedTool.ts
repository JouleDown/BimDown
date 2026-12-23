import { takenIds } from '../model/takenIds.ts';
import type { ToolHandler, ToolContext } from './types.ts';
import type { EditorAction } from '../state/editorTypes.ts';
import type { CanonicalElement, LineElement } from '../model/elements.ts';
import { hostTablesFor } from '../model/elements.ts';
import { computeHostedPosition } from '../geometry/hosted.ts';
import { idOnLevel, toSelectionId } from '../model/ids.ts';
import { cloneElements, expandCopySet } from '../model/copySet.ts';
import { transformElements, translation } from '../model/transform.ts';
import { insertCenter, isInsert, nearestHost, seatOnWall, type Seat } from '../model/seatInsert.ts';
import { isGlobalId, withGlobalHosts } from '../model/globalHosts.ts';
import { projectNumbers } from '../state/levelEdits.ts';
import { clearNotice, showNotice } from '../state/modifyUi.ts';
import { findHostById, hostReach } from './drawHostedTool.ts';
import { getModifyOptions } from './modifyOptions.ts';
import { firstHold } from './relocateTool.ts';

/** Copy instead of move (`drawingTarget`, as in the relocate tool). */
const copies = (ctx: ToolContext) => ctx.getState().drawingTarget?.tableName === 'copy';

/** The selected door / window / opening and where the pointer puts it. */
function resolve(ctx: ToolContext, e: React.PointerEvent): { el: LineElement; seat: Seat } | null {
  const state = ctx.getState();
  const doc = state.document;
  if (!doc || state.selectedIds.size !== 1) return null;
  const el = doc.elements.get(idOnLevel([...state.selectedIds][0], doc.levelId));
  if (!isInsert(el)) return null;
  const tables = hostTablesFor(el.tableName);
  const hosts = withGlobalHosts(state.project, state.currentLevel, doc.elements);
  // A copy keeps clear of the original too
  const moving = copies(ctx) ? { ...el, id: '' } : el;

  // 3D: the wall mesh under the pointer. The sill height stays, as in plan
  const hit = ctx.screenToScenePoint?.(e.clientX, e.clientY);
  const wall = hit ? findHostById(hit.elementId, hosts, tables, state.currentLevel) : null;
  if (hit && wall) {
    return { el, seat: seatOnWall(moving, wall, computeHostedPosition(wall, hit), hosts, true) };
  }

  const p = ctx.screenToSvg(e.clientX, e.clientY);
  if (!p) return null;
  const near = nearestHost(p, hosts, tables, hostReach(ctx));
  return { el, seat: near ? seatOnWall(moving, near.wall, near.t, hosts, true) : { missed: { key: 'notice.insertNoWall' } } };
}

function commitCopy(ctx: ToolContext, el: LineElement, seated: LineElement) {
  const s = ctx.getState();
  const elements = s.document!.elements;
  const { clones, idMap } = cloneElements(elements, expandCopySet(elements, [el.id]), {
    taken: takenIds(s), keepOutsideRefs: true, numbers: getModifyOptions().renumberCopies ? projectNumbers(s) : undefined,
  });
  const a = insertCenter(el), b = insertCenter(seated);
  const patches = new Map<string, CanonicalElement | null>(transformElements(clones, clones.keys(), translation(b.x - a.x, b.y - a.y)));
  const id = idMap.get(el.id)!;
  patches.set(id, { ...seated, id, attrs: { ...clones.get(id)!.attrs, host_id: seated.attrs.host_id, position: seated.attrs.position } });
  ctx.dispatch({ type: 'APPLY_PATCH', description: 'Copy hosted element', patches });
  ctx.dispatch({ type: 'SELECT', ids: [s.currentLevel ? toSelectionId(s.currentLevel, id) : id] });
}

/**
 * Relocate-hosted tool: the selected door / window follows the pointer along
 * the walls; a click puts it (or a copy of it) there. 2D and 3D.
 */
export const relocateHostedTool: ToolHandler = {
  cursor: 'crosshair',

  onPointerDown(ctx: ToolContext, e: React.PointerEvent) {
    if (e.button !== 0) return;
    const r = resolve(ctx, e);
    if (!r) return;
    if ('missed' in r.seat) { showNotice(r.seat.missed.key, r.seat.missed.values); return; }
    if (copies(ctx)) commitCopy(ctx, r.el, r.seat.el);
    else ctx.dispatch({ type: 'APPLY_PATCH', description: 'Move hosted element', patches: new Map([[r.el.id, r.seat.el]]) });
    clearNotice();
    // Return to select tool
    ctx.dispatch({ type: 'SET_TOOL', tool: 'select' });
    ctx.dispatch({ type: 'SET_DRAWING_STATE', state: null });
    ctx.dispatch({ type: 'SET_DRAWING_TARGET', target: null });
    ctx.setSnap(null);
  },

  onPointerMove(ctx: ToolContext, e: React.PointerEvent) {
    const r = resolve(ctx, e);
    if (!r) return;
    const seated = 'el' in r.seat ? r.seat.el : null;
    ctx.dispatch({
      type: 'SET_DRAWING_STATE',
      state: seated
        ? { points: [seated.start], cursor: seated.end, preview: [seated], ...(seated.attrs.base_offset ? { baseOffset: parseFloat(seated.attrs.base_offset) || 0 } : {}) }
        : { points: [], cursor: ctx.screenToSvg(e.clientX, e.clientY), note: 'missed' in r.seat ? { key: r.seat.missed.key, values: r.seat.missed.values as Record<string, string> | undefined, warn: true } : undefined },
    });
  },
};

/** Start Move / Copy of the selection (selection bar, MV / CO). A door or window alone goes along the walls. */
export function startRelocate(
  state: { selectedIds: Set<string>; document: { elements: ReadonlyMap<string, CanonicalElement>; levelId: string } | null },
  dispatch: (a: EditorAction) => void,
  mode: 'move' | 'copy',
  fromButton = false,
) {
  if (state.selectedIds.size > 0 && [...state.selectedIds].every(isGlobalId)) { showNotice('notice.globalElement'); return; }
  const one = state.selectedIds.size === 1 ? state.document?.elements.get(idOnLevel([...state.selectedIds][0], state.document.levelId)) : undefined;
  dispatch({ type: 'SET_TOOL', tool: isInsert(one) ? 'relocate_hosted' : 'relocate' });
  dispatch({ type: 'SET_DRAWING_TARGET', target: { tableName: mode, discipline: '' } });
  const hold = isInsert(one) ? null : firstHold(state);
  dispatch({ type: 'SET_DRAWING_STATE', state: { points: hold ? [hold] : [], cursor: null, fromButton } });
}
