import { describe, expect, it } from 'vitest';
import { Box3, Vector3, type BufferGeometry } from 'three';
import { buildStraightWallSolid } from './wallSolid.ts';
import { extrudeWallWithCsg, type LineWallFacts, type WallOpening } from '../../elements/_lineWallShared.tsx';
import type { Point } from '../../model/elements.ts';

/** Signed volume of a closed triangle mesh (divergence theorem). */
function volume(geo: BufferGeometry): number {
  const pos = geo.attributes.position;
  const idx = geo.index;
  const n = idx ? idx.count : pos.count;
  const a = new Vector3(), b = new Vector3(), c = new Vector3();
  let v = 0;
  for (let i = 0; i < n; i += 3) {
    a.fromBufferAttribute(pos, idx ? idx.getX(i) : i);
    b.fromBufferAttribute(pos, idx ? idx.getX(i + 1) : i + 1);
    c.fromBufferAttribute(pos, idx ? idx.getX(i + 2) : i + 2);
    v += a.dot(b.clone().cross(c)) / 6;
  }
  return v;
}

/** Triangles as vertex keys. */
function triangles(geo: BufferGeometry): string[][] {
  const p = geo.attributes.position;
  const key = (i: number) => [p.getX(i), p.getY(i), p.getZ(i)].map(v => (Math.round(v * 1e4) / 1e4 + 0).toFixed(4)).join(',');
  return Array.from({ length: p.count / 3 }, (_, t) => [key(t * 3), key(t * 3 + 1), key(t * 3 + 2)]);
}

/** Triangle sides without a partner running the other way: a gap or a T-junction. */
function openEdges(geo: BufferGeometry): string[] {
  const n = new Map<string, number>();
  for (const t of triangles(geo)) for (let i = 0; i < 3; i++) {
    const a = t[i], b = t[(i + 1) % 3];
    const [k, d] = a < b ? [`${a} ${b}`, 1] : [`${b} ${a}`, -1];
    n.set(k, (n.get(k) ?? 0) + d);
  }
  return [...n].filter(([, d]) => d !== 0).map(([k]) => k);
}

/** Vertices lying inside another triangle's side: that side can leave hairline cracks. */
function tJunctions(geo: BufferGeometry): number {
  const tris = triangles(geo).map(t => t.map(k => new Vector3(...k.split(',').map(Number) as [number, number, number])));
  const pts = [...new Map(tris.flat().map(v => [v.toArray().join(), v])).values()];
  let count = 0;
  for (const t of tris) for (let i = 0; i < 3; i++) {
    const a = t[i], ab = t[(i + 1) % 3].clone().sub(a), len = ab.length();
    for (const p of pts) {
      const ap = p.clone().sub(a), along = ap.dot(ab) / len;
      if (along > 1e-3 && along < len - 1e-3 && ap.cross(ab).length() / len < 2e-4) count++;
    }
  }
  return count;
}

function area(geo: BufferGeometry): number {
  const g = geo.index ? geo.toNonIndexed() : geo, p = g.attributes.position;
  const a = new Vector3(), b = new Vector3(), c = new Vector3();
  let s = 0;
  for (let i = 0; i < p.count; i += 3) {
    a.fromBufferAttribute(p, i); b.fromBufferAttribute(p, i + 1); c.fromBufferAttribute(p, i + 2);
    s += b.sub(a).cross(c.sub(a)).length() / 2;
  }
  return s;
}

function opening(position: number, width: number, height: number, sillHeight = 0, shape: WallOpening['shape'] = 'rect'): WallOpening {
  return { hostedId: 'd-1', hostedTable: 'door', position, width, height, sillHeight, shape };
}

function facts(start: Point, end: Point, footprint: Point[], openings: WallOpening[], height = 3, baseY = 4): LineWallFacts {
  return {
    id: 'w-1', table: 'wall', centerline: { start, end, length: Math.hypot(end.x - start.x, end.y - start.y) },
    footprint, segments: [], openings, thickness: 0.2, height, baseY, material: 'brick',
  };
}

/** A 0.2 m wall from (1,2) at 30°, 5 m long, mitered at 45° on the start and square at the end. */
const angle = Math.PI / 6;
const u = { x: Math.cos(angle), y: Math.sin(angle) }, nrm = { x: -u.y, y: u.x };
const at = (t: number, s: number): Point => ({ x: 1 + u.x * t + nrm.x * s, y: 2 + u.y * t + nrm.y * s });
const start = at(0, 0), end = at(5, 0);
const footprint = [at(-0.1, 0.1), at(5, 0.1), at(5, -0.1), at(0.1, -0.1)];

