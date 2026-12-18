/**
 * Triangle mesh: `positions` holds x,y,z per vertex, `indices` holds three
 * vertex indices per triangle.
 */
export interface Mesh {
  positions: Float32Array;
  indices: Uint32Array;
}

export interface MeshStats {
  vertices: number;
  triangles: number;
}

export function meshStats(mesh: Mesh): MeshStats {
  return {
    vertices: mesh.positions.length / 3,
    triangles: mesh.indices.length / 3,
  };
}

export function createMesh(positions: ArrayLike<number>, indices: ArrayLike<number>): Mesh {
  return {
    positions: Float32Array.from(positions),
    indices: Uint32Array.from(indices),
  };
}

/**
 * Centre the mesh on the origin and scale it so its farthest vertex is
 * `radius` away. Models from files come in any unit and position; this makes
 * every model fill the view the same way.
 */
export function normalizeMesh(mesh: Mesh, radius = 1): Mesh {
  const p = mesh.positions;
  const n = p.length / 3;
  if (n === 0) return { positions: new Float32Array(0), indices: new Uint32Array(0) };

  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (let i = 0; i < n; i++) {
    const x = p[i * 3], y = p[i * 3 + 1], z = p[i * 3 + 2];
    if (x < minX) minX = x; if (x > maxX) maxX = x;
    if (y < minY) minY = y; if (y > maxY) maxY = y;
    if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
  }
  const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2, cz = (minZ + maxZ) / 2;

  let maxDist = 0;
  for (let i = 0; i < n; i++) {
    const dx = p[i * 3] - cx, dy = p[i * 3 + 1] - cy, dz = p[i * 3 + 2] - cz;
    const d = dx * dx + dy * dy + dz * dz;
    if (d > maxDist) maxDist = d;
  }
  const scale = maxDist > 0 ? radius / Math.sqrt(maxDist) : 1;

  const out = new Float32Array(p.length);
  for (let i = 0; i < n; i++) {
    out[i * 3] = (p[i * 3] - cx) * scale;
    out[i * 3 + 1] = (p[i * 3 + 1] - cy) * scale;
    out[i * 3 + 2] = (p[i * 3 + 2] - cz) * scale;
  }
  return { positions: out, indices: mesh.indices.slice() };
}
