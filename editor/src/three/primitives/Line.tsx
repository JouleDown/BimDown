import { useEffect, useMemo } from 'react';
import { useThree } from '@react-three/fiber';
import { Line2, LineGeometry, LineMaterial } from 'three-stdlib';
import type { Object3D } from 'three';

type P3 = readonly [number, number, number];

export interface LineProps {
  points: readonly P3[];
  color: string;
  /** Screen pixels. */
  lineWidth?: number;
  dashed?: boolean;
  dashSize?: number;
  gapSize?: number;
  opacity?: number;
  depthTest?: boolean;
  depthWrite?: boolean;
  renderOrder?: number;
}

/** One material per look, kept: a shader is compiled once, not for every line that comes and goes. */
const materials = new Map<string, LineMaterial>();
function materialFor(p: Omit<LineProps, 'points' | 'renderOrder'>, width: number, height: number): LineMaterial {
  const { color, lineWidth = 1, dashed = false, dashSize = 1, gapSize = 1, opacity = 1, depthTest = true, depthWrite = true } = p;
  const key = [color, lineWidth, dashed, dashSize, gapSize, opacity, depthTest, depthWrite].join();
  let m = materials.get(key);
  if (!m) {
    m = new LineMaterial({ color: color as unknown as number, linewidth: lineWidth, dashed, dashSize, gapSize, opacity, transparent: opacity < 1, depthTest, depthWrite });
    materials.set(key, m);
  }
  m.resolution.set(width, height);
  return m;
}

const noHit: Object3D['raycast'] = () => {};

/** A line as wide as asked on screen, never picked. drei's compiles its shader anew whenever its points change, which a drag does every frame. */
export function Line({ points, renderOrder = 0, ...look }: LineProps) {
  const { width, height } = useThree(s => s.size);
  const key = points.flat().join();
  const geometry = useMemo(() => {
    const g = new LineGeometry();
    g.setPositions(key.split(',').map(Number));
    return g;
  }, [key]);
  useEffect(() => () => geometry.dispose(), [geometry]);
  const material = materialFor(look, width, height);
  const line = useMemo(() => {
    const l = new Line2(geometry, material);
    if (material.dashed) l.computeLineDistances();
    l.raycast = noHit;
    return l;
  }, [geometry, material]);
  return <primitive object={line} renderOrder={renderOrder} />;
}
