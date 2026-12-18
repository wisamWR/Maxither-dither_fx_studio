import { describe, it, expect } from 'vitest';
import {
  renderMeshAscii,
  rotationMatrix,
  DEFAULT_3D_CHARSET,
} from '../src/three/render.js';
import {
  createPrimitive,
  createCube,
  PRIMITIVE_SHAPES,
} from '../src/three/primitives.js';
import { normalizeMesh, createMesh, meshStats } from '../src/three/mesh.js';
import { parseObj, parseStl, parseModelFile, ModelParseError } from '../src/three/parsers.js';

const NO_ROTATION = { x: 0, y: 0, z: 0 };

function filledCells(text: string): number {
  return [...text.replace(/\n/g, '')].filter((ch) => ch !== ' ').length;
}

describe('renderMeshAscii', () => {
  it('returns a frame of the requested size', () => {
    const frame = renderMeshAscii(createCube(), { cols: 40, rows: 20, rotation: NO_ROTATION });
    const lines = frame.text.split('\n');
    expect(frame.cols).toBe(40);
    expect(frame.rows).toBe(20);
    expect(lines).toHaveLength(20);
    for (const line of lines) expect(line).toHaveLength(40);
    expect(frame.intensity).toHaveLength(800);
  });

  it('defaults rows to a square-looking frame', () => {
    const frame = renderMeshAscii(createCube(), { cols: 60, rotation: NO_ROTATION });
    expect(frame.rows).toBe(30);
  });

  it('draws the model in the middle and leaves the corners empty', () => {
    const frame = renderMeshAscii(createPrimitive('sphere'), { cols: 40, rows: 20, rotation: NO_ROTATION });
    const lines = frame.text.split('\n');
    expect(lines[10][20]).not.toBe(' ');
    expect(lines[0][0]).toBe(' ');
    expect(lines[19][39]).toBe(' ');
  });

  it('only uses characters from the charset', () => {
    const charset = ' ab';
    const frame = renderMeshAscii(createPrimitive('torus'), {
      cols: 30, rotation: { x: 0.6, y: 0.3, z: 0 }, charset,
    });
    for (const ch of frame.text.replace(/\n/g, '')) expect(charset).toContain(ch);
  });

  it('falls back to the default charset when given fewer than two characters', () => {
    const frame = renderMeshAscii(createCube(), { cols: 20, rotation: NO_ROTATION, charset: '#' });
    for (const ch of frame.text.replace(/\n/g, '')) expect(DEFAULT_3D_CHARSET).toContain(ch);
  });

  it('renders an empty mesh as blank space', () => {
    const frame = renderMeshAscii(createMesh([], []), { cols: 10, rows: 5, rotation: NO_ROTATION });
    expect(frame.text).toBe(Array(5).fill(' '.repeat(10)).join('\n'));
  });

  it('changes the picture when the model rotates', () => {
    const mesh = createPrimitive('torus');
    const a = renderMeshAscii(mesh, { cols: 40, rotation: { x: 0, y: 0, z: 0 } });
    const b = renderMeshAscii(mesh, { cols: 40, rotation: { x: 1, y: 0.5, z: 0 } });
    expect(a.text).not.toBe(b.text);
  });

  it('draws a bigger model when zoomed in', () => {
    const mesh = createPrimitive('sphere');
    const small = renderMeshAscii(mesh, { cols: 40, rotation: NO_ROTATION, zoom: 0.5 });
    const big = renderMeshAscii(mesh, { cols: 40, rotation: NO_ROTATION, zoom: 1 });
    expect(filledCells(big.text)).toBeGreaterThan(filledCells(small.text) * 2);
  });

  it('lights the side facing the light brighter than the far side', () => {
    const mesh = createPrimitive('sphere');
    const left = renderMeshAscii(mesh, { cols: 40, rows: 20, rotation: NO_ROTATION, light: [-1, 0, -0.2], ambient: 0 });
    const row = 10;
    const leftSide = left.intensity[row * 40 + 13];
    const rightSide = left.intensity[row * 40 + 27];
    expect(leftSide).toBeGreaterThan(rightSide);
  });

  it('shows the nearer of two overlapping faces', () => {
    // The far square faces the light head-on (brightness 1). The near one is
    // turned 45 degrees (brightness cos 45). Drawn in either order, the
    // centre must show the near one.
    const near = [-1, -1, -2, 1, -1, 0, 1, 1, 0, -1, 1, -2];
    const far = [-1, -1, 0.5, 1, -1, 0.5, 1, 1, 0.5, -1, 1, 0.5];
    const opts = { cols: 20, rows: 10, rotation: NO_ROTATION, light: [0, 0, -1] as [number, number, number], ambient: 0 };
    const nearFirst = createMesh([...near, ...far], [0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7]);
    const farFirst = createMesh([...far, ...near], [0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7]);
    expect(renderMeshAscii(nearFirst, opts).intensity[5 * 20 + 10]).toBeCloseTo(Math.SQRT1_2, 4);
    expect(renderMeshAscii(farFirst, opts).intensity[5 * 20 + 10]).toBeCloseTo(Math.SQRT1_2, 4);
  });

  it('lights faces the same whichever way they are wound', () => {
    const square = [-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0];
    const ccw = createMesh(square, [0, 1, 2, 0, 2, 3]);
    const cw = createMesh(square, [0, 2, 1, 0, 3, 2]);
    // Light from the upper left, so the face is lit at a non-trivial angle.
    const opts = { cols: 20, rows: 10, rotation: { x: 0.3, y: 0.5, z: 0 }, light: [-0.5, 0.5, -1] as [number, number, number], ambient: 0 };
    // Compare inside the square: samples exactly on an edge may round either way.
    const centre = 5 * 20 + 10;
    const a = renderMeshAscii(ccw, opts).intensity[centre];
    const b = renderMeshAscii(cw, opts).intensity[centre];
    expect(a).toBeGreaterThan(0.3);
    expect(b).toBeCloseTo(a, 6);
  });

  it('skips geometry behind the camera instead of crashing', () => {
    const behind = createMesh([-1, -1, -10, 1, -1, -10, 0, 1, -10], [0, 1, 2]);
    const frame = renderMeshAscii(behind, { cols: 10, rows: 5, rotation: NO_ROTATION });
    expect(filledCells(frame.text)).toBe(0);
  });

  it('inverts brightness on drawn cells only', () => {
    const mesh = createPrimitive('sphere');
    const opts = { cols: 30, rows: 15, rotation: NO_ROTATION };
    const normal = renderMeshAscii(mesh, opts);
    const inverted = renderMeshAscii(mesh, { ...opts, invert: true });
    expect(inverted.text.split('\n')[0][0]).toBe(' ');
    expect(inverted.text).not.toBe(normal.text);
  });

  it('renders every built-in shape', () => {
    for (const { id } of PRIMITIVE_SHAPES) {
      const frame = renderMeshAscii(createPrimitive(id), { cols: 30, rotation: { x: 0.4, y: 0.7, z: 0 } });
      expect(filledCells(frame.text), id).toBeGreaterThan(20);
    }
  });
});

