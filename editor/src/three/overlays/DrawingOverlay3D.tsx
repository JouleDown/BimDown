import { useMemo } from 'react';
import { SphereGeometry, MeshBasicMaterial } from 'three';
import { Html } from '@react-three/drei';
import { Line } from '../primitives/Line.tsx';
import { useEditorState } from '../../state/EditorContext.tsx';
import { resolveLineStrokeWidth } from '../../utils/geometry.ts';
import { resolveHeight } from '../utils/elementTo3D.ts';
import { createExtrudeGeometry } from '../utils/extrudePolygon.ts';
import { formatLength, getProjectUnits } from '../../utils/units.ts';
import type { ProjectUnit } from '../../types.ts';
import type { CanonicalElement, Point } from '../../model/elements.ts';
import { toElementId } from '../../model/ids.ts';
import { metre, lengthOr } from '../../annotation/geometry.ts';

// ─── Shared geometries & materials ───────────────────────────────────────────
const SPHERE_GEO_LG = new SphereGeometry(0.15, 8, 8);
const SPHERE_GEO_MD = new SphereGeometry(0.12, 8, 8);
const SPHERE_GEO_SM = new SphereGeometry(0.1, 8, 8);
const SPHERE_GEO_XS = new SphereGeometry(0.08, 8, 8);
const DOT_MATERIAL = new MeshBasicMaterial({ color: '#4fc3f7' });
const DOT_MATERIAL_FADED = new MeshBasicMaterial({ color: '#4fc3f7', transparent: true, opacity: 0.6 });

// Preview materials: fill + wireframe overlay
const PREVIEW_FILL = new MeshBasicMaterial({ color: '#4fc3f7', transparent: true, opacity: 0.15, depthWrite: false });
const PREVIEW_WIREFRAME = new MeshBasicMaterial({ color: '#4fc3f7', transparent: true, opacity: 0.4, wireframe: true });

// Hosted element preview: always visible (no depth test) so it shows through walls
const HOSTED_PREVIEW_FILL = new MeshBasicMaterial({ color: '#4fc3f7', transparent: true, opacity: 0.25, depthWrite: false, depthTest: false });
const HOSTED_PREVIEW_WIREFRAME = new MeshBasicMaterial({ color: '#4fc3f7', transparent: true, opacity: 0.6, wireframe: true, depthWrite: false, depthTest: false });

// ─── Height fallback defaults (matching elementTo3D.ts) ─────────────────────
const DEFAULT_WALL_HEIGHT = 3.0;
const DEFAULT_COLUMN_HEIGHT = 3.0;
const DEFAULT_POINT_HEIGHT = 0.5;
const DEFAULT_SLAB_THICKNESS = 0.2;
const DEFAULT_MEP_SIZE = 0.3;

