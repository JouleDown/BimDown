import { memo, useLayoutEffect, useMemo, useRef, type ReactNode } from 'react';
import { Color, type Group, type Material, type Mesh, type MeshPhysicalMaterial, type MeshStandardMaterial } from 'three';
import type { CanonicalElement } from '../../model/elements.ts';
import { getElementModule } from '../../elements/registry.ts';
import type { GeometryContext } from '../../elements/archetypes.ts';
import { sameData } from '../../utils/sameData.ts';

interface ElementNode3DProps {
  element: CanonicalElement;
  ctx: GeometryContext;
}

/** What an element was last drawn from. */
const lastFacts = new WeakMap<CanonicalElement, unknown>();

/**
 * The element's geometry facts, the same object while they say the same. A
 * context is new whenever anything on the floor changes; what is drawn from
 * the facts (cutting a wall's openings above all) is only drawn again for the
 * elements the change reached.
 */
function factsOf(element: CanonicalElement, ctx: GeometryContext): unknown {
  const facts = getElementModule(element.tableName)?.geometry(element, ctx) ?? null;
  const last = lastFacts.get(element);
  if (last !== undefined && sameData(last, facts)) return last;
  lastFacts.set(element, facts);
  return facts;
}

/**
 * V2 3D renderer for one element. Resolves module by table name, runs geometry,
 * and emits draw3D in its plain (unselected) state. Memoized on its facts,
 * so selection and hover never rebuild it: those are drawn on top by
 * `ElementHighlight3D` (the plain meshes usually end up merged into a floor
 * batch, see three/staticBatch.ts).
 */
export const ElementNode3D = memo(function ElementNode3D({ element, ctx }: ElementNode3DProps) {
  const facts = useMemo(() => factsOf(element, ctx), [element, ctx]);
  return useDrawn(element, facts, ctx.levelElevation, false);
});

function useDrawn(element: CanonicalElement, facts: unknown, levelElevation: number, selected: boolean): ReactNode {
  return useMemo(() => {
    const mod = getElementModule(element.tableName);
    if (!mod || facts === null) return null;
    return <>{mod.draw3D(facts, { elementId: element.id, selected, hovered: false, levelElevation })}</>;
  }, [element.tableName, element.id, facts, levelElevation, selected]);
}

interface ElementHighlight3DProps extends ElementNode3DProps {
  /** `plain`: as in the batch it was taken out of. */
  look: 'selected' | 'hovered' | 'plain';
}

/** Overlay materials: same look (a hovered element's a little brighter), pulled
 *  towards the camera in the depth test so they win over the identical plain
 *  geometry underneath. Shared by everything that looks the same and kept, so
 *  a click never waits for a shader. */
const overlayMaterials = new Map<string, Material>();
export function overlayMaterial(mat: Material, look: 'selected' | 'hovered'): Material {
  if (mat.userData.overlay) return mat;
  const m = mat as MeshPhysicalMaterial;
  // A textured material is one of the shared ones (bimMaterials); the highlight colours are made per element
  const key = `${look}|${m.map ? m.uuid : [m.type, m.color?.getHex(), m.emissive?.getHex(), m.opacity, m.transparent, m.side, m.roughness, m.metalness, m.transmission, m.vertexColors].join()}`;
  let clone = overlayMaterials.get(key);
  if (!clone) {
    clone = mat.clone();
    clone.polygonOffset = true;
    clone.polygonOffsetFactor = -2;
    clone.polygonOffsetUnits = -2;
    clone.userData = { ...clone.userData, overlay: true };
    if (look === 'hovered' && 'emissive' in clone) {
      (clone as MeshStandardMaterial).emissive = new Color('#06b6d4');
      (clone as MeshStandardMaterial).emissiveIntensity = 0.2;
    }
    overlayMaterials.set(key, clone);
  }
  return clone;
}

/** The selected / hovered rendering of one element, drawn over its plain meshes. */
export const ElementHighlight3D = memo(function ElementHighlight3D({ element, ctx, look }: ElementHighlight3DProps) {
  const ref = useRef<Group>(null);
  const facts = useMemo(() => factsOf(element, ctx), [element, ctx]);
  const out = useDrawn(element, facts, ctx.levelElevation, look === 'selected');

  useLayoutEffect(() => {
    if (look === 'plain') return;
    ref.current?.traverse(o => {
      const mesh = o as Mesh;
      if (!mesh.isMesh) return;
      if (Array.isArray(mesh.material)) mesh.material = mesh.material.map(m => overlayMaterial(m, look));
      else if (mesh.material) mesh.material = overlayMaterial(mesh.material, look);
    });
  });

  return <group ref={ref} userData={{ elementId: element.id }}>{out}</group>;
});