describe('rotationMatrix', () => {
  it('is the identity for no rotation', () => {
    const identity = [1, 0, 0, 0, 1, 0, 0, 0, 1];
    rotationMatrix(NO_ROTATION).forEach((v, i) => expect(v).toBeCloseTo(identity[i]));
  });

  it('turns +x towards -z for a quarter turn around y', () => {
    const m = rotationMatrix({ x: 0, y: Math.PI / 2, z: 0 });
    // Column 0 is where +x ends up.
    expect(m[0]).toBeCloseTo(0);
    expect(m[3]).toBeCloseTo(0);
    expect(m[6]).toBeCloseTo(-1);
  });
});

describe('normalizeMesh', () => {
  it('centres the model and fits it to the radius', () => {
    const mesh = createMesh([10, 10, 10, 14, 10, 10, 10, 14, 10], [0, 1, 2]);
    const out = normalizeMesh(mesh, 1);
    let maxDist = 0;
    for (let i = 0; i < 3; i++) {
      const d = Math.hypot(out.positions[i * 3], out.positions[i * 3 + 1], out.positions[i * 3 + 2]);
      maxDist = Math.max(maxDist, d);
    }
    expect(maxDist).toBeCloseTo(1, 5);
    expect(Array.from(out.indices)).toEqual([0, 1, 2]);
  });

  it('handles an empty mesh', () => {
    expect(meshStats(normalizeMesh(createMesh([], [])))).toEqual({ vertices: 0, triangles: 0 });
  });
});

