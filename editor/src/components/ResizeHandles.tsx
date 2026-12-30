import { metre } from '../annotation/geometry.ts';
import { takenIds } from '../model/takenIds.ts';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { CanonicalElement, Point, LineElement, SpatialLineElement, PointElement } from '../model/elements.ts';
import { useEditorDispatch, useEditorState } from '../state/EditorContext.tsx';
import { snapElements } from '../model/globalHosts.ts';
import { computePixelSize, type SnapResult } from '../utils/snap.ts';
import { snapFrom } from '../tools/drawSnap.ts';
import { arcFromMidpoint, arcMidpoint, arcLength } from '../geometry/arc.ts';
import { formatLength, getProjectUnits } from '../utils/units.ts';
import { lineLength } from '../schedule/quantities.ts';
import type { ProjectUnit } from '../types.ts';
import { getElementModule, supportsArcEdit } from '../elements/registry.ts';
import { useGeometryContext } from '../adapters/svg/context.tsx';
import { gatherConnectorSnapPoints, isMepLineTable } from '../utils/connectorSnap.ts';
import { findPipeBodyHit, type MepCurveElement } from '../utils/pipeBodyHit.ts';
import { generateId, toElementId, type TakenIds } from '../model/ids.ts';
import { defaultAttrs } from '../model/defaults.ts';
import { PULL_AWAY_PX, keepDirection, offLine } from '../tools/keepDirection.ts';
import { snapshotReshape, type WallJoin } from '../geometry/wallJoins.ts';
import { insertVertexChanges, removeVertexChanges } from '../geometry/polygonEdit.ts';
import type { PolygonElement } from '../model/elements.ts';
import { LengthBubble, lengthBubbleSize } from './CursorBubble.tsx';
import { freeSpot, onCanvas, roomOf, useRoomChange } from '../utils/freeSpot.ts';
import { labelTop, useLabelsPlaced } from '../annotation/shownAt.ts';
import { useTouchInput } from '../hooks/useTouchInput.ts';
import { LIFT_PX, SLOP_PX } from '../tools/touchGesture.ts';

/** Calls back when the plan is panned or zoomed. */
type ViewListener = (cb: () => void) => () => void;

/** `side`: 1 = left of the line, -1 = right of it. */
function LengthLabel({ from, to, scale, length, projectUnit, side, handle = 0, onView }: { side: 1 | -1; /** A round handle stands across the line, this big (px): past it along the line there. */ handle?: number; onView?: ViewListener; from: Point; to: Point; scale: number; length?: number; projectUnit: ProjectUnit }) {
  const ref = useRef<SVGGElement>(null);
  /** From the middle of the line, on screen; null: in its usual place. */
  const [moved, setMoved] = useState<Point | null>(null);
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const chordLen = Math.sqrt(dx * dx + dy * dy);
  // (y down, as on screen)
  const n = { x: -dy / (chordLen || 1), y: -dx / (chordLen || 1) };
  const text = formatLength(length ?? chordLen, projectUnit);
  const px = 1 / (15 * scale), { w, h } = lengthBubbleSize(text);
  // Clear of the element whichever way it runs
  const reach = (Math.abs(n.x) * w + Math.abs(n.y) * h) / 2;
  const usual = side * (8 + reach), across = -side * ((handle ? 8 : 38) + reach);
  const past = handle && handle + 8 + (Math.abs(n.y) * w + Math.abs(n.x) * h) / 2;
  const middle = { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 };
  const keepClear = () => {
    const m = ref.current?.getScreenCTM(), canvas = ref.current?.closest('.canvas');
    if (!m || !canvas) return;
    const room = roomOf(canvas), at = { x: m.a * middle.x + m.e, y: m.d * middle.y + m.f };
    const spots = [[usual, 0], [across, past], [across, -past]].map(([o, a]) => ({ x: at.x + n.x * o - n.y * a - w / 2, y: at.y + n.y * o + n.x * a - h / 2 }));
    // (a line whose middle is off the canvas keeps its length there)
    const spot = onCanvas(room, at) ? freeSpot(room, w, h, spots) : spots[0];
    const next = spot === spots[0] ? null : { x: spot.x + w / 2 - at.x, y: spot.y + h / 2 - at.y };
    if (next && moved ? Math.abs(next.x - moved.x) > 0.5 || Math.abs(next.y - moved.y) > 0.5 : next !== moved) setMoved(next);
  };
  const latest = useRef(keepClear);
  useLayoutEffect(() => { latest.current = keepClear; keepClear(); });
  useEffect(() => onView?.(() => latest.current()), [onView]);
  useRoomChange(keepClear);
  // Shorter than its own label: the label would lie over the element and its neighbours
  if (chordLen < w * px) return null;
  const off = moved ?? { x: n.x * usual, y: n.y * usual };
  return <g ref={ref}><g transform="scale(1,-1)"><LengthBubble at={{ x: middle.x + off.x * px, y: -middle.y + off.y * px }} text={text} scale={scale} /></g></g>;
}

