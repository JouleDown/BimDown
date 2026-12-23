import { useLayoutEffect, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { Vector3 } from 'three';

const world = new Vector3();

/**
 * The plan's dark bubble (CursorBubble) over the 3D view, with its middle at
 * `position`. One text node, moved only when its place on screen changes. Not
 * drei's <Html>: that mounts a second React root, and one present when the 3D
 * view opens is mounted twice and wiped by the first root going away.
 */
export function Bubble3D({ position: [x, y, z], text }: { position: [number, number, number]; text: string }) {
  const canvas = useThree(s => s.gl.domElement);
  const invalidate = useThree(s => s.invalidate);
  const ref = useRef<HTMLDivElement | null>(null);
  const placed = useRef('');

  useLayoutEffect(() => {
    const el = document.createElement('div');
    el.dataset.testid = 'bubble-3d';
    el.style.cssText = 'position:absolute;left:0;top:0;visibility:hidden;pointer-events:none;user-select:none;white-space:pre;'
      + 'padding:2px 6px;border-radius:4px;background:rgb(11 23 36 / 0.88);color:#fff;font:12px/16px Inter,sans-serif;font-variant-numeric:tabular-nums';
    canvas.parentElement?.appendChild(el);
    ref.current = el;
    placed.current = '';
    return () => { el.remove(); ref.current = null; };
  }, [canvas]);

  useLayoutEffect(() => {
    if (ref.current) ref.current.textContent = text;
    invalidate();
  }, [canvas, text, x, y, z, invalidate]);

  useFrame(({ camera, size }) => {
    const el = ref.current;
    if (!el) return;
    world.set(x, y, z).project(camera);
    const next = world.z > 1 ? 'behind'
      : `translate(${((world.x + 1) / 2 * size.width).toFixed(1)}px,${((1 - world.y) / 2 * size.height).toFixed(1)}px) translate(-50%,-50%)`;
    if (next === placed.current) return;
    placed.current = next;
    el.style.visibility = next === 'behind' ? 'hidden' : 'visible';
    if (next !== 'behind') el.style.transform = next;
  });

  return null;
}
