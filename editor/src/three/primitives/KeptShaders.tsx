import { useMemo } from 'react';
import { BufferAttribute, BufferGeometry, MeshBasicMaterial, MeshStandardMaterial } from 'three';
import { overlayMaterial } from '../../adapters/r3f/ElementNode3D.tsx';
import { Line } from './Line.tsx';

const NOWHERE = [[0, 0, 0], [0, 0, 0]] as const;

/**
 * Draws nothing, with the looks of a selection, its handles and the snap
 * guides: their shaders are ready with the model, and stay while none is
 * shown. Compiling them took the first click a quarter of a second.
 */
export default function KeptShaders() {
  const { geometry, materials } = useMemo(() => {
    const g = new BufferGeometry();
    for (const name of ['position', 'normal']) g.setAttribute(name, new BufferAttribute(new Float32Array(9), 3));
    g.setAttribute('uv', new BufferAttribute(new Float32Array(6), 2));
    return {
      geometry: g,
      materials: [
        overlayMaterial(new MeshStandardMaterial({ color: '#06b6d4' }), 'selected'),
        overlayMaterial(new MeshStandardMaterial({ color: '#06b6d4', transparent: true, opacity: 0.4 }), 'selected'),
        new MeshBasicMaterial({ transparent: true }), new MeshBasicMaterial(),
      ],
    };
  }, []);
  return (
    <group>
      {materials.map((m, i) => <mesh key={i} geometry={geometry} material={m} receiveShadow frustumCulled={false} raycast={() => null} />)}
      <Line points={NOWHERE} color="#000" />
      <Line points={NOWHERE} color="#000" dashed />
    </group>
  );
}
