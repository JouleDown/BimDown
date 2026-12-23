import { useCoreEditorState } from '../state/EditorContext.tsx';
import type { Point } from '../model/elements.ts';
import { useUnderlaySnapshot, useUnderlayStore } from './UnderlayContext.tsx';
import { assetKey, localBounds } from './store.ts';
import { cornersOf } from './transform.ts';
import { TypedBadge } from '../components/WallDrawPreview.tsx';
import { getProjectUnits } from '../utils/units.ts';

const ACCENT = '#f97316';

/**
 * Outline of the selected underlay plus the picks of a running interaction
 * (calibration line, move vector, rotation arms). Plan coordinates.
 */
export default function UnderlayToolOverlay({ scale }: { scale: number }) {
  const store = useUnderlayStore();
  const snap = useUnderlaySnapshot();
  const state = useCoreEditorState();
  const { currentLevel } = state;
  if (!store) return null;
  const selected = snap.underlays.find(u => u.id === snap.selectedId && u.levelId === currentLevel);
  const sw = 0.12 / scale;
  const r = 0.35 / scale;

  let corners: Point[] = [];
  if (selected?.visible) {
    const asset = snap.assets.get(assetKey(selected));
    const b = asset && localBounds(asset);
    if (b) {
      corners = cornersOf(store.displayed(selected), b);
    }
  }

  // Draggable by hand: a grip at each corner
  const loose = !!snap.loose && !selected?.locked && !state.readonly && state.activeTool === 'select', grip = 0.6 / scale;

  const { mode, cursor, calibration } = snap;
  const picks: Point[] = [];
  const lines: [Point, Point][] = [];
  let turned: { at: Point; deg: number } | null = null;
  if (mode?.kind === 'calibrate') {
    picks.push(...mode.points);
    if (mode.points[0] && cursor) lines.push([mode.points[0], cursor]);
  } else if (mode?.kind === 'move' && mode.base) {
    picks.push(mode.base);
    if (cursor) lines.push([mode.base, cursor]);
  } else if (mode?.kind === 'rotate' && mode.center) {
    picks.push(mode.center);
    if (mode.ref) { picks.push(mode.ref); lines.push([mode.center, mode.ref]); }
    if (cursor && mode.ref && snap.turn !== undefined) {
      // The arm stands where the turn puts it, not under the pointer
      const a = Math.atan2(mode.ref.y - mode.center.y, mode.ref.x - mode.center.x) + snap.turn * Math.PI / 180;
      const l = Math.hypot(cursor.x - mode.center.x, cursor.y - mode.center.y);
      const end = { x: mode.center.x + Math.cos(a) * l, y: mode.center.y + Math.sin(a) * l };
      lines.push([mode.center, end]);
      turned = { at: end, deg: snap.turn };
    } else if (cursor) lines.push([mode.center, cursor]);
  }
  if (calibration) {
    picks.push(calibration.p1, calibration.p2);
    lines.push([calibration.p1, calibration.p2]);
  }

  if (!corners.length && picks.length === 0 && lines.length === 0) return null;
  return (
    <g className="underlay-tool-overlay" transform="scale(1,-1)" pointerEvents="none">
      {corners.length > 0 && (
        <polygon points={corners.map(p => `${p.x},${p.y}`).join(' ')} fill="none" stroke={ACCENT} strokeWidth={sw} strokeDasharray={`${sw * 6} ${sw * 4}`} opacity={0.8} />
      )}
      {loose && corners.map((p, i) => (
        <rect key={i} x={p.x - grip / 2} y={p.y - grip / 2} width={grip} height={grip} fill="white" stroke={ACCENT} strokeWidth={sw} pointerEvents="all" data-testid="underlay-grip"
          style={{ cursor: (p.x - corners[(i + 2) % 4].x) * (p.y - corners[(i + 2) % 4].y) > 0 ? 'nesw-resize' : 'nwse-resize' }} />
      ))}
      {lines.map(([a, b], i) => (
        <line key={i} x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke={ACCENT} strokeWidth={sw * 1.5} />
      ))}
      {picks.map((p, i) => (
        <g key={i}>
          <circle cx={p.x} cy={p.y} r={r} fill="white" stroke={ACCENT} strokeWidth={sw * 1.5} />
          <circle cx={p.x} cy={p.y} r={r * 0.35} fill={ACCENT} />
        </g>
      ))}
      {turned && (
        <text x={turned.at.x + 0.6 / scale} y={-turned.at.y - 0.6 / scale} transform="scale(1,-1)" fill={ACCENT} fontSize={1 / scale} fontFamily="monospace" data-testid="underlay-turn">
          {Math.round(turned.deg * 10) / 10}°
        </text>
      )}
      {mode?.kind === 'move' && mode.base && cursor && snap.typed && (
        <g transform="scale(1,-1)"><TypedBadge at={cursor} typed={snap.typed} scale={scale} unit={getProjectUnits(state)} labels={['L', '∠']} /></g>
      )}
    </g>
  );
}
