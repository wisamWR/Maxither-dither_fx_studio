import type { Mesh } from './mesh.js';
import { createMesh } from './mesh.js';

export type PrimitiveShape =
  | 'cube'
  | 'sphere'
  | 'torus'
  | 'torus-knot'
  | 'pyramid'
  | 'icosahedron';

export const PRIMITIVE_SHAPES: { id: PrimitiveShape; label: string }[] = [
  { id: 'torus', label: 'Donut' },
  { id: 'cube', label: 'Cube' },
  { id: 'sphere', label: 'Sphere' },
  { id: 'torus-knot', label: 'Torus Knot' },
  { id: 'pyramid', label: 'Pyramid' },
  { id: 'icosahedron', label: 'Icosahedron' },
];

type Vec3 = [number, number, number];

/**
 * Build a closed surface from a function of (u, v) in [0, 1) x [0, 1).
 * Both directions wrap, so the surface has no seam.
 */
function wrappedGrid(segU: number, segV: number, f: (u: number, v: number) => Vec3): Mesh {
  const positions: number[] = [];
  const indices: number[] = [];
  for (let i = 0; i < segU; i++) {
    for (let j = 0; j < segV; j++) {
      positions.push(...f(i / segU, j / segV));
    }
  }
  const at = (i: number, j: number) => ((i % segU) * segV) + (j % segV);
  for (let i = 0; i < segU; i++) {
    for (let j = 0; j < segV; j++) {
      const a = at(i, j), b = at(i + 1, j), c = at(i + 1, j + 1), d = at(i, j + 1);
      indices.push(a, b, c, a, c, d);
    }
  }
  return createMesh(positions, indices);
}

export function createTorus(majorRadius = 0.7, minorRadius = 0.3, segments = 48, sides = 24): Mesh {
  const tau = Math.PI * 2;
  return wrappedGrid(segments, sides, (u, v) => {
    const a = u * tau, b = v * tau;
    const r = majorRadius + minorRadius * Math.cos(b);
    return [r * Math.cos(a), minorRadius * Math.sin(b), r * Math.sin(a)];
  });
}

export function createTorusKnot(p = 2, q = 3, tube = 0.14, segments = 160, sides = 16): Mesh {
  const tau = Math.PI * 2;
  const curve = (t: number): Vec3 => {
    const r = 0.6 + 0.25 * Math.cos(q * t);
    return [r * Math.cos(p * t), 0.25 * Math.sin(q * t), r * Math.sin(p * t)];
  };
  return wrappedGrid(segments, sides, (u, v) => {
    const t = u * tau;
    const c = curve(t);
    const n = curve(t + 0.001);
    // Tangent, and a frame around it built from the direction to the centre.
    const T = normalize([n[0] - c[0], n[1] - c[1], n[2] - c[2]]);
    const N = normalize(cross(T, normalize([c[0], c[1] + 1e-6, c[2]])));
    const B = cross(T, N);
    const a = v * tau;
    const cs = Math.cos(a) * tube, sn = Math.sin(a) * tube;
    return [
      c[0] + N[0] * cs + B[0] * sn,
      c[1] + N[1] * cs + B[1] * sn,
      c[2] + N[2] * cs + B[2] * sn,
    ];
  });
}

export function createSphere(radius = 1, segments = 32, rings = 16): Mesh {
  const positions: number[] = [];
  const indices: number[] = [];
  // Poles are shared single vertices; rings in between wrap around.
  positions.push(0, radius, 0);
  for (let r = 1; r < rings; r++) {
    const phi = (r / rings) * Math.PI;
    for (let s = 0; s < segments; s++) {
      const theta = (s / segments) * Math.PI * 2;
      positions.push(
        radius * Math.sin(phi) * Math.cos(theta),
        radius * Math.cos(phi),
        radius * Math.sin(phi) * Math.sin(theta),
      );
    }
  }
  positions.push(0, -radius, 0);
  const bottom = positions.length / 3 - 1;
  const ring = (r: number, s: number) => 1 + (r - 1) * segments + (s % segments);

  for (let s = 0; s < segments; s++) indices.push(0, ring(1, s + 1), ring(1, s));
  for (let r = 1; r < rings - 1; r++) {
    for (let s = 0; s < segments; s++) {
      const a = ring(r, s), b = ring(r, s + 1), c = ring(r + 1, s + 1), d = ring(r + 1, s);
      indices.push(a, b, c, a, c, d);
    }
  }
  for (let s = 0; s < segments; s++) indices.push(bottom, ring(rings - 1, s), ring(rings - 1, s + 1));
  return createMesh(positions, indices);
}

export function createCube(size = 1.2): Mesh {
  const h = size / 2;
  const positions = [
    -h, -h, -h, h, -h, -h, h, h, -h, -h, h, -h,
    -h, -h, h, h, -h, h, h, h, h, -h, h, h,
  ];
  const indices = [
    0, 2, 1, 0, 3, 2, // back
    4, 5, 6, 4, 6, 7, // front
    0, 1, 5, 0, 5, 4, // bottom
    3, 7, 6, 3, 6, 2, // top
    0, 4, 7, 0, 7, 3, // left
    1, 2, 6, 1, 6, 5, // right
  ];
  return createMesh(positions, indices);
}

export function createPyramid(size = 1.4): Mesh {
  const h = size / 2;
  const positions = [
    -h, -h, -h, h, -h, -h, h, -h, h, -h, -h, h, // base
    0, h, 0, // apex
  ];
  const indices = [
    0, 1, 2, 0, 2, 3,
    0, 4, 1, 1, 4, 2, 2, 4, 3, 3, 4, 0,
  ];
  return createMesh(positions, indices);
}

export function createIcosahedron(radius = 1): Mesh {
  const t = (1 + Math.sqrt(5)) / 2;
  const raw = [
    -1, t, 0, 1, t, 0, -1, -t, 0, 1, -t, 0,
    0, -1, t, 0, 1, t, 0, -1, -t, 0, 1, -t,
    t, 0, -1, t, 0, 1, -t, 0, -1, -t, 0, 1,
  ];
  const len = Math.sqrt(1 + t * t);
  const positions = raw.map((v) => (v / len) * radius);
  const indices = [
    0, 11, 5, 0, 5, 1, 0, 1, 7, 0, 7, 10, 0, 10, 11,
    1, 5, 9, 5, 11, 4, 11, 10, 2, 10, 7, 6, 7, 1, 8,
    3, 9, 4, 3, 4, 2, 3, 2, 6, 3, 6, 8, 3, 8, 9,
    4, 9, 5, 2, 4, 11, 6, 2, 10, 8, 6, 7, 9, 8, 1,
  ];
  return createMesh(positions, indices);
}

export function createPrimitive(shape: PrimitiveShape): Mesh {
  switch (shape) {
    case 'cube': return createCube();
    case 'sphere': return createSphere();
    case 'torus': return createTorus();
    case 'torus-knot': return createTorusKnot();
    case 'pyramid': return createPyramid();
    case 'icosahedron': return createIcosahedron();
  }
}

function cross(a: Vec3, b: Vec3): Vec3 {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

function normalize(v: Vec3): Vec3 {
  const l = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
}