interface ResizeHandlesProps {
  element: CanonicalElement;
  svgRef: React.RefObject<SVGSVGElement | null>;
  scale: number;
  onSnap?: (snap: SnapResult | null) => void;
  onView?: ViewListener;
}

const HANDLE_RADIUS = 0.3;
/** The mouse's grab area around a handle, how far it must move to be a drag, and the element too small for handles on it (px). */
const GRAB_PX = 8;
const DRAG_PX = 3;
const MIN_BOX_PX = 40;

/** A finger's grab area around a handle (px), and the smallest box (px) whose corners it can tell from its middle. */
const TOUCH_GRAB_PX = 22;
const TOUCH_MIN_BOX_PX = 60;

/** A drag handle in an invisible area to grab it by. */
function Handle({ grab, ...dot }: { grab: number } & React.SVGProps<SVGCircleElement>) {
  return (
    <>
      {grab > 0 && <circle cx={dot.cx} cy={dot.cy} r={grab} fill="transparent" onPointerDown={dot.onPointerDown} />}
      <circle {...dot} />
    </>
  );
}

export default function ResizeHandles({ element, svgRef, scale, onSnap, onView }: ResizeHandlesProps) {
  // Connectors are pure derivatives of their host's position + local offset.
  // Their world position is recomputed each frame from `attrs.offset_*`, so
  // a position drag wouldn't actually persist; expose no handles at all and
  // route any canvas interaction through the host instead (see selectTool).
  if (element.tableName === 'connector') return null;
  const r = HANDLE_RADIUS / scale;
  const sw = 0.09 / scale;

  useLabelsPlaced();
  const px = 1 / (15 * scale);
  const touch = useTouchInput();
  /** Grab radius for handles at `pts`: neighbours keep their own, and room is left to grab the element between them. */
  const grabFor = (pts: readonly Point[]) => {
    let gap = Infinity;
    pts.forEach((a, i) => pts.slice(i + 1).forEach(b => { gap = Math.min(gap, Math.hypot(a.x - b.x, a.y - b.y)); }));
    return Math.min((touch ? TOUCH_GRAB_PX : GRAB_PX) * px, gap * 0.35);
  };

  const dispatch = useEditorDispatch();
  const { t } = useTranslation();
  const state = useEditorState();
  const stateRef = useRef(state);
  stateRef.current = state;
  const projectUnit = getProjectUnits(state);
  const beforeRef = useRef<CanonicalElement | null>(null);
  /** Pre-drag snapshot of elements hosted on this element (e.g. doors/windows
   *  embedded in a wall). The RESIZE_ELEMENT reducer re-resolves them as the
   *  host is dragged, so they must be recorded in the commit for undo. */
  const hostedBeforeRef = useRef<Map<string, CanonicalElement>>(new Map());
  /** Pointer position at the moment the current drag started. Custom handles
   *  read this so "translate" behavior can compute deltas without drift. */
  const dragStartRef = useRef<Point>({ x: 0, y: 0 });
  /** The model at drag start (snapping). */
  const elementsRef = useRef<ReadonlyMap<string, CanonicalElement> | undefined>(undefined);
  /** Wall joins at drag start: neighbours that follow this wall's ends. */
  const joinsRef = useRef<WallJoin[] | undefined>(undefined);

  const screenToSvg = useCallback((clientX: number, clientY: number) => {
    const svg = svgRef.current;
    if (!svg || !Number.isFinite(clientX) || !Number.isFinite(clientY)) return null;
    const pt = svg.createSVGPoint();
    pt.x = clientX;
    pt.y = clientY;
    const ctm = svg.getScreenCTM();
    if (!ctm) return null;
    const svgPt = pt.matrixTransform(ctm.inverse());
    return { x: svgPt.x, y: -svgPt.y };
  }, [svgRef]);

  /** `line`: the end being dragged and the one that stays; Shift keeps the direction however far it is pulled. */
  const snapSvgPoint = useCallback((raw: Point, line: { fixed: Point; was: Point; shift: boolean } | undefined, alt: boolean, bends: boolean) => {
    // Alt: the pointer as it is, as while drawing
    if (alt) { onSnap?.(null); return { point: raw, snapX: null, snapY: null, guides: [] } satisfies SnapResult; }
    // As they were when the drag began, but for what follows the dragged end
    const before = elementsRef.current;
    const elements = before ? snapElements({ ...stateRef.current, document: { elements: before } }) : null;
    const exclude = new Set([element.id, ...hostedBeforeRef.current.keys()]);
    // MEP-curve endpoints get the same connector snap targets as the line
    // drawing tool, so dragging a pipe end onto an equipment port wires the
    // port_ref automatically (see `from`/`to` handling below).
    const connectorPoints = isMepLineTable(element.tableName)
      ? gatherConnectorSnapPoints(elements ?? undefined)
      : undefined;
    // An end: a round length, as when it was drawn. Another handle: a round distance from where it was
    const px = computePixelSize(screenToSvg);
    const rule = line ? { anchor: line.fixed } : { anchor: dragStartRef.current, move: true, free: true, round: !bends };
    const snapAt = (p: Point) => snapFrom(p, px, elements, stateRef.current, { ...rule, exclude, connectors: connectorPoints });
    const snap = line ? keepDirection(line.fixed, line.was, raw, snapAt, px, line.shift) : snapAt(raw);
    onSnap?.(snap.snapX || snap.snapY ? snap : null);
    return snap;
  }, [screenToSvg, element.id, element.tableName, onSnap]);

  /** Side of a MEP-curve endpoint drag, captured by the pointer-down branch
   *  so the pointer-up handler can run a "did this drop into another pipe's
   *  body? if so, T-junction" check. */
  const endpointSideRef = useRef<'start' | 'end' | null>(null);
  /** Most recent snap result during the drag, so upHandler can read the
   *  final snap without an extra screenToSvg call. */
  const lastSnapRef = useRef<SnapResult | null>(null);

  const handleDrag = useCallback((
    onMove: (svgX: number, svgY: number, snap: SnapResult) => void,
    opts: { endpointSide?: 'start' | 'end'; bends?: boolean } = {},
  ) => {
    return (e: React.PointerEvent) => {
      e.stopPropagation();
      e.preventDefault();
      const target = e.currentTarget as SVGElement;
      target.setPointerCapture(e.pointerId);

      // Snapshot before drag starts
      beforeRef.current = stateRef.current.document?.elements.get(element.id) ?? null;
      // Also snapshot elements hosted on this one (doors/windows in a wall),
      // which the reducer re-resolves during the drag.
      hostedBeforeRef.current = new Map();
      const rawHostId = toElementId(element.id);
      const liveEls = stateRef.current.document?.elements;
      elementsRef.current = liveEls;
      if (liveEls) {
        for (const [id, el] of liveEls) {
          if (el.hostId === rawHostId) hostedBeforeRef.current.set(id, el);
        }
        // Joined walls (and their doors) follow the dragged end.
        const cascade = snapshotReshape(liveEls, rawHostId);
        joinsRef.current = cascade.joins;
        for (const [id, el] of cascade.before) hostedBeforeRef.current.set(id, el);
      }
      endpointSideRef.current = opts.endpointSide ?? null;
      lastSnapRef.current = null;
      // Remember pointerdown position in model coords so module-defined
      // handles can compute drag deltas from a stable origin.
      // A finger covers the handle: the point rides above it (tools/touchGesture.ts)
      const byTouch = e.pointerType === 'touch';
      const lift = byTouch ? LIFT_PX : 0;
      const { pointerId, clientX: downX, clientY: downY } = e;
      let moved = false;
      const startPt = screenToSvg(downX, downY - lift) ?? { x: 0, y: 0 };
      // The handle keeps its place under the mouse: grabbed beside its centre, it doesn't jump there
      const at = target instanceof SVGCircleElement ? { x: target.cx.baseVal.value, y: target.cy.baseVal.value } : startPt;
      const held = byTouch ? { x: 0, y: 0 } : { x: at.x - startPt.x, y: at.y - startPt.y };
      dragStartRef.current = { x: startPt.x + held.x, y: startPt.y + held.y };
      const before = beforeRef.current;
      const side = opts.endpointSide;
      const line = side && before && (before.geometry === 'line' || before.geometry === 'spatial_line') && !before.arc && !before.hostId
        ? { fixed: side === 'start' ? before.end : before.start, was: side === 'start' ? before.start : before.end } : null;

      const moveHandler = (me: PointerEvent) => {
        if (me.pointerId !== pointerId) return;
        moved ||= Math.hypot(me.clientX - downX, me.clientY - downY) >= (byTouch ? SLOP_PX : DRAG_PX);
        if (!moved) return;
        let p = screenToSvg(me.clientX, me.clientY - lift);
        // A finger along the line: the end stays on it, and rides above the finger only once pulled away
        const finger = byTouch && line && screenToSvg(me.clientX, me.clientY), down = finger && screenToSvg(downX, downY);
        if (finger && down) {
          const along = { x: at.x + finger.x - down.x, y: at.y + finger.y - down.y };
          if (offLine(line.fixed, line.was, along) <= PULL_AWAY_PX * computePixelSize(screenToSvg)) p = along;
        }
        const snap = p && snapSvgPoint({ x: p.x + held.x, y: p.y + held.y }, line ? { ...line, shift: me.shiftKey } : undefined, me.altKey, !!opts.bends);
        if (snap) {
          lastSnapRef.current = snap;
          onMove(snap.point.x, snap.point.y, snap);
        }
      };

      const stop = () => {
        target.removeEventListener('pointermove', moveHandler);
        target.removeEventListener('pointerup', upHandler);
        window.removeEventListener('pointerdown', takeBack, true);
        window.removeEventListener('keydown', onKey, true);
        target.removeEventListener('pointercancel', takeBack);
      };
      // A second finger, or the browser taking the touch away: the drag never happened
      const takeBack = () => {
        stop();
        if (moved) dispatch({ type: 'CANCEL_PREVIEW' });
        beforeRef.current = null;
        onSnap?.(null);
      };

      const onKey = (ke: KeyboardEvent) => {
        if (ke.key !== 'Escape' && !((ke.ctrlKey || ke.metaKey) && ke.key.toLowerCase() === 'z')) return;
        ke.preventDefault();
        ke.stopPropagation();
        takeBack();
      };

      const upHandler = () => {
        stop();

        // T-junction commit path: only triggers when this drag was a MEP-
        // curve endpoint, the cursor never landed on a connector port, and
        // the cursor's final position is over a same-system pipe's body.
        const snapshot = beforeRef.current;
        const side = endpointSideRef.current;
        const finalSnap = lastSnapRef.current;
        const live = stateRef.current.document?.elements.get(element.id) ?? null;
        if (
          snapshot && live && side &&
          isMepLineTable(element.tableName) &&
          !finalSnap?.connectorHit &&
          finalSnap &&
          (live.geometry === 'line' || live.geometry === 'spatial_line')
        ) {
          const elements = stateRef.current.document?.elements;
          const cursor = side === 'start' ? live.start : live.end;
          const hit = findPipeBodyHit(cursor, elements, {
            tolerance: 0.2 * metre(),
            systemType: live.attrs.system_type ?? '',
            excludeIds: new Set([element.id]),
          });
          if (hit && elements) {
            const patches = buildEndpointTJunctionPatch(
              live as MepCurveElement,
              snapshot as MepCurveElement,
              hit,
              side,
              takenIds(stateRef.current),
            );
            if (patches) {
              dispatch({
                type: 'APPLY_PATCH',
                description: 'Insert T-junction',
                patches: patches.patches,
                before: patches.before,
              });
              beforeRef.current = null;
              endpointSideRef.current = null;
              lastSnapRef.current = null;
              onSnap?.(null);
              return;
            }
          }
        }

        // Default commit path: single-element resize (nothing to record for a click).
        if (snapshot && stateRef.current.document?.elements.get(element.id) !== snapshot) {
          const liveNow = stateRef.current.document?.elements;
          const after = liveNow?.get(element.id) ?? null;
          const before = new Map<string, CanonicalElement | null>([[element.id, snapshot]]);
          const afterMap = new Map<string, CanonicalElement | null>([[element.id, after]]);
          // Include hosted children re-resolved during the drag so undo restores
          // them along with the host (matches RESIZE_ELEMENT's host re-resolve).
          for (const [id, hostedBefore] of hostedBeforeRef.current) {
            const hostedAfter = liveNow?.get(id) ?? null;
            before.set(id, hostedBefore);
            afterMap.set(id, hostedAfter);
          }
          dispatch({
            type: 'COMMIT_PREVIEW',
            description: 'Resize element',
            before,
            after: afterMap,
          });
        }
        hostedBeforeRef.current = new Map();
        beforeRef.current = null;
        endpointSideRef.current = null;
        lastSnapRef.current = null;
        onSnap?.(null);
      };

      target.addEventListener('pointermove', moveHandler);
      target.addEventListener('pointerup', upHandler);
      window.addEventListener('keydown', onKey, true);
      if (byTouch) {
        window.addEventListener('pointerdown', takeBack, true);
        target.addEventListener('pointercancel', takeBack);
      }
    };
  }, [snapSvgPoint, screenToSvg, element.id, element.tableName, dispatch, onSnap]);

  // ─── Module-defined handles ─────────────────────────────────────────────────
  // When the element's module declares `selectionHandles`, that overrides the
  // built-in geometry-based defaults (line endpoints, point bbox corners,
  // polygon vertices). Returning `undefined` from the module falls through to
  // the defaults; returning `[]` hides handles entirely.
  const geometryCtx = useGeometryContext();
  const mod = getElementModule(element.tableName);
  if (mod && geometryCtx && mod.selectionHandles) {
    const facts = mod.geometry(element, geometryCtx);
    if (facts != null) {
      const customHandles = mod.selectionHandles(facts, element);
      if (customHandles !== undefined) {
        const grab = grabFor(customHandles.map(h => h.position));
        // A room's handle stands on top of its name, not on it
        const lift = element.tableName === 'space' && element.geometry === 'point' ? labelTop(element.id, element.position) : null;
        return (
          <g className="resize-handles" transform="scale(1,-1)">
            {customHandles.map(h => (
              <Handle
                key={h.id}
                grab={grab}
                cx={lift?.x ?? h.position.x} cy={lift ? lift.y + (lift.px + 12) * px : h.position.y}
                r={r * (h.id === 'move' || h.id === 'center' ? 1.3 : 1)}
                fill={h.color ?? '#06b6d4'} stroke="white" strokeWidth={sw}
                cursor={h.cursor ?? 'move'}
                onPointerDown={handleDrag((x, y) => {
                  const snapshot = beforeRef.current;
                  if (!snapshot) return;
                  const changes = h.onDrag({ x, y }, dragStartRef.current, snapshot);
                  if (Object.keys(changes).length === 0) return;
                  dispatch({
                    type: 'RESIZE_ELEMENT', id: element.id, preview: true, changes, wallJoins: joinsRef.current,
                  });
                })}
              />
            ))}
          </g>
        );
      }
    }
  }

  if (element.geometry === 'line' || element.geometry === 'spatial_line') {
    const lineEl = element as LineElement | SpatialLineElement;
    const { start, end } = lineEl;
    const chord = Math.hypot(end.x - start.x, end.y - start.y) || 1;
    const u = { x: (end.x - start.x) / chord, y: (end.y - start.y) / chord };
    const grab = grabFor([start, end]);
    // The body moves the wall, so the handle that bends it stands beside its middle: next to
    // the flip arrow (WallFlipArrows), on touch out of the finger's way on the other side
    const bend = supportsArcEdit(element.tableName) && chord > MIN_BOX_PX * px
      ? lineEl.arc ? arcMidpoint(start, end, lineEl.arc) : { x: (start.x + end.x) / 2, y: (start.y + end.y) / 2 }
      : null;
    const [off, along] = touch ? [-(lineEl.strokeWidth / 2 + 42 * px), 0] : [lineEl.strokeWidth / 2 + 14 * px, 24 * px];
    const aside = { x: -u.y * off + u.x * along, y: u.x * off + u.y * along };

    const displayLen = lineEl.arc
      ? arcLength(lineEl.start, lineEl.end, lineEl.arc)
      : element.geometry === 'spatial_line' && element.via ? lineLength(element)
      : Math.sqrt((lineEl.end.x - lineEl.start.x) ** 2 + (lineEl.end.y - lineEl.start.y) ** 2);

    return (
      <g className="resize-handles" transform="scale(1,-1)">
        <Handle
          grab={grab}
          cx={element.start.x} cy={element.start.y}
          r={r} fill="#06b6d4" stroke="white" strokeWidth={sw}
          cursor="move"
          onPointerDown={handleDrag((x, y, snap) => {
            const changes: Partial<CanonicalElement> = { start: { x, y } };
            if (isMepLineTable(element.tableName)) {
              if (snap.connectorHit) {
                (changes as { attrs: Record<string, string> }).attrs = { from: snap.connectorHit.portRef };
              } else if ('attrs' in element && element.attrs.from) {
                // Drag away from a connected port → clear the from-ref so the
                // pipe doesn't stay glued to a port it no longer touches.
                (changes as { attrs: Record<string, string> }).attrs = { from: '' };
              }
            }
            dispatch({ type: 'RESIZE_ELEMENT', id: element.id, preview: true, changes, wallJoins: joinsRef.current, hostedBefore: hostedBeforeRef.current });
          }, { endpointSide: 'start' })}
        />
        <Handle
          grab={grab}
          cx={element.end.x} cy={element.end.y}
          r={r} fill="#06b6d4" stroke="white" strokeWidth={sw}
          cursor="move"
          onPointerDown={handleDrag((x, y, snap) => {
            const changes: Partial<CanonicalElement> = { end: { x, y } };
            if (isMepLineTable(element.tableName)) {
              if (snap.connectorHit) {
                (changes as { attrs: Record<string, string> }).attrs = { to: snap.connectorHit.portRef };
              } else if ('attrs' in element && element.attrs.to) {
                (changes as { attrs: Record<string, string> }).attrs = { to: '' };
              }
            }
            dispatch({ type: 'RESIZE_ELEMENT', id: element.id, preview: true, changes, wallJoins: joinsRef.current, hostedBefore: hostedBeforeRef.current });
          }, { endpointSide: 'end' })}
        />
        {/* Bend handle, for the types that can be arcs (`supportsArc`): not
            MEP curves (every segment is a straight A→B between two nodes),
            grids or braces. */}
        {bend && (
          <g data-testid="bend-handle" style={{ cursor: 'crosshair' }}>
            <title>{t('handle.bend')}</title>
            <circle cx={bend.x + aside.x} cy={bend.y + aside.y} r={(touch ? 16 : 9) * px}
              fill="#ffffff" fillOpacity={0.92} stroke="var(--plan-selected)" strokeWidth={px}
              onPointerDown={handleDrag((x, y) => {
                const newArc = arcFromMidpoint(start, end, { x: x - aside.x, y: y - aside.y });
                dispatch({ type: 'RESIZE_ELEMENT', id: element.id, preview: true, changes: { arc: newArc }, wallJoins: joinsRef.current });
              }, { bends: true })}
            />
            <path pointerEvents="none" fill="none" stroke="var(--plan-selected)" strokeWidth={1.6} strokeLinecap="round"
              transform={`translate(${bend.x + aside.x} ${bend.y + aside.y}) rotate(${Math.atan2(u.y, u.x) * 180 / Math.PI}) scale(${touch ? 1.6 * px : px})`}
              d="M-5,-2.5 Q0,6.5 5,-2.5" />
          </g>
        )}
        <LengthLabel from={element.start} to={element.end} scale={scale} length={displayLen} projectUnit={projectUnit} side={bend && !touch ? -1 : 1} handle={touch && bend ? 16 : 0} onView={onView} />
      </g>
    );
  }

  if (element.geometry === 'point') {
    const { position, width, height, attrs } = element;
    const hw = width / 2;
    const hh = height / 2;
    const rotDeg = parseFloat(attrs.rotation || '0');
    const rotRad = rotDeg * Math.PI / 180;
    const cos = Math.cos(rotRad);
    const sin = Math.sin(rotRad);

    // Rotate a local offset around the element center
    const rotateCorner = (lx: number, ly: number) => ({
      x: position.x + lx * cos - ly * sin,
      y: position.y + lx * sin + ly * cos,
    });

    const localCorners = [
      { lx: -hw, ly: -hh },
      { lx: hw, ly: -hh },
      { lx: hw, ly: hh },
      { lx: -hw, ly: hh },
    ];
    const corners = localCorners.map(c => rotateCorner(c.lx, c.ly));
    // Too small on screen to tell its corners from its middle, and handles would cover it: a drag moves it
    if (Math.min(width, height) < (touch ? TOUCH_MIN_BOX_PX : MIN_BOX_PX) * px) return null;
    const grab = grabFor(corners);

    return (
      <g className="resize-handles" transform="scale(1,-1)">
        {corners.map((c, i) => (
          <Handle
            key={i}
            grab={grab}
            cx={c.x} cy={c.y}
            r={r}
            fill="#06b6d4" stroke="white" strokeWidth={sw}
            cursor="move"
            onPointerDown={handleDrag((x, y) => {
              // Project dragged point back to local space to compute new size
              const opposite = corners[(i + 2) % 4];
              const dx = x - opposite.x, dy = y - opposite.y;
              const newW = Math.max(Math.abs(dx * cos + dy * sin), 0.05 * metre());
              const newH = Math.max(Math.abs(dy * cos - dx * sin), 0.05 * metre());
              const centerX = (x + opposite.x) / 2;
              const centerY = (y + opposite.y) / 2;
              dispatch({
                type: 'RESIZE_ELEMENT',
                id: element.id,
                preview: true,
                changes: {
                  position: { x: centerX, y: centerY },
                  width: newW,
                  height: newH,
                },
              });
            })}
          />
        ))}
      </g>
    );
  }

  if (element.geometry === 'polygon') {
    const poly = element as PolygonElement;
    const n = poly.vertices.length;
    const grab = grabFor(poly.vertices);
    return (
      <g className="resize-handles" transform="scale(1,-1)">
        {/* Edge midpoints: drag to insert a vertex there. */}
        {poly.vertices.map((a, i) => {
          const b = poly.vertices[(i + 1) % n];
          if (Math.hypot(b.x - a.x, b.y - a.y) < r * 6) return null;
          return (
            <Handle
              key={`m${i}`}
              grab={grab * 0.7}
              cx={(a.x + b.x) / 2} cy={(a.y + b.y) / 2}
              r={r * 0.7}
              fill="white" stroke="#06b6d4" strokeWidth={sw}
              cursor="copy"
              data-testid={`poly-insert-${i}`}
              onPointerDown={handleDrag((x, y) => {
                const snap = beforeRef.current;
                if (!snap || snap.geometry !== 'polygon') return;
                dispatch({ type: 'RESIZE_ELEMENT', id: element.id, preview: true, changes: insertVertexChanges(snap, i, { x, y }) });
              })}
            >
              <title>{t('handle.insertVertex')}</title>
            </Handle>
          );
        })}
        {poly.vertices.map((v, i) => (
          <Handle
            key={i}
            grab={grab}
            cx={v.x} cy={v.y}
            r={r}
            fill="#06b6d4" stroke="white" strokeWidth={sw}
            cursor="move"
            data-testid={`poly-vertex-${i}`}
            onDoubleClick={e => {
              e.stopPropagation();
              const live = stateRef.current.document?.elements.get(element.id);
              if (!live || live.geometry !== 'polygon') return;
              const changes = removeVertexChanges(live, i);
              if (!changes) return;
              dispatch({ type: 'APPLY_PATCH', description: 'Delete vertex', patches: new Map([[element.id, { ...live, ...changes }]]) });
            }}
            onPointerDown={e => {
              // Alt-click deletes the vertex; a plain drag moves it.
              if (e.altKey) {
                e.stopPropagation();
                const live = stateRef.current.document?.elements.get(element.id);
                if (!live || live.geometry !== 'polygon') return;
                const changes = removeVertexChanges(live, i);
                if (changes) dispatch({ type: 'APPLY_PATCH', description: 'Delete vertex', patches: new Map([[element.id, { ...live, ...changes }]]) });
                return;
              }
              handleDrag((x, y) => {
                const snap = beforeRef.current;
                if (!snap || snap.geometry !== 'polygon') return;
                const newVertices = [...snap.vertices];
                newVertices[i] = { x, y };
                dispatch({ type: 'RESIZE_ELEMENT', id: element.id, preview: true, changes: { vertices: newVertices } });
              })(e);
            }}
          >
            <title>{t('handle.vertex')}</title>
          </Handle>
        ))}
      </g>
    );
  }

  return null;
}