describe('direct wall solid', () => {
  const cases: [string, WallOpening[]][] = [
    ['plain', []],
    ['door', [opening(2, 0.9, 2.1)]],
    ['window with sill', [opening(2, 1.2, 1.2, 0.9)]],
    ['several, one touching the mitered start', [opening(0.3, 0.6, 2.1), opening(2, 1, 1.5, 0.6), opening(3.5, 0.8, 2.1)]],
    ['past the far end and above the top', [opening(4.8, 1, 5, 0.5)]],
    ['full-height gap', [opening(2.5, 1, 3)]],
  ];
  it.each(cases)('%s: same solid as extrude + CSG', (_name, ops) => {
    const f = facts(start, end, footprint, ops);
    const direct = buildStraightWallSolid({ start, end, footprint, thickness: 0.2, height: 3, baseY: 4, openings: ops })!;
    expect(direct).not.toBeNull();
    const csg = extrudeWallWithCsg(f);
    expect(volume(direct)).toBeCloseTo(volume(csg), 5);
    const bd = new Box3().setFromBufferAttribute(direct.attributes.position as never);
    const bc = new Box3().setFromBufferAttribute(csg.attributes.position as never);
    expect(bd.min.distanceTo(bc.min)).toBeLessThan(1e-5);
    expect(bd.max.distanceTo(bc.max)).toBeLessThan(1e-5);
    // Flat normals pointing out of each face (front faces wound CCW).
    const p = direct.attributes.position, n = direct.attributes.normal;
    const a = new Vector3(), b = new Vector3(), c = new Vector3(), m = new Vector3();
    for (let i = 0; i < p.count; i += 3) {
      a.fromBufferAttribute(p, i); b.fromBufferAttribute(p, i + 1); c.fromBufferAttribute(p, i + 2);
      const face = b.sub(a).cross(c.sub(a)).normalize();
      expect(face.dot(m.fromBufferAttribute(n, i))).toBeGreaterThan(0.999);
    }
  });

  it.each(cases)('%s: one closed skin, no faces inside and no T-junctions (slits beside the openings)', (_name, ops) => {
    const direct = buildStraightWallSolid({ start, end, footprint, thickness: 0.2, height: 3, baseY: 4, openings: ops })!;
    expect(openEdges(direct)).toEqual([]);
    expect(tJunctions(direct)).toBe(0);
    expect(area(direct)).toBeCloseTo(area(extrudeWallWithCsg(facts(start, end, footprint, ops))), 3);
  });

  it('under a sloped top too', () => {
    const topPieces = [{ poly: footprint, top: { a: 0.2, b: 0, c: 6 } }];
    const direct = buildStraightWallSolid({ start, end, footprint, thickness: 0.2, height: 3, baseY: 4, topPieces, openings: [opening(1, 0.9, 1.5), opening(3, 1.2, 1, 0.5)] })!;
    expect(openEdges(direct)).toEqual([]);
    expect(tJunctions(direct)).toBe(0);
  });

  it('cuts openings that overlap, as while one is dragged over another', () => {
    for (const openings of [
      [opening(2, 1, 2), opening(2.5, 1, 2)],
      [opening(2, 1.5, 1, 1), opening(2.2, 0.8, 2.2), opening(3, 0.9, 1.2, 0.5)],
      [opening(2, 2, 2), opening(2, 1, 1, 0.5)],
    ]) {
      const f = facts(start, end, footprint, openings);
      const direct = buildStraightWallSolid({ start, end, footprint, thickness: 0.2, height: f.height, baseY: f.baseY, openings })!;
      expect(volume(direct)).toBeCloseTo(volume(extrudeWallWithCsg(f)), 3);
      expect(openEdges(direct)).toEqual([]);
      expect(tJunctions(direct)).toBe(0);
    }
  });

  it('leaves round openings to CSG', () => {
    const base = { start, end, footprint, thickness: 0.2, height: 3, baseY: 0 };
    expect(buildStraightWallSolid({ ...base, openings: [opening(2, 1, 1, 1, 'round')] })).toBeNull();
  });
});
