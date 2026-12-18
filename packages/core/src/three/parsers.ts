import type { Mesh } from './mesh.js';
import { createMesh } from './mesh.js';

export class ModelParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ModelParseError';
  }
}

/**
 * Parse a Wavefront OBJ file. Only geometry is read (`v` and `f` lines);
 * texture coordinates, normals, materials and groups are ignored. Polygons
 * with more than three corners are split into a triangle fan.
 */
export function parseObj(text: string): Mesh {
  const positions: number[] = [];
  const indices: number[] = [];
  const lines = text.split(/\r?\n/);

  for (let ln = 0; ln < lines.length; ln++) {
    const line = lines[ln].trim();
    if (line.startsWith('v ') || line.startsWith('v\t')) {
      const parts = line.split(/\s+/);
      const x = Number(parts[1]), y = Number(parts[2]), z = Number(parts[3]);
      if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) {
        throw new ModelParseError(`OBJ line ${ln + 1}: invalid vertex`);
      }
      positions.push(x, y, z);
    } else if (line.startsWith('f ') || line.startsWith('f\t')) {
      const vertexCount = positions.length / 3;
      const corners = line.split(/\s+/).slice(1).map((tok) => {
        // Formats: v, v/vt, v//vn, v/vt/vn. Negative indices count from the end.
        const idx = parseInt(tok.split('/')[0], 10);
        if (!Number.isFinite(idx) || idx === 0) {
          throw new ModelParseError(`OBJ line ${ln + 1}: invalid face index "${tok}"`);
        }
        const resolved = idx > 0 ? idx - 1 : vertexCount + idx;
        if (resolved < 0 || resolved >= vertexCount) {
          throw new ModelParseError(`OBJ line ${ln + 1}: face refers to a missing vertex`);
        }
        return resolved;
      });
      for (let i = 1; i + 1 < corners.length; i++) {
        indices.push(corners[0], corners[i], corners[i + 1]);
      }
    }
  }

  if (indices.length === 0) throw new ModelParseError('OBJ file has no faces');
  return createMesh(positions, indices);
}

/** Parse an STL file, ASCII or binary. */
export function parseStl(buffer: ArrayBuffer): Mesh {
  if (buffer.byteLength >= 84) {
    const view = new DataView(buffer);
    const count = view.getUint32(80, true);
    // A binary STL is exactly header + count + 50 bytes per triangle. ASCII
    // files can start with "solid" too, so the size check decides.
    if (84 + count * 50 === buffer.byteLength) return parseBinaryStl(view, count);
  }
  return parseAsciiStl(new TextDecoder().decode(buffer));
}

function parseBinaryStl(view: DataView, count: number): Mesh {
  if (count === 0) throw new ModelParseError('STL file has no triangles');
  const positions = new Float32Array(count * 9);
  const indices = new Uint32Array(count * 3);
  for (let t = 0; t < count; t++) {
    const base = 84 + t * 50 + 12; // skip the stored normal
    for (let k = 0; k < 9; k++) positions[t * 9 + k] = view.getFloat32(base + k * 4, true);
    indices[t * 3] = t * 3;
    indices[t * 3 + 1] = t * 3 + 1;
    indices[t * 3 + 2] = t * 3 + 2;
  }
  return { positions, indices };
}

function parseAsciiStl(text: string): Mesh {
  const positions: number[] = [];
  const re = /vertex\s+(\S+)\s+(\S+)\s+(\S+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    const x = Number(m[1]), y = Number(m[2]), z = Number(m[3]);
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) {
      throw new ModelParseError('STL file has an invalid vertex');
    }
    positions.push(x, y, z);
  }
  const triangles = Math.floor(positions.length / 9);
  if (triangles === 0) throw new ModelParseError('Not a valid STL file');
  positions.length = triangles * 9;
  const indices = Array.from({ length: triangles * 3 }, (_, i) => i);
  return createMesh(positions, indices);
}

/**
 * Parse a model file by its name: `.obj` or `.stl`.
 */
export function parseModelFile(name: string, data: ArrayBuffer): Mesh {
  const ext = name.toLowerCase().split('.').pop();
  if (ext === 'obj') return parseObj(new TextDecoder().decode(data));
  if (ext === 'stl') return parseStl(data);
  throw new ModelParseError(`Unsupported file type ".${ext}". Use .obj or .stl`);
}