describe('parseObj', () => {
  it('reads vertices and triangulates polygons', () => {
    const obj = [
      '# a quad',
      'v 0 0 0', 'v 1 0 0', 'v 1 1 0', 'v 0 1 0',
      'vt 0 0', 'vn 0 0 1',
      'f 1/1/1 2/1/1 3/1/1 4/1/1',
    ].join('\n');
    const mesh = parseObj(obj);
    expect(meshStats(mesh)).toEqual({ vertices: 4, triangles: 2 });
    expect(Array.from(mesh.indices)).toEqual([0, 1, 2, 0, 2, 3]);
  });

  it('supports negative indices and v//vn faces', () => {
    const mesh = parseObj('v 0 0 0\r\nv 1 0 0\r\nv 0 1 0\r\nf -3//1 -2//1 -1//1\r\n');
    expect(Array.from(mesh.indices)).toEqual([0, 1, 2]);
  });

  it('rejects a face that points at a missing vertex', () => {
    expect(() => parseObj('v 0 0 0\nf 1 2 3')).toThrow(ModelParseError);
  });

  it('rejects a file without faces', () => {
    expect(() => parseObj('v 0 0 0\nv 1 0 0')).toThrow(/no faces/);
  });
});

describe('parseStl', () => {
  it('reads ASCII STL', () => {
    const stl = `solid t
      facet normal 0 0 1
        outer loop
          vertex 0 0 0
          vertex 1 0 0
          vertex 0 1 0
        endloop
      endfacet
    endsolid t`;
    const mesh = parseStl(new TextEncoder().encode(stl).buffer as ArrayBuffer);
    expect(meshStats(mesh)).toEqual({ vertices: 3, triangles: 1 });
    expect(Array.from(mesh.positions)).toEqual([0, 0, 0, 1, 0, 0, 0, 1, 0]);
  });

  it('reads binary STL, even when the header starts with "solid"', () => {
    const buffer = new ArrayBuffer(84 + 50);
    const bytes = new Uint8Array(buffer);
    bytes.set(new TextEncoder().encode('solid binary header'));
    const view = new DataView(buffer);
    view.setUint32(80, 1, true);
    const verts = [0, 0, 0, 2, 0, 0, 0, 2, 0];
    verts.forEach((v, i) => view.setFloat32(84 + 12 + i * 4, v, true));
    const mesh = parseStl(buffer);
    expect(meshStats(mesh)).toEqual({ vertices: 3, triangles: 1 });
    expect(Array.from(mesh.positions)).toEqual(verts);
  });

  it('rejects data that is not STL', () => {
    expect(() => parseStl(new TextEncoder().encode('hello').buffer as ArrayBuffer)).toThrow(ModelParseError);
  });
});

describe('parseModelFile', () => {
  it('picks the parser from the file extension', () => {
    const data = new TextEncoder().encode('v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3').buffer as ArrayBuffer;
    expect(meshStats(parseModelFile('Model.OBJ', data)).triangles).toBe(1);
  });

  it('rejects other file types', () => {
    expect(() => parseModelFile('model.fbx', new ArrayBuffer(0))).toThrow(/Unsupported/);
  });
});
