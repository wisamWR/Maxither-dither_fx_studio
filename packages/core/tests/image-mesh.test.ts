import { describe, it, expect } from 'vitest';
import { imageToReliefMesh, imageToExtrudedMesh, shapeMask } from '../src/three/image-mesh.js';
import { renderMeshAscii } from '../src/three/render.js';
import { meshStats } from '../src/three/mesh.js';
import { ModelParseError } from '../src/three/parsers.js';
import type { RGBAImage } from '../src/types.js';

/** Build an RGBA image from a per-pixel function returning [gray, alpha]. */
function makeImage(w: number, h: number, f: (x: number, y: number) => [number, number]): RGBAImage {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const [g, a] = f(x, y);
      const o = (y * w + x) * 4;
      data[o] = data[o + 1] = data[o + 2] = g;
      data[o + 3] = a;
    }
  }
  return { width: w, height: h, data };
}

/** Black square on a white background. */
const square = makeImage(40, 40, (x, y) => (x >= 10 && x < 30 && y >= 10 && y < 30 ? [0, 255] : [255, 255]));

function zRange(positions: Float32Array): [number, number] {
  let lo = Infinity, hi = -Infinity;
  for (let i = 2; i < positions.length; i += 3) { lo = Math.min(lo, positions[i]); hi = Math.max(hi, positions[i]); }
  return [lo, hi];
}

describe('imageToReliefMesh', () => {
  it('builds a closed slab whose size follows the image aspect ratio', () => {
    const img = makeImage(80, 40, () => [128, 255]);
    const mesh = imageToReliefMesh(img, { resolution: 20, smooth: 0 });
    // 20 x 10 grid on top, plus border loop on the back and its centre.
    const border = 2 * (20 + 10) - 4;
    expect(meshStats(mesh).vertices).toBe(200 + border + 1);
    expect(meshStats(mesh).triangles).toBe(2 * 19 * 9 + 3 * border);
    let maxX = 0, maxY = 0;
    for (let i = 0; i < mesh.positions.length; i += 3) {
      maxX = Math.max(maxX, Math.abs(mesh.positions[i]));
      maxY = Math.max(maxY, Math.abs(mesh.positions[i + 1]));
    }
    expect(maxX).toBeCloseTo(1, 5);
    expect(maxY / maxX).toBeCloseTo(9 / 19, 5);
  });

  it('raises bright pixels towards the viewer (-z)', () => {
    const img = makeImage(10, 10, (x) => (x < 5 ? [0, 255] : [255, 255]));
    const mesh = imageToReliefMesh(img, { resolution: 10, smooth: 0, depth: 0.25 });
    const z = (i: number, j: number) => mesh.positions[(j * 10 + i) * 3 + 2];
    expect(z(1, 5)).toBeCloseTo(0, 5);
    expect(z(8, 5)).toBeCloseTo(-0.5, 5);
  });

  it('raises dark pixels when inverted', () => {
    const img = makeImage(10, 10, (x) => (x < 5 ? [0, 255] : [255, 255]));
    const mesh = imageToReliefMesh(img, { resolution: 10, smooth: 0, invert: true });
    const z = (i: number) => mesh.positions[(5 * 10 + i) * 3 + 2];
    expect(z(1)).toBeLessThan(z(8));
  });

  it('keeps transparent pixels flat', () => {
    const img = makeImage(10, 10, (x) => (x < 5 ? [255, 0] : [255, 255]));
    const mesh = imageToReliefMesh(img, { resolution: 10, smooth: 0 });
    const z = (i: number) => mesh.positions[(5 * 10 + i) * 3 + 2];
    expect(z(1)).toBeCloseTo(0, 5);
    expect(z(8)).toBeLessThan(-0.1);
  });

  it('puts the back behind the relief', () => {
    const [lo, hi] = zRange(imageToReliefMesh(square).positions);
    expect(lo).toBeLessThanOrEqual(0);
    expect(hi).toBeGreaterThan(0);
  });

  it('renders as ASCII', () => {
    const frame = renderMeshAscii(imageToReliefMesh(square), { cols: 40, rotation: { x: 0.4, y: 0.5, z: 0 } });
    expect(frame.text.replace(/[\s\n]/g, '').length).toBeGreaterThan(100);
  });

  it('rejects an empty image', () => {
    expect(() => imageToReliefMesh({ width: 0, height: 0, data: new Uint8ClampedArray(0) })).toThrow(ModelParseError);
  });
});

describe('shapeMask', () => {
  it('takes the dark shape on a light background', () => {
    const mask = shapeMask(square, 4, 4);
    expect(Array.from(mask)).toEqual([0, 0, 0, 0, 0, 1, 1, 0, 0, 1, 1, 0, 0, 0, 0, 0]);
  });

  it('takes the light shape on a dark background', () => {
    const light = makeImage(40, 40, (x, y) => (x >= 10 && x < 30 && y >= 10 && y < 30 ? [255, 255] : [0, 255]));
    expect(Array.from(shapeMask(light, 4, 4))).toEqual(Array.from(shapeMask(square, 4, 4)));
  });

  it('uses alpha when the image has transparency', () => {
    // White everywhere, but only the centre is opaque.
    const img = makeImage(40, 40, (x, y) => [255, x >= 10 && x < 30 && y >= 10 && y < 30 ? 255 : 0]);
    expect(Array.from(shapeMask(img, 4, 4))).toEqual(Array.from(shapeMask(square, 4, 4)));
  });

  it('swaps shape and background when inverted', () => {
    const normal = shapeMask(square, 4, 4);
    const inverted = shapeMask(square, 4, 4, { invert: true });
    for (let k = 0; k < normal.length; k++) expect(inverted[k]).toBe(1 - normal[k]);
  });
});

describe('imageToExtrudedMesh', () => {
  it('extrudes a square into a box', () => {
    // 8 x 8 grid (the minimum); the square fills cells 2..5 on 4 rows.
    const mesh = imageToExtrudedMesh(square, { resolution: 8, depth: 0.2 });
    const [lo, hi] = zRange(mesh.positions);
    expect(lo).toBeCloseTo(-0.2, 5);
    expect(hi).toBeCloseTo(0.2, 5);
    // Per row: one front and one back quad (runs are merged) and two side
    // walls. Plus one merged top and one bottom wall. Two triangles per quad.
    expect(meshStats(mesh).triangles).toBe((4 * 2 + 4 * 2 + 2) * 2);
    // Corners are shared: x in {2, 6}, y in 2..6, on two layers.
    expect(meshStats(mesh).vertices).toBe(2 * 5 * 2);
  });

  it('keeps holes open', () => {
    // A ring: filled border of a 5x5 grid with the centre empty.
    const ring = makeImage(50, 50, (x, y) => {
      const cx = Math.floor(x / 10), cy = Math.floor(y / 10);
      const inRing = cx >= 1 && cx <= 3 && cy >= 1 && cy <= 3 && !(cx === 2 && cy === 2);
      return inRing ? [0, 255] : [255, 255];
    });
    const frame = renderMeshAscii(imageToExtrudedMesh(ring, { resolution: 10 }), {
      cols: 41, rows: 21, rotation: { x: 0, y: 0, z: 0 },
    });
    const lines = frame.text.split('\n');
    expect(lines[10][20]).toBe(' '); // looking through the hole
    expect(lines[10][12]).not.toBe(' '); // the ring itself
  });

  it('explains when there is no shape', () => {
    const blank = makeImage(10, 10, () => [255, 255]);
    expect(() => imageToExtrudedMesh(blank, { source: 'brightness' })).toThrow(/No shape found/);
  });
});
