/** Unit vector on the sphere (upper hemisphere used for dome patches). */
export type UnitVec3 = readonly [number, number, number];

export type SphericalTriangle = readonly [UnitVec3, UnitVec3, UnitVec3];

const PHI = (1 + Math.sqrt(5)) / 2;

function normalize([x, y, z]: readonly [number, number, number]): UnitVec3 {
  const len = Math.hypot(x, y, z) || 1;
  return [x / len, y / len, z / len];
}

function midpoint(a: UnitVec3, b: UnitVec3): UnitVec3 {
  return normalize([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2]);
}

const ICO_VERTS: UnitVec3[] = [
  [-1, PHI, 0],
  [1, PHI, 0],
  [-1, -PHI, 0],
  [1, -PHI, 0],
  [0, -1, PHI],
  [0, 1, PHI],
  [0, -1, -PHI],
  [0, 1, -PHI],
  [PHI, 0, -1],
  [PHI, 0, 1],
  [-PHI, 0, -1],
  [-PHI, 0, 1],
].map((v): UnitVec3 => normalize(v as [number, number, number]));

/** Icosahedron faces (vertex indices), outward-oriented. */
const ICO_FACES: readonly [number, number, number][] = [
  [0, 11, 5],
  [0, 5, 1],
  [0, 1, 7],
  [0, 7, 10],
  [0, 10, 11],
  [1, 5, 9],
  [5, 11, 4],
  [11, 10, 2],
  [10, 7, 6],
  [7, 1, 8],
  [3, 9, 4],
  [3, 4, 2],
  [3, 2, 6],
  [3, 6, 8],
  [3, 8, 9],
  [4, 9, 5],
  [2, 4, 11],
  [6, 2, 10],
  [8, 6, 7],
  [9, 8, 1],
];

function subdivideTriangle(a: UnitVec3, b: UnitVec3, c: UnitVec3, depth: number): SphericalTriangle[] {
  if (depth <= 0) return [[a, b, c]];
  const ab = midpoint(a, b);
  const bc = midpoint(b, c);
  const ca = midpoint(c, a);
  return [
    ...subdivideTriangle(a, ab, ca, depth - 1),
    ...subdivideTriangle(b, bc, ab, depth - 1),
    ...subdivideTriangle(c, ca, bc, depth - 1),
    ...subdivideTriangle(ab, bc, ca, depth - 1),
  ];
}

/** Equal-area spherical triangles via icosahedron subdivision (level 0 → 20, 1 → 80, 2 → 320). */
export function buildIcosphereTriangles(subdivisions: number): SphericalTriangle[] {
  const tris: SphericalTriangle[] = [];
  for (const [i0, i1, i2] of ICO_FACES) {
    const a = ICO_VERTS[i0]!;
    const b = ICO_VERTS[i1]!;
    const c = ICO_VERTS[i2]!;
    for (const tri of subdivideTriangle(a, b, c, subdivisions)) {
      const cy = (tri[0][1] + tri[1][1] + tri[2][1]) / 3;
      if (cy > 0.04) tris.push(tri);
    }
  }
  return tris;
}

/** Barycentric test on the unit sphere (vertices need not be coplanar in ℝ³). */
export function pointInSphericalTriangle(p: UnitVec3, tri: SphericalTriangle, eps = 1e-5): boolean {
  const [a, b, c] = tri;
  const det = dot(a, cross(b, c));
  if (Math.abs(det) < 1e-12) return false;
  const w0 = dot(p, cross(b, c)) / det;
  const w1 = dot(p, cross(c, a)) / det;
  const w2 = dot(p, cross(a, b)) / det;
  return w0 >= -eps && w1 >= -eps && w2 >= -eps;
}

function dot(a: UnitVec3, b: UnitVec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function cross(a: UnitVec3, b: UnitVec3): UnitVec3 {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

function vertKey(v: UnitVec3): string {
  return `${v[0].toFixed(4)},${v[1].toFixed(4)},${v[2].toFixed(4)}`;
}

/** Shared-edge neighbors for each upper-hemisphere triangle index. */
export function buildIcosphereAdjacency(tris: SphericalTriangle[]): number[][] {
  const edgeMap = new Map<string, number[]>();
  for (let ci = 0; ci < tris.length; ci++) {
    const tri = tris[ci]!;
    const edges: [UnitVec3, UnitVec3][] = [
      [tri[0], tri[1]],
      [tri[1], tri[2]],
      [tri[2], tri[0]],
    ];
    for (const [va, vb] of edges) {
      const ka = vertKey(va);
      const kb = vertKey(vb);
      const ek = ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`;
      const list = edgeMap.get(ek) ?? [];
      if (!list.includes(ci)) list.push(ci);
      edgeMap.set(ek, list);
    }
  }
  const neighbors: number[][] = Array.from({ length: tris.length }, () => []);
  for (const cells of edgeMap.values()) {
    for (let a = 0; a < cells.length; a++) {
      for (let b = a + 1; b < cells.length; b++) {
        const ca = cells[a]!;
        const cb = cells[b]!;
        if (!neighbors[ca]!.includes(cb)) neighbors[ca]!.push(cb);
        if (!neighbors[cb]!.includes(ca)) neighbors[cb]!.push(ca);
      }
    }
  }
  return neighbors;
}

export function sphericalTriangleSolidAngle(tri: SphericalTriangle): number {
  const [a, b, c] = tri;
  const ab = cross(a, b);
  const bc = cross(b, c);
  const ca = cross(c, a);
  const aLen = Math.hypot(ab[0], ab[1], ab[2]);
  const bLen = Math.hypot(bc[0], bc[1], bc[2]);
  const cLen = Math.hypot(ca[0], ca[1], ca[2]);
  const numerator = aLen + bLen + cLen;
  const denominator = 1 + dot(a, b) + dot(b, c) + dot(c, a);
  return 2 * Math.atan2(numerator, denominator);
}
