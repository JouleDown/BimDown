/**
 * Preview of the run being pulled out of a port: as wide as it will be, in the
 * colour of its system, with its size and length at the cursor.
 *
 * Subscribes to portDragTool's tiny pub/sub so the SVG re-renders on every
 * mousemove. When no gesture is in flight it renders nothing.
 */
import { useEffect, useState } from 'react';
import { getPortDragSnapshot, subscribePortDrag } from '../tools/portDragTool.ts';
import { resolveMepSystemColor } from '../elements/_mepLineShared.tsx';
import { useCoreEditorState } from '../state/EditorContext.tsx';
import { useDisplayUnit } from '../utils/displayUnit.ts';
import { formatLength, getProjectUnits } from '../utils/units.ts';
import { formatMepSize } from '../mep/sizes.ts';
import { metre } from '../annotation/geometry.ts';
import { CursorBubble } from './CursorBubble.tsx';

export default function PortDragOverlay({ scale }: { scale: number }) {
  const [, setTick] = useState(0);
  const state = useCoreEditorState();
  const unit = getProjectUnits(state);
  useDisplayUnit(unit);
  useEffect(() => subscribePortDrag(() => setTick((t) => t + 1)), []);

  const run = getPortDragSnapshot();
  if (!run || run.path.length < 2) return null;
  const { path } = run, end = path[path.length - 1];
  const color = run.systemType ? resolveMepSystemColor(run.systemType, state.project?.mepSystems.find(s => s.system_type === run.systemType)?.color) : 'var(--plan-selected)';
  const points = path.map(p => `${p.x},${-p.y}`).join(' ');
  const length = path.slice(1).reduce((l, p, i) => l + Math.hypot(p.x - path[i].x, p.y - path[i].y), 0);
  const px = 1 / (15 * scale);
  return (
    <>
      <g pointerEvents="none" fill="none" stroke={color} strokeLinejoin="miter" data-testid="port-drag">
        <polyline points={points} strokeWidth={Math.max(run.sizeX, 3 * px)} opacity={0.35} />
        <polyline points={points} strokeWidth={1.5 * px} strokeDasharray={run.joins ? undefined : `${6 * px} ${4 * px}`} />
        {run.joins ? <circle cx={end.x} cy={-end.y} r={7 * px} strokeWidth={2 * px} /> : <circle cx={end.x} cy={-end.y} r={3 * px} fill={color} stroke="none" />}
      </g>
      <CursorBubble at={end} scale={scale} testId="cursor-bubble"
        parts={[...(run.sizeX > 0 ? [formatMepSize(run.table, run.shape, run.sizeX / metre(), (run.sizeY || run.sizeX) / metre(), { unit })] : []), formatLength(length, unit)]} />
    </>
  );
}
