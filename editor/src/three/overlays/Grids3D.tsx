import { metre } from '../../annotation/geometry.ts';
import { useEffect, useMemo } from 'react';
import { CanvasTexture, SRGBColorSpace, Vector2 } from 'three';
import { useToken } from '../../hooks/useToken.ts';
import { Line } from '../primitives/Line.tsx';
import { useEditorState } from '../../state/EditorContext.tsx';

const GRID_COLOR = '#ef476f';
/** Drawn after the model and the ground grid. */
const OVERLAY_ORDER = 900;

/** Grid bubble as a screen-sized sprite (a DOM <Html> label per bubble broke
 *  unmounting the 3D view: React then removed nodes drei had moved). */
function GridBubble({ position, label }: { position: [number, number, number]; label: string }) {
  const paper = useToken('--plan-paper', '#ffffff');
  const texture = useMemo(() => {
    const size = 64;
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.beginPath();
      ctx.arc(size / 2, size / 2, size / 2 - 4, 0, Math.PI * 2);
      ctx.fillStyle = paper;
      ctx.fill();
      ctx.lineWidth = 5;
      ctx.strokeStyle = GRID_COLOR;
      ctx.stroke();
      ctx.fillStyle = GRID_COLOR;
      ctx.font = `700 ${label.length > 2 ? 22 : 30}px Inter, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, size / 2, size / 2 + 1);
    }
    const t = new CanvasTexture(canvas);
    t.colorSpace = SRGBColorSpace;
    return t;
  }, [label, paper]);
  useEffect(() => () => texture.dispose(), [texture]);
  return (
    <sprite position={position} center={STANDING} scale={[0.026, 0.026, 1]} renderOrder={OVERLAY_ORDER + 1} raycast={() => null}>
      <spriteMaterial map={texture} sizeAttenuation={false} transparent depthWrite={false} />
    </sprite>
  );
}

/** A bubble stands on its axis' end, so the ground doesn't cut it in half. */
const STANDING = new Vector2(0.5, 0);

/**
 * Grid axes in the 3D view (view option `showGrids3D`): dash-dot lines on the
 * ground (`y`) with a bubble label at the start of each axis (and the end too
 * when "bubbles at both ends" is on). Not pickable. They lie where they would
 * on site: the building stands on them and hides what is behind it.
 */
export default function Grids3D({ y }: { y: number }) {
  const { grids, viewOptions } = useEditorState();
  if (!viewOptions.showGrids3D || grids.length === 0) return null;
  return (
    <group raycast={() => null}>
      {grids.map(g => {
        if (g.x1 === g.x2 && g.y1 === g.y2) return null;
        // Plan (x, y) → 3D (x, up, −y).
        const a: [number, number, number] = [g.x1, y, -g.y1];
        const b: [number, number, number] = [g.x2, y, -g.y2];
        const ends = viewOptions.gridBubblesBothEnds ? [a, b] : [a];
        return (
          <group key={g.id}>
            <Line points={[a, b]} color={GRID_COLOR} lineWidth={1.2}
              dashed dashSize={0.8 * metre()} gapSize={0.25 * metre()} opacity={0.85} depthWrite={false}
              renderOrder={OVERLAY_ORDER} />
            {ends.map((p, i) => <GridBubble key={i} position={p} label={g.number || g.id} />)}
          </group>
        );
      })}
    </group>
  );
}
