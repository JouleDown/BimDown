import { useEditorState } from '../state/EditorContext.tsx';
import { useModifyUi } from '../state/modifyUi.ts';
import { endPoint, isJoinable, wallFrame } from '../geometry/wallJoins.ts';
import { movingEnd } from '../model/wallLength.ts';

/** While a wall's Length field has the focus: the end that will move, and which way (model/wallLength.ts). */
export default function WallLengthArrow({ scale }: { scale: number }) {
  const elements = useEditorState().document?.elements;
  const { lengthOf } = useModifyUi();
  const wall = lengthOf ? elements?.get(lengthOf) : undefined;
  const f = isJoinable(wall) ? wallFrame(wall) : null;
  if (!elements || !isJoinable(wall) || !f) return null;
  const { end } = movingEnd(elements, wall);
  const s = 1 / (15 * scale); // one screen pixel in plan units
  const p = endPoint(wall, end), k = end === 'end' ? 1 : -1;
  const at = (a: number, b: number) => `${p.x + f.u.x * k * a * s - f.u.y * b * s},${p.y + f.u.y * k * a * s + f.u.x * b * s}`;
  return (
    <g transform="scale(1,-1)" pointerEvents="none" data-testid="wall-length-arrow" data-end={end}>
      <path d={`M${at(16, 0)} L${at(42, 0)} M${at(34, -7)} L${at(43, 0)} L${at(34, 7)}`} fill="none"
        stroke="#ff8f00" strokeWidth={3 * s} strokeLinecap="round" strokeLinejoin="round" />
    </g>
  );
}
