import { viewReaders } from '../state/keptView.ts';
import { metre } from '../annotation/geometry.ts';
import { useRef, useEffect, useMemo, useCallback, useState, Suspense } from 'react';
import { getProjectUnits, unitsPerMetreOf } from '../utils/units.ts';
import { OrbitControls, Environment } from '@react-three/drei';
import { EffectComposer, N8AO } from '@react-three/postprocessing';
import { useThree } from '@react-three/fiber';
import FloorGroup from './FloorGroup.tsx';
import { useEditorState, useCoreEditorState } from '../state/EditorContext.tsx';
import type { EditorState } from '../state/editorTypes.ts';
import { idOnLevel } from '../model/ids.ts';
import { computeBounds } from '../model/elements.ts';
import { elementOf } from '../model/globalHosts.ts';
import { sameData } from '../utils/sameData.ts';
import { useCameraMoves } from './hooks/useCameraMoves.ts';
import { useToken } from '../hooks/useToken.ts';
import { groundUnder, type Ground } from './ground.ts';
import { useToolContext3D } from './hooks/useToolContext3D.ts';
import { useInteraction3D } from './hooks/useInteraction3D.ts';
import DrawingOverlay3D from './overlays/DrawingOverlay3D.tsx';
import SnapOverlay3D from './overlays/SnapOverlay3D.tsx';
import ResizeHandles3D from './overlays/ResizeHandles3D.tsx';
import Grids3D from './overlays/Grids3D.tsx';
import type { OrbitControls as OrbitControlsImpl } from 'three-stdlib';
import { MOUSE, DirectionalLight, Vector3, Plane, PerspectiveCamera, type Group } from 'three';
import { visibleBox, fitCameraToBox, freeView, type Box3D, type Vec3 } from './cameraFit.ts';
import { ROOM_3D_EVENT, measureOverlayInsets } from '../utils/fitView.ts';
import { SectionBoxController, type SectionBoxBridge } from './SectionBox.tsx';
import KeptShaders from './primitives/KeptShaders.tsx';
import SectionCaps from './SectionCaps.tsx';
import { sectionBoxPlanes, toWorldPlane } from '../views/viewGeometry.ts';
import type { SectionBoxBounds } from '../views/viewTypes.ts';

/** Left drag and one finger turn the view; everything else that moves it is in useCameraMoves. */
function ViewControls3D({ controlsRef }: { controlsRef: React.RefObject<OrbitControlsImpl | null> }) {
  return (
    <OrbitControls
      ref={controlsRef}
      makeDefault
      enableDamping
      dampingFactor={0.1}
      enablePan={false}
      enableZoom={false}
      mouseButtons={{ LEFT: MOUSE.ROTATE }}
    />
  );
}

/** Where the 3D camera was when the view was left (2D), and in which model (none: whichever opens). */
export interface View3D { model?: string; position: Vec3; target: Vec3; shift?: { x: number; y: number } }

/**
 * Frames the model: orbit target at the centre of the rendered floors, camera
 * far enough back that every corner is in view. Runs once per opened project
 * (an empty project is framed as soon as it gets content, e.g. the AI's first
 * build) and on the toolbar's zoom-to-fit (`zoom-to-fit-3d` window event).
 * Back from the plan, the view is as it was left.
 */
