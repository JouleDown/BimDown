import { useLayoutEffect, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { Vector3 } from 'three';
import { freeSpot, onCanvas, onRoomChange, roomOf, type Room } from '../../utils/freeSpot.ts';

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
  const viewSize = useThree(s => s.size);
  const ref = useRef<HTMLDivElement | null>(null);
  const placed = useRef('');
  /** Measured when it changes, not each frame. */
  const room = useRef<Room | null>(null), size = useRef({ w: 0, h: 0 });

  useLayoutEffect(() => {
    const el = document.createElement('div');
    el.dataset.testid = 'bubble-3d';
    el.style.cssText = 'position:absolute;left:0;top:0;visibility:hidden;pointer-events:none;user-select:none;white-space:pre;'
      + 'padding:2px 6px;border-radius:4px;background:rgb(11 23 36 / 0.88);color:#fff;font:12px/16px Inter,sans-serif;font-variant-numeric:tabular-nums';
    canvas.parentElement?.appendChild(el);
    ref.current = el;
    placed.current = '';
    const measure = () => { room.current = roomOf(canvas); placed.current = ''; invalidate(); };
    measure();
    const stop = onRoomChange(measure);
    return () => { stop(); el.remove(); ref.current = null; };
  }, [canvas, invalidate]);

  // (a window made narrower changes the view, not the panels)
  useLayoutEffect(() => {
    room.current = roomOf(canvas);
    placed.current = '';
    invalidate();
  }, [canvas, viewSize, invalidate]);

  useLayoutEffect(() => {
    const el = ref.current;
    if (el && el.textContent !== text) {
      el.textContent = text;
      size.current = { w: el.offsetWidth, h: el.offsetHeight };
      placed.current = '';
    }
    invalidate();
  }, [canvas, text, x, y, z, invalidate]);

  useFrame(({ camera }) => {
    const el = ref.current, { box } = room.current ?? {};
    if (!el || !box) return;
    world.set(x, y, z).project(camera);
    const { w, h } = size.current, at = { x: box.left + (world.x + 1) / 2 * box.width, y: box.top + (1 - world.y) / 2 * box.height };
    const usual = { x: at.x - w / 2, y: at.y - h / 2 };
    // Out from under the panels; one that is off the view stays there
    const spot = onCanvas(room.current!, at) ? freeSpot(room.current!, w, h, [usual]) : usual;
    const next = world.z > 1 ? 'behind' : `translate(${(spot.x - box.left).toFixed(1)}px,${(spot.y - box.top).toFixed(1)}px)`;
    if (next === placed.current) return;
    placed.current = next;
    el.style.visibility = next === 'behind' ? 'hidden' : 'visible';
    if (next !== 'behind') el.style.transform = next;
  });

  return null;
}