/** Build the patches that turn an "endpoint dragged onto another pipe's body"
 *  drop into a T-junction:
 *  - Resets the dragged pipe's endpoint to the projection point + wires its
 *    `from` / `to` to the new tee node id.
 *  - Splits the target pipe in two (upstream half keeps the original id;
 *    downstream half is a brand-new row), both wired to the new node.
 *  - Creates the new passive mep_node at the projection point.
 *
 *  `before` is built from the pre-preview snapshot for the dragged pipe and
 *  from the current document for everything else (those weren't previewed). */
interface EndpointTJunctionPatch {
  patches: Map<string, CanonicalElement | null>;
  before: Map<string, CanonicalElement | null>;
}

function buildEndpointTJunctionPatch(
  liveDragged: MepCurveElement,
  preDragSnapshot: MepCurveElement,
  hit: ReturnType<typeof findPipeBodyHit> & object,
  side: 'start' | 'end',
  taken: TakenIds,
): EndpointTJunctionPatch | null {
  const target = hit.pipe;
  if (target.id === liveDragged.id) return null;

  const newNodeId = generateId('mep_node', taken);
  const newPipeId = generateId(target.tableName, taken);

  const isSpatial = target.geometry === 'spatial_line';
  const spatialT = target as unknown as { startZ?: number; endZ?: number };
  const splitPoint = hit.point;

  // Update target pipe: keeps id, end → splitPoint, attrs.to → newNodeId.
  const updatedTarget: MepCurveElement = {
    ...target,
    end: { x: splitPoint.x, y: splitPoint.y },
    ...(isSpatial ? { endZ: spatialT.startZ ?? 0 } : {}),
    attrs: { ...target.attrs, to: newNodeId },
  } as MepCurveElement;

  // New downstream half of target.
  const newDownstream: MepCurveElement = {
    ...target,
    id: newPipeId,
    start: { x: splitPoint.x, y: splitPoint.y },
    ...(isSpatial ? { startZ: spatialT.endZ ?? 0 } : {}),
    attrs: {
      ...target.attrs,
      id: newPipeId,
      from: newNodeId,
      to: target.attrs.to ?? '',
    },
  } as MepCurveElement;

  // Update dragged pipe: snap the live endpoint to the projection point and
  // wire the matching ref.
  const draggedPatch: MepCurveElement = {
    ...liveDragged,
    ...(side === 'start'
      ? { start: { x: splitPoint.x, y: splitPoint.y } }
      : { end:   { x: splitPoint.x, y: splitPoint.y } }),
    attrs: {
      ...liveDragged.attrs,
      ...(side === 'start' ? { from: newNodeId } : { to: newNodeId }),
    },
  } as MepCurveElement;

  // New passive mep_node at the split point.
  const baseNodeAttrs = defaultAttrs('mep_node', '');
  const newNode: PointElement = {
    id: newNodeId,
    tableName: 'mep_node',
    discipline: target.discipline,
    geometry: 'point',
    position: { x: splitPoint.x, y: splitPoint.y },
    width: 0,
    height: 0,
    attrs: {
      ...baseNodeAttrs,
      id: newNodeId,
      system_type: target.attrs.system_type ?? '',
      kind: '',
    },
  };

  const patches = new Map<string, CanonicalElement | null>();
  patches.set(liveDragged.id, draggedPatch);
  patches.set(target.id, updatedTarget);
  patches.set(newPipeId, newDownstream);
  patches.set(newNodeId, newNode);

  // History should record the dragged pipe's PRE-PREVIEW snapshot as
  // before, not the live preview state. The other three patches default to
  // the live document's value (null for the new ones, the original target
  // row for the split source).
  const before = new Map<string, CanonicalElement | null>();
  before.set(liveDragged.id, preDragSnapshot);

  return { patches, before };
}
