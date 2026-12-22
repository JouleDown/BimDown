import { useEffect, useMemo, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { PerspectiveCamera, Vector3 } from 'three';
import type { OrbitControls as OrbitControlsImpl } from 'three-stdlib';
import { createWheelReader } from '../../utils/wheelInput.ts';
import { getProjectUnits, unitsPerMetreOf } from '../../utils/units.ts';
import type { EditorState } from '../../state/editorTypes.ts';
import { unitsPerPixel, zoomAbout } from '../cameraMove.ts';
import { pickElement, rayAt } from '../pick.ts';

/** How close (m) zooming comes to the face it zooms at. */
const NEAR_M = 0.5;
/** A wheel zoom goes on about the same point until the wheel rests. */
const SAME_ZOOM_MS = 300;
/** Share of a wheel zoom still to come that is done per second (e-folds): a notch glides instead of jumping. */
const GLIDE = 28;

export interface CameraMoves {
  /** Hold the model where a pointer is: `drag` then keeps that point under it. */
  hold(x: number, y: number): void;
  drag(dx: number, dy: number): void;
  /** Zoom about the point held. */
  zoomHeld(zoom: number): void;
  /** Zoom about what is under a screen point; `glide` eases it in. */
  zoomAt(x: number, y: number, zoom: number, glide?: boolean): void;
  /** Zoom about the middle of the view. */
  zoomBy(zoom: number): void;
}

/**
 * Moving the 3D camera, except turning it (OrbitControls does that): pan holds
 * the point it started on, zoom goes to what is under the pointer and stops in
 * front of it. Listens for the wheel; pointers come from useInteraction3D.
 */
export function useCameraMoves(controlsRef: React.RefObject<OrbitControlsImpl | null>, stateRef: React.RefObject<EditorState>, groundRef: React.RefObject<number>): CameraMoves {
  const { camera, gl, scene } = useThree();
  const pending = useRef({ zoom: 0, at: new Vector3() });

  const moves = useMemo(() => {
    let held = new Vector3();
    let zooming: { x: number; y: number; time: number; at: Vector3 } | null = null;

    /** What is under a screen point: the model, else the ground, else as far as the orbit centre. */
    const pointAt = (x: number, y: number): Vector3 => {
      const target = controlsRef.current?.target ?? new Vector3();
      const hit = pickElement(x, y, gl, camera, scene);
      if (hit) return hit.point.clone();
      const { origin, direction } = rayAt(x, y, gl, camera).ray;
      const away = origin.distanceTo(target);
      const toGround = (groundRef.current - origin.y) / direction.y;
      const reach = toGround > 0 && toGround < away * 2 ? toGround : away;
      return origin.clone().addScaledVector(direction, reach);
    };
    const pan = (dx: number, dy: number) => {
      const controls = controlsRef.current;
      if (!controls || !(camera instanceof PerspectiveCamera)) return;
      const depth = Math.max(camera.near, held.clone().sub(camera.position).dot(camera.getWorldDirection(new Vector3())));
      const u = unitsPerPixel(camera.fov, depth, gl.domElement.clientHeight);
      const by = new Vector3().setFromMatrixColumn(camera.matrix, 0).multiplyScalar(-dx * u)
        .addScaledVector(new Vector3().setFromMatrixColumn(camera.matrix, 1), dy * u);
      camera.position.add(by);
      controls.target.add(by);
      controls.update();
    };
    const zoomTo = (at: Vector3, zoom: number) => {
      const controls = controlsRef.current;
      if (!controls || !(camera instanceof PerspectiveCamera)) return;
      zoomAbout(camera.position, controls.target, at, zoom, NEAR_M * unitsPerMetreOf(getProjectUnits(stateRef.current)), camera.far * 0.4);
      controls.update();
    };
    const zoomAt = (x: number, y: number, zoom: number, glide = false) => {
      const now = performance.now();
      const same = zooming && now - zooming.time < SAME_ZOOM_MS && Math.hypot(x - zooming.x, y - zooming.y) < 4;
      zooming = { x: same ? zooming!.x : x, y: same ? zooming!.y : y, time: now, at: same ? zooming!.at : pointAt(x, y) };
      if (!glide) { zoomTo(zooming.at, zoom); return; }
      pending.current.at.copy(zooming.at);
      pending.current.zoom += Math.log(zoom);
    };
    return {
      zoomTo,
      hold(x: number, y: number) { held = pointAt(x, y); },
      zoomHeld(zoom: number) { zoomTo(held, zoom); },
      drag: pan,
      zoomAt,
      zoomBy(zoom: number) {
        const r = gl.domElement.getBoundingClientRect();
        zoomAt(r.left + r.width / 2, r.top + r.height / 2, zoom, true);
      },
    };
  }, [camera, gl, scene, controlsRef, stateRef, groundRef]);

  useFrame((_, dt) => {
    const p = pending.current;
    if (p.zoom === 0) return;
    const step = Math.abs(p.zoom) < 0.002 ? p.zoom : p.zoom * (1 - Math.exp(-GLIDE * Math.min(dt, 0.1)));
    p.zoom -= step;
    moves.zoomTo(p.at, Math.exp(step));
  });

  useEffect(() => {
    const canvas = gl.domElement;
    const read = createWheelReader();
    let panned = -Infinity;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      // OrbitControls (on the parent) has its own idea of the wheel
      e.stopPropagation();
      const m = read(e);
      if ('zoom' in m) { moves.zoomAt(e.clientX, e.clientY, m.zoom, true); return; }
      if (e.timeStamp - panned > SAME_ZOOM_MS) moves.hold(e.clientX, e.clientY);
      panned = e.timeStamp;
      moves.drag(-m.dx, -m.dy);
    };
    canvas.addEventListener('wheel', onWheel, { passive: false });
    return () => canvas.removeEventListener('wheel', onWheel);
  }, [gl, moves]);

  return moves;
}