function CameraFit({ modelRef, memory }: { modelRef: React.RefObject<Group | null>; memory?: React.RefObject<View3D | null> }) {
  const state = useEditorState();
  const stateRef = useRef(state);
  stateRef.current = state;
  const { project, modelName, floor3DMode, currentLevel, views } = state;
  const sectionBoxRef = useRef(views.sectionBox.enabled ? views.sectionBox.bounds : null);
  sectionBoxRef.current = views.sectionBox.enabled ? views.sectionBox.bounds : null;
  const camera = useThree(s => s.camera);
  const width = useThree(s => s.size.width);
  const height = useThree(s => s.size.height);
  const canvas = useThree(s => s.gl.domElement);
  const controls = useThree(s => s.controls) as OrbitControlsImpl | null;
  /** Where the picture's middle is, set by a fit: a panel that opens later moves nothing. */
  const shift = useRef({ x: 0, y: 0 });
  const fittedFor = useRef<string | null>(null);

  /** `only`: this box instead of the model, from where the camera looks now. */
  const fit = useCallback((only?: Box3D): boolean => {
    if (!project || !modelRef.current || !controls || !(camera instanceof PerspectiveCamera) || width === 0 || height === 0) return false;
    // With the section box on, frame the box rather than the whole model.
    const sb = sectionBoxRef.current;
    const box = only ?? (sb ? { min: [sb.minX, sb.minZ, -sb.maxY] as Vec3, max: [sb.maxX, sb.maxZ, -sb.minY] as Vec3 } : visibleBox(modelRef.current));
    if (!box) return false;
    const free = freeView(camera.fov, { w: width, h: height }, measureOverlayInsets(canvas));
    const { target, position, distance } = fitCameraToBox(box, free.fov, free.aspect, only && camera.position.clone().sub(controls.target).toArray() as Vec3 | undefined, only && 2);
    controls.target.set(...target);
    camera.position.set(...position);
    camera.far = Math.max(camera.far, distance * 10);
    shift.current = { x: free.x, y: free.y };
    camera.setViewOffset(width, height, free.x, free.y, width, height);
    controls.update();
    return true;
  // project/floor mode/level: re-measure after the model or the visible floors change
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project, floor3DMode, currentLevel, modelRef, controls, camera, canvas, width, height]);

  useEffect(() => {
    if (fittedFor.current === modelName) return;
    const left = memory?.current;
    if (left && (left.model === undefined || left.model === modelName) && controls) {
      controls.target.set(...left.target);
      camera.position.set(...left.position);
      if (left.shift) shift.current = left.shift;
      controls.update();
      fittedFor.current = modelName;
    } else if (fit()) fittedFor.current = modelName;
  }, [fit, modelName, memory, controls, camera]);

  useEffect(() => {
    const read = (): View3D | null => (controls && fittedFor.current
      ? { model: fittedFor.current, position: camera.position.toArray(), target: controls.target.toArray(), shift: shift.current } : null);
    viewReaders.camera = read;
    return () => {
      if (viewReaders.camera === read) viewReaders.camera = undefined;
      if (memory) memory.current = read() ?? memory.current;
    };
  }, [memory, controls, camera]);

  // The canvas changes size, or the 3D view comes back: the shift stays the same number of px
  useEffect(() => {
    const { x, y } = shift.current;
    if (camera instanceof PerspectiveCamera && width && height && (x || y)) camera.setViewOffset(width, height, x, y, width, height);
  }, [controls, camera, width, height]);

  useEffect(() => {
    const onRoom = () => {
      if (!(camera instanceof PerspectiveCamera) || !width || !height) return;
      const { x, y } = freeView(camera.fov, { w: width, h: height }, measureOverlayInsets(canvas));
      shift.current = { x, y };
      camera.setViewOffset(width, height, x, y, width, height);
    };
    window.addEventListener(ROOM_3D_EVENT, onRoom);
    return () => window.removeEventListener(ROOM_3D_EVENT, onRoom);
  }, [camera, canvas, width, height]);

  useEffect(() => {
    const onFit = () => { fit(); };
    const events = ['zoom-to-fit-3d', 'bimdown:zoom-fit']; // the button, the ZF shortcut
    const onSelection = () => { const box = selectionBox(stateRef.current); if (box) fit(box); };
    for (const name of events) window.addEventListener(name, onFit);
    window.addEventListener('zoom-to-selection-3d', onSelection);
    return () => {
      for (const name of events) window.removeEventListener(name, onFit);
      window.removeEventListener('zoom-to-selection-3d', onSelection);
    };
  }, [fit]);

  return null;
}