function resolveHeightFallback(tableName: string, attrs: Record<string, string>): number {
  if (['wall', 'structure_wall', 'curtain_wall'].includes(tableName)) return DEFAULT_WALL_HEIGHT * metre();
  if (['column', 'structure_column'].includes(tableName)) return DEFAULT_COLUMN_HEIGHT * metre();
  if (tableName === 'door') return parseFloat(attrs.height) || 2.1 * metre();
  if (tableName === 'window') return parseFloat(attrs.height) || 1.2 * metre();
  if (['duct', 'pipe', 'conduit', 'cable_tray', 'beam', 'brace'].includes(tableName)) return DEFAULT_MEP_SIZE * metre();
  if (['slab', 'structure_slab'].includes(tableName)) return parseFloat(attrs.thickness) || DEFAULT_SLAB_THICKNESS * metre();
  if (['equipment', 'terminal'].includes(tableName)) return DEFAULT_POINT_HEIGHT * metre();
  return DEFAULT_WALL_HEIGHT * metre();
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

function LengthLabel3D({ from, to, elevation, projectUnit }: { from: Point; to: Point; elevation: number; projectUnit: ProjectUnit }) {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const len = Math.sqrt(dx * dx + dy * dy);
  if (len < 1e-6) return null;

  const mx = (from.x + to.x) / 2;
  const my = (from.y + to.y) / 2;
  const nx = -dy / len;
  const ny = dx / len;
  const offset = 0.3 * metre();

  return (
    <Html
      position={[mx + nx * offset, elevation + 0.15 * metre(), -(my + ny * offset)]}
      style={{
        color: '#4fc3f7',
        fontSize: '11px',
        fontFamily: 'monospace',
        pointerEvents: 'none',
        whiteSpace: 'nowrap',
        userSelect: 'none',
        textShadow: '0 0 3px rgba(0,0,0,0.5)',
      }}
      center
    >
      {formatLength(len, projectUnit)}
    </Html>
  );
}

/** Convert model (x, y) to 3D position at given elevation. */
function toWorld(x: number, y: number, elev: number): [number, number, number] {
  return [x, elev + 0.05 * metre(), -y]; // slightly above floor to avoid z-fighting
}

/** 3D box preview (semi-transparent fill + wireframe outline). */
function BoxPreview({ position, rotation, args }: {
  position: [number, number, number];
  rotation: [number, number, number];
  args: [number, number, number];
}) {
  return (
    <group position={position} rotation={rotation}>
      <mesh material={PREVIEW_FILL}>
        <boxGeometry args={args} />
      </mesh>
      <mesh material={PREVIEW_WIREFRAME}>
        <boxGeometry args={args} />
      </mesh>
    </group>
  );
}

/** Hosted element preview — always renders on top of walls (no depth test). */
function HostedBoxPreview({ position, rotation, args }: {
  position: [number, number, number];
  rotation: [number, number, number];
  args: [number, number, number];
}) {
  return (
    <group position={position} rotation={rotation} renderOrder={999}>
      <mesh material={HOSTED_PREVIEW_FILL}>
        <boxGeometry args={args} />
      </mesh>
      <mesh material={HOSTED_PREVIEW_WIREFRAME}>
        <boxGeometry args={args} />
      </mesh>
    </group>
  );
}

/** What Move / Copy would leave, as boxes and outlines on the level. */
function GhostPreview({ el, elevation }: { el: CanonicalElement; elevation: number }) {
  if (el.geometry === 'polygon') {
    return <Line points={[...el.vertices, el.vertices[0]].map(p => toWorld(p.x, p.y, elevation))} color="#4fc3f7" lineWidth={2} />;
  }
  if (el.tableName === 'connector' || el.tableName === 'tag') return null;
  const height = parseFloat(el.attrs.height) || resolveHeightFallback(el.tableName, el.attrs);
  const y = elevation + (parseFloat(el.attrs.base_offset) || 0) + height / 2;
  if (el.geometry === 'point') {
    const turn = (parseFloat(el.attrs.rotation) || 0) * Math.PI / 180;
    return <BoxPreview position={[el.position.x, y, -el.position.y]} rotation={[0, turn, 0]} args={[Math.max(el.width, 0.1 * metre()), height, Math.max(el.height, 0.1 * metre())]} />;
  }
  const dx = el.end.x - el.start.x, dy = el.end.y - el.start.y;
  return (
    <BoxPreview position={[(el.start.x + el.end.x) / 2, y, -(el.start.y + el.end.y) / 2]} rotation={[0, Math.atan2(dy, dx), 0]}
      args={[Math.hypot(dx, dy), height, Math.max(el.strokeWidth, 0.1 * metre())]} />
  );
}

// ─── Main component ──────────────────────────────────────────────────────────

interface DrawingOverlay3DProps {
  elevation: number;
}

export default function DrawingOverlay3D({ elevation }: DrawingOverlay3DProps) {
  const state = useEditorState();
  const { drawingState, activeTool, drawingAttrs, drawingTarget, project } = state;
  const projectUnit = getProjectUnits(state);

  const levelElevations = useMemo(() => {
    const map = new Map<string, number>();
    if (project) for (const l of project.levels) map.set(l.id, l.elevation);
    return map;
  }, [project]);

  if (!drawingState) return null;

  const { points, cursor } = drawingState;
  const tableName = drawingTarget?.tableName ?? null;

  // ─── Rotate preview ────────────────────────────────────────────────────────
  if (activeTool === 'rotate') {
    if (points.length === 1 && cursor) {
      const center = points[0];
      const dx = cursor.x - center.x;
      const dy = cursor.y - center.y;
      const rawAngle = Math.atan2(dy, dx) * 180 / Math.PI;
      const angleDeg = Math.round(rawAngle / 15) * 15;
      const rad = angleDeg * Math.PI / 180;
      const r = 0.8 * metre();
      const ex = center.x + r * Math.cos(rad);
      const ey = center.y + r * Math.sin(rad);
      return (
        <group>
          {/* Guide circle */}
          <Line
            points={Array.from({ length: 49 }, (_, i) => {
              const a = (i / 48) * Math.PI * 2;
              return [center.x + r * Math.cos(a), elevation + 0.05 * metre(), -(center.y + r * Math.sin(a))] as [number, number, number];
            })}
            color="#4fc3f7" lineWidth={1} opacity={0.4}
          />
          {/* Angle line */}
          <Line
            points={[
              [center.x, elevation + 0.05 * metre(), -center.y],
              [ex, elevation + 0.05 * metre(), -ey],
            ]}
            color="#4fc3f7" lineWidth={2}
          />
          {/* Center dot */}
          <mesh scale={metre()} position={[center.x, elevation + 0.05 * metre(), -center.y]} geometry={SPHERE_GEO_SM} material={DOT_MATERIAL} />
          {/* Endpoint dot */}
          <mesh scale={metre()} position={[ex, elevation + 0.05 * metre(), -ey]} geometry={SPHERE_GEO_SM} material={DOT_MATERIAL_FADED} />
          {/* Angle label */}
          <Html position={[center.x, elevation + 0.5 * metre(), -center.y]} center style={{ pointerEvents: 'none' }}>
            <span style={{ color: '#4fc3f7', fontSize: 12, fontFamily: 'monospace', whiteSpace: 'nowrap' }}>{angleDeg}°</span>
          </Html>
        </group>
      );
    }
    return null;
  }

  // ─── Move / copy ───────────────────────────────────────────────────────────
  if (activeTool === 'relocate') {
    return <group>{drawingState.modify?.preview?.map(el => <GhostPreview key={el.id} el={el} elevation={elevation} />)}</group>;
  }

  // ─── Hosted element preview (draw_hosted, relocate_hosted) ─────────────────
  if (activeTool === 'draw_hosted' || activeTool === 'relocate_hosted') {
    const moved = activeTool === 'relocate_hosted' ? state.document?.elements.get(toElementId([...state.selectedIds][0] ?? '')) : undefined;
    const hostedTable = moved?.tableName ?? tableName;
    const hostedAttrs = moved?.attrs ?? drawingAttrs;
    if (points.length === 1 && cursor) {
      const dx = cursor.x - points[0].x;
      const dy = cursor.y - points[0].y;
      const length = Math.sqrt(dx * dx + dy * dy);
      const fallbackH = hostedTable ? resolveHeightFallback(hostedTable, hostedAttrs) : DEFAULT_WALL_HEIGHT * metre();
      const height = parseFloat(hostedAttrs.height) || fallbackH;
      const hostedBaseOffset = drawingState.baseOffset ?? 0;
      const baseY = elevation + hostedBaseOffset;
      const cx = (points[0].x + cursor.x) / 2;
      const cz = -(points[0].y + cursor.y) / 2;
      const cy = baseY + height / 2;
      const rotY = Math.atan2(dy, dx);
      const thickness = 0.15 * metre(); // visual thickness for preview

      return (
        <group>
          {length > 0.001 * metre() && (
            <HostedBoxPreview
              position={[cx, cy, cz]}
              rotation={[0, rotY, 0]}
              args={[length, height, thickness]}
            />
          )}
          <mesh scale={metre()} position={toWorld(points[0].x, points[0].y, elevation)} geometry={SPHERE_GEO_SM} material={DOT_MATERIAL} />
          <mesh scale={metre()} position={toWorld(cursor.x, cursor.y, elevation)} geometry={SPHERE_GEO_SM} material={DOT_MATERIAL} />
        </group>
      );
    }

    // No wall snap yet — show cursor dot
    if (points.length === 0 && cursor) {
      return (
        <group>
          <mesh scale={metre()} position={toWorld(cursor.x, cursor.y, elevation)} geometry={SPHERE_GEO_SM} material={DOT_MATERIAL_FADED} />
        </group>
      );
    }

    return null;
  }

  // ─── Line preview (draw_line) ──────────────────────────────────────────────
  if (activeTool === 'draw_line') {
    if (points.length === 1 && cursor) {
      const thickness = tableName ? (resolveLineStrokeWidth(tableName, drawingAttrs) ?? 0) : 0;

      // Compute 3D box preview params
      const dx = cursor.x - points[0].x;
      const dy = cursor.y - points[0].y;
      const length = Math.sqrt(dx * dx + dy * dy);
      const fallbackH = tableName ? resolveHeightFallback(tableName, drawingAttrs) : DEFAULT_WALL_HEIGHT * metre();
      const { height, baseOffset } = resolveHeight(drawingAttrs, elevation, levelElevations, fallbackH);
      const baseY = elevation + baseOffset;
      const cx = (points[0].x + cursor.x) / 2;
      const cz = -(points[0].y + cursor.y) / 2;
      const cy = baseY + height / 2;
      const rotY = Math.atan2(dy, dx);

      return (
        <group>
          {/* 3D volume preview */}
          {length > 0.001 * metre() && thickness > 0 && (
            <BoxPreview
              position={[cx, cy, cz]}
              rotation={[0, rotY, 0]}
              args={[length, height, thickness]}
            />
          )}
          {/* Center line (dashed) */}
          <Line
            points={[toWorld(points[0].x, points[0].y, elevation), toWorld(cursor.x, cursor.y, elevation)]}
            color="#4fc3f7"
            lineWidth={2}
            dashed
            dashSize={0.3 * metre()}
            gapSize={0.15 * metre()}
          />
          {/* Start dot */}
          <mesh scale={metre()} position={toWorld(points[0].x, points[0].y, elevation)} geometry={SPHERE_GEO_LG} material={DOT_MATERIAL} />
          {/* Cursor dot */}
          <mesh scale={metre()} position={toWorld(cursor.x, cursor.y, elevation)} geometry={SPHERE_GEO_SM} material={DOT_MATERIAL_FADED} />
          <LengthLabel3D from={points[0]} to={cursor} elevation={elevation} projectUnit={projectUnit} />
        </group>
      );
    }

    return null;
  }

  // ─── Point preview (draw_point) ────────────────────────────────────────────
  if (activeTool === 'draw_point') {
    if (cursor) {
      const w = lengthOr(drawingAttrs.size_x, 0.3);
      const d = lengthOr(drawingAttrs.size_y, 0.3);
      const fallbackH = tableName ? resolveHeightFallback(tableName, drawingAttrs) : DEFAULT_POINT_HEIGHT * metre();
      const { height, baseOffset } = resolveHeight(drawingAttrs, elevation, levelElevations, fallbackH);
      const baseY = elevation + baseOffset;
      const cy = baseY + height / 2;

      return (
        <group>
          {/* 3D volume preview */}
          <BoxPreview
            position={[cursor.x, cy, -cursor.y]}
            rotation={[0, 0, 0]}
            args={[w, height, d]}
          />
          {/* Crosshair lines on floor */}
          <Line
            points={[
              [cursor.x - w, elevation + 0.05 * metre(), -cursor.y],
              [cursor.x + w, elevation + 0.05 * metre(), -cursor.y],
            ]}
            color="#4fc3f7"
            lineWidth={1}
            opacity={0.5}
          />
          <Line
            points={[
              [cursor.x, elevation + 0.05 * metre(), -cursor.y - d],
              [cursor.x, elevation + 0.05 * metre(), -cursor.y + d],
            ]}
            color="#4fc3f7"
            lineWidth={1}
            opacity={0.5}
          />
        </group>
      );
    }
    return null;
  }

  // ─── Polygon preview (draw_polygon) ────────────────────────────────────────
  if (activeTool === 'draw_polygon') {
    if (points.length === 0 && !cursor) return null;

    const allPts = cursor ? [...points, cursor] : points;

    // Compute extrusion parameters for 3D preview
    const fallbackH = tableName ? resolveHeightFallback(tableName, drawingAttrs) : DEFAULT_SLAB_THICKNESS * metre();
    const baseOffset = parseFloat(drawingAttrs.base_offset) || 0;
    let baseY = elevation + baseOffset;
    let extrudeHeight = fallbackH;
    if (['slab', 'structure_slab', 'foundation'].includes(tableName ?? '')) {
      // Top-anchored: level + base_offset is the top face, body hangs down.
      extrudeHeight = parseFloat(drawingAttrs.thickness)
        || (tableName === 'foundation' ? 0.4 * metre() : DEFAULT_SLAB_THICKNESS * metre());
      baseY -= extrudeHeight;
    } else {
      const resolved = resolveHeight(drawingAttrs, elevation, levelElevations, fallbackH);
      extrudeHeight = resolved.height;
    }

    return (
      <group>
        {/* 3D extrusion preview (when ≥ 3 vertices) */}
        {allPts.length >= 3 && (
          <ExtrudePreview vertices={allPts} baseY={baseY} height={extrudeHeight} />
        )}
        {/* Lines between placed points */}
        {points.map((p, i) => {
          const next = i < points.length - 1 ? points[i + 1] : cursor;
          if (!next) return null;
          return (
            <Line
              key={i}
              points={[toWorld(p.x, p.y, elevation), toWorld(next.x, next.y, elevation)]}
              color="#4fc3f7"
              lineWidth={2}
            />
          );
        })}
        {/* Closing line preview */}
        {cursor && points.length >= 2 && (
          <Line
            points={[
              toWorld(allPts[allPts.length - 1].x, allPts[allPts.length - 1].y, elevation),
              toWorld(points[0].x, points[0].y, elevation),
            ]}
            color="#4fc3f7"
            lineWidth={1}
            dashed
            dashSize={0.2 * metre()}
            gapSize={0.15 * metre()}
            opacity={0.5}
          />
        )}
        {/* Vertex dots */}
        {points.map((p, i) => (
          <mesh key={i} scale={metre()} position={toWorld(p.x, p.y, elevation)} geometry={SPHERE_GEO_MD} material={DOT_MATERIAL} />
        ))}
        {/* Cursor dot */}
        {cursor && (
          <mesh scale={metre()} position={toWorld(cursor.x, cursor.y, elevation)} geometry={SPHERE_GEO_XS} material={DOT_MATERIAL_FADED} />
        )}
      </group>
    );
  }

  return null;
}

/** Polygon extrusion preview using createExtrudeGeometry. */
function ExtrudePreview({ vertices, baseY, height }: { vertices: Point[]; baseY: number; height: number }) {
  const geometry = useMemo(
    () => createExtrudeGeometry({ kind: 'extrude', vertices, baseY, height }),
    [vertices, baseY, height],
  );

  if (!geometry) return null;

  return (
    <>
      <mesh geometry={geometry} material={PREVIEW_FILL} />
      <mesh geometry={geometry} material={PREVIEW_WIREFRAME} />
    </>
  );
}