/** The selection's place in the scene: its plan extent, a storey high from the level it is on. */
function selectionBox({ document, project, selectedIds, currentLevel }: EditorState): Box3D | null {
  const b = computeBounds([...selectedIds].flatMap(id => elementOf(id, document, project) ?? []));
  if (!b || !project) return null;
  const heights = project.levels.map(l => l.elevation).sort((a, c) => a - c);
  const from = project.levels.find(l => l.id === currentLevel)?.elevation ?? 0;
  const to = heights.find(h => h > from + 1e-6) ?? from + 3 * unitsPerMetreOf(getProjectUnits({ project }));
  return { min: [b.x, from, -b.y - b.h], max: [b.x + b.w, to, -b.y] };
}

/** Makes the shadow-casting light follow the orbit target so shadows always cover the visible area. */
function ShadowLight({ castShadow = true, upm }: { castShadow?: boolean; upm: number }) {
  const lightRef = useRef<DirectionalLight>(null);
  const controls = useThree(s => s.controls) as OrbitControlsImpl | null;

  useEffect(() => {
    if (!lightRef.current || !controls) return;
    const light = lightRef.current;

    const update = () => {
      const target = (controls as any).target as Vector3;
      light.position.set(target.x + 60 * upm, target.y + 100 * upm, target.z + 40 * upm);
      light.target.position.copy(target);
      light.target.updateMatrixWorld();
    };

    update();
    controls.addEventListener('change', update);
    return () => controls.removeEventListener('change', update);
  }, [controls, upm]);

  return (
    <directionalLight
      key={upm}
      ref={lightRef}
      intensity={2.0}
      castShadow={castShadow}
      shadow-mapSize={[1024, 1024]}
      shadow-bias={-0.0002}
      shadow-radius={8}
      shadow-camera-left={-60 * upm}
      shadow-camera-right={60 * upm}
      shadow-camera-top={60 * upm}
      shadow-camera-bottom={-60 * upm}
      shadow-camera-near={10 * upm}
      shadow-camera-far={300 * upm}
    />
  );
}

/** Elevation range [bottom, top] shown in single-floor modes, or null for all floors. */
function useFloorZRange(): [number, number] | null {
  const { currentLevel, floor3DMode, project } = useEditorState();
  return useMemo(() => {
    if (floor3DMode === 'all' || !project) return null;
    const sorted = [...project.levels].sort((a, b) => a.elevation - b.elevation);
    const idx = sorted.findIndex(l => l.id === currentLevel);
    if (idx < 0) return null;
    const bottomIdx = floor3DMode === 'current+below' && idx > 0 ? idx - 1 : idx;
    const bottomElev = sorted[bottomIdx].elevation - 0.5 * metre(); // margin below to avoid z-fighting
    const topElev = (idx < sorted.length - 1
      ? sorted[idx + 1].elevation
      : sorted[idx].elevation + 10 * metre()) + 0.01 * metre(); // margin above to avoid z-fighting with slab tops
    return [bottomElev, topElev];
  }, [currentLevel, floor3DMode, project]);
}

/**
 * Renderer clipping planes: the section box when it is on, otherwise two
 * horizontal planes trimming cross-floor elements to the visible floor range.
 */
function ClippingController({ zRange, bridge }: { zRange: [number, number] | null; bridge: SectionBoxBridge }) {
  const { views } = useEditorState();
  const gl = useThree(s => s.gl);
  const invalidate = useThree(s => s.invalidate);
  const { enabled, bounds } = views.sectionBox;

  useEffect(() => {
    gl.localClippingEnabled = true;

    if (enabled && bounds) {
      const planes = sectionBoxPlanes(bounds).map(() => new Plane());
      const apply = (b: SectionBoxBounds) => {
        sectionBoxPlanes(b).forEach((p, i) => {
          const w = toWorldPlane(p);
          planes[i].normal.set(...w.normal);
          planes[i].constant = w.constant;
        });
        invalidate();
      };
      apply(bounds);
      gl.clippingPlanes = planes;
      bridge.applyLive = apply;
      return () => { gl.clippingPlanes = []; bridge.applyLive = null; };
    }

    if (!zRange || !zRange.every(Number.isFinite)) { gl.clippingPlanes = []; return; }
    gl.clippingPlanes = [
      new Plane(new Vector3(0, 1, 0), -zRange[0]),
      new Plane(new Vector3(0, -1, 0), zRange[1]),
    ];

    return () => { gl.clippingPlanes = []; };
  }, [zRange, enabled, bounds, gl, bridge, invalidate]);

  return null;
}

/** Resolve current floor elevation from project levels. */
function useFloorElevation(): number {
  const { project, currentLevel } = useEditorState();
  return useMemo(() => {
    if (!project) return 0;
    for (const l of project.levels) {
      if (l.id === currentLevel) return l.elevation;
    }
    return 0;
  }, [project, currentLevel]);
}

function InteractionLayer({ controlsRef, stateRef, groundRef, onMenu }: {
  controlsRef: React.RefObject<OrbitControlsImpl | null>;
  stateRef: React.RefObject<EditorState>;
  /** Height of the ground, where the camera goes when it aims beside the model. */
  groundRef: React.RefObject<number>;
  onMenu: Parameters<typeof useInteraction3D>[0]['onMenu'];
}) {
  const elevation = useFloorElevation();
  const { toolCtx, hitElementIdRef, activeSnap, resizeDraggingRef, dragHeightRef } = useToolContext3D(elevation, stateRef);
  const moves = useCameraMoves(controlsRef, stateRef, groundRef);

  useInteraction3D({ toolCtx, hitElementIdRef, controlsRef, resizeDraggingRef, dragHeightRef, moves, onMenu });

  const state = useEditorState();
  const selectedElement = useMemo(() => {
    if (state.selectedIds.size !== 1 || !state.document) return null;
    const sid = state.selectedIds.values().next().value!;
    return state.document.elements.get(idOnLevel(sid, state.document.levelId)) ?? null;
  }, [state.selectedIds, state.document, state.documentVersion]);

  return (
    <>
      <DrawingOverlay3D elevation={elevation} />
      <SnapOverlay3D snap={activeSnap} elevation={elevation} drawing={!!state.drawingState?.points.length && (state.activeTool === 'draw_line' || state.activeTool === 'relocate')} />
      {selectedElement && (state.activeTool === 'select' || state.activeTool === 'orbit') && (
        <ResizeHandles3D
          element={selectedElement}
          elevation={elevation}
          screenToSvg={toolCtx.screenToSvg}
          resizeDraggingRef={resizeDraggingRef}
          controlsRef={controlsRef}
        />
      )}
    </>
  );
}

export default function SceneContent({ sectionBox, stateRef, view, onMenu }: {
  sectionBox: SectionBoxBridge;
  stateRef: React.RefObject<EditorState>;
  view?: React.RefObject<View3D | null>;
  onMenu: Parameters<typeof useInteraction3D>[0]['onMenu'];
}) {
  const controlsRef = useRef<OrbitControlsImpl>(null);
  const modelRef = useRef<Group>(null);
  const zRange = useFloorZRange();
  // Section box: clipped solids get filled cut faces; shadows are off because
  // renderer planes don't clip the shadow pass (a removed roof would still shade).
  const state = useCoreEditorState();
  const { enabled: boxOn, bounds: boxBounds } = state.views.sectionBox;
  const upm = unitsPerMetreOf(getProjectUnits(state));
  const ground = useGround(modelRef, zRange, upm);
  const groundRef = useRef(0);
  groundRef.current = ground?.y ?? 0;
  // A drag in progress is not cut (and capped) at every step
  const settledDoc = useRef(state.document);
  if (!state.preview) settledDoc.current = state.document;
  const capPlanes = useMemo(() => (boxOn && boxBounds ? sectionBoxPlanes(boxBounds).map(p => {
    const w = toWorldPlane(p);
    return new Plane(new Vector3(...w.normal), w.constant);
  }) : []), [boxOn, boxBounds]);

  return (
    <>
      {/* HDR environment map for PBR metal reflections (local file, CC0 license) */}
      <Suspense fallback={null}>
        <Environment files="/env.hdr" background={false} environmentIntensity={0.4} />
      </Suspense>

      {/* Low ambient for shadow contrast */}
      <ambientLight intensity={0.25} />

      {/* Key light: follows camera target, casts shadows */}
      <ShadowLight castShadow={!boxOn} upm={upm} />

      {/* Fill lights for depth */}
      <directionalLight position={[-40, 60, -30]} intensity={0.4} color="#c4d4e8" />
      <directionalLight position={[0, -10, 50]} intensity={0.15} color="#e8e0d4" />
      <hemisphereLight args={['#dce8f5', '#8090a0', 0.4]} />

      <ViewControls3D controlsRef={controlsRef} />
      <CameraFit modelRef={modelRef} memory={view} />

      <KeptShaders />
      <group ref={modelRef}>
        <FloorGroup />
      </group>

      <ClippingController zRange={zRange} bridge={sectionBox} />
      <SectionCaps rootRef={modelRef} planes={capPlanes} color="#4b5563" isHidden={() => sectionBox.dragging}
        deps={[state.project, settledDoc.current, state.documentVersion, state.visibleLayers, state.activeDiscipline, state.showArchContext, state.floor3DMode, state.currentLevel]} />
      <SectionBoxController modelRef={modelRef} bridge={sectionBox} zRange={zRange} />

      {/* Grid axes on the ground (view option) */}
      <Grids3D y={(ground?.y ?? 0) + 0.01 * upm} />

      {/* 3D editing interaction + overlays */}
      <InteractionLayer stateRef={stateRef} controlsRef={controlsRef} groundRef={groundRef} onMenu={onMenu} />

      {/* Screen-space ambient occlusion for depth/contact shadows */}
      <EffectComposer>
        <N8AO aoRadius={upm} intensity={1} distanceFalloff={0.5 * upm} halfRes />
      </EffectComposer>

      {ground && <GroundPlane ground={ground} />}
    </>
  );
}

/** The ground under what is shown. Picking an element of another level moves nothing: only the model and the floors shown count. */
function useGround(modelRef: React.RefObject<Group | null>, zRange: [number, number] | null, upm: number): Ground | null {
  const { project, document, preview, visibleLayers, activeDiscipline, floor3DMode } = useEditorState();
  const [ground, setGround] = useState<Ground | null>(null);
  const dragging = !!preview;
  const bottom = zRange?.[0] ?? null;
  useEffect(() => {
    if (dragging || !modelRef.current) return;
    const next = groundUnder(modelRef.current, upm, bottom);
    setGround(was => (was && sameData(was, next) ? was : next));
  }, [modelRef, project, document, dragging, visibleLayers, activeDiscipline, floor3DMode, bottom, upm]);
  return ground;
}

/** Ground grid + the plane the shadows fall on. */
function GroundPlane({ ground: { x, y, z, size, cell } }: { ground: Ground }) {
  const color = useToken('--plan-ground', '#d3d8df');
  return (
    <group position={[x, y, z]}>
      <gridHelper args={[size, size / cell, color, color]} raycast={() => null} />
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -cell / 40, 0]} receiveShadow raycast={() => null}>
        <planeGeometry args={[size * 3, size * 3]} />
        <shadowMaterial opacity={0.2} depthWrite={false} />
      </mesh>
    </group>
  );
}
