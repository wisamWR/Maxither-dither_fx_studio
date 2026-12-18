import type { GrayscaleImage, RGBAImage } from '../types.js';
import type { Mesh } from './mesh.js';
import { createMesh } from './mesh.js';
import { resizeGray } from '../utils/resize.js';
import { gaussianBlur } from '../utils/filters.js';
import { ModelParseError } from './parsers.js';

/*
 * Turn a flat image into a mesh. A photo only has a front, so both builders
 * make a solid slab: the image is the front face and the back is flat.
 * Model space: x right, y up, -z towards the viewer. The longer image side
 * spans 2 units.
 */

export interface ReliefOptions {
  /** Grid cells along the image's longer side. */
  resolution?: number;
  /** Height of the brightest point, relative to the longer side. */
  depth?: number;
  /** Raise dark areas instead of bright ones. */
  invert?: boolean;
  /** Blur radius in grid cells, to soften noise and jagged steps. */
  smooth?: number;
  /** Thickness of the slab under the relief, relative to the longer side. */
  base?: number;
}

export type ExtrudeSource = 'auto' | 'alpha' | 'brightness';

export interface ExtrudeOptions {
  /** Grid cells along the image's longer side. */
  resolution?: number;
  /** Thickness, relative to the longer side. */
  depth?: number;
  /**
   * What decides the shape. `alpha`: opaque pixels. `brightness`: pixels that
   * differ from the background (the image border). `auto`: alpha if the image
   * has transparency, else brightness.
   */
  source?: ExtrudeSource;
  /** Brightness cut-off 0..255 for the `brightness` source. */
  threshold?: number;
  /** Swap shape and background. */
  invert?: boolean;
}

const clampInt = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, Math.round(v)));

function gridSize(img: RGBAImage, resolution: number): [number, number] {
  const res = clampInt(resolution, 8, 400);
  if (img.width >= img.height) {
    return [res, Math.max(2, Math.round((res * img.height) / img.width))];
  }
  return [Math.max(2, Math.round((res * img.width) / img.height)), res];
}

function channel(img: RGBAImage, pick: (r: number, g: number, b: number, a: number) => number): GrayscaleImage {
  const n = img.width * img.height;
  const data = new Uint8Array(n);
  const d = img.data;
  for (let i = 0; i < n; i++) {
    const o = i * 4;
    data[i] = pick(d[o], d[o + 1], d[o + 2], d[o + 3]);
  }
  return { width: img.width, height: img.height, data };
}

/** Luminance with transparent pixels treated as black (flat). */
function luminance(img: RGBAImage): GrayscaleImage {
  return channel(img, (r, g, b, a) => Math.round((0.299 * r + 0.587 * g + 0.114 * b) * (a / 255)));
}

function hasTransparency(img: RGBAImage): boolean {
  const n = img.width * img.height;
  let transparent = 0;
  for (let i = 0; i < n; i++) if (img.data[i * 4 + 3] < 128) transparent++;
  return transparent > n * 0.01;
}

function checkImage(img: RGBAImage) {
  if (img.width < 1 || img.height < 1 || img.data.length < img.width * img.height * 4) {
    throw new ModelParseError('Image is empty');
  }
}

/**
 * Relief: brightness becomes height, like an embossed tile. Works best for
 * logos, text, icons and height maps. In a photo, bright does not mean near,
 * so faces and objects come out stamped rather than truly 3D.
 */
export function imageToReliefMesh(img: RGBAImage, options: ReliefOptions = {}): Mesh {
  checkImage(img);
  const [gw, gh] = gridSize(img, options.resolution ?? 120);
  let heights = resizeGray(luminance(img), gw, gh, 'stretch');
  const smooth = Math.max(0, Math.round(options.smooth ?? 1));
  if (smooth > 0) heights = gaussianBlur(heights, smooth);

  const s = 2 / (Math.max(gw, gh) - 1);
  const depth = 2 * Math.max(0, options.depth ?? 0.25);
  const back = 2 * Math.max(0.005, options.base ?? 0.04);
  const ox = ((gw - 1) * s) / 2;
  const oy = ((gh - 1) * s) / 2;

  const positions: number[] = [];
  const indices: number[] = [];

  // Front surface: one vertex per grid sample.
  for (let j = 0; j < gh; j++) {
    for (let i = 0; i < gw; i++) {
      let h = heights.data[j * gw + i] / 255;
      if (options.invert) h = 1 - h;
      positions.push(i * s - ox, oy - j * s, -h * depth);
    }
  }
  const at = (i: number, j: number) => j * gw + i;
  for (let j = 0; j < gh - 1; j++) {
    for (let i = 0; i < gw - 1; i++) {
      const a = at(i, j), b = at(i + 1, j), c = at(i + 1, j + 1), d = at(i, j + 1);
      // Split along the diagonal with the smaller height change, so ridges stay sharp.
      const zac = Math.abs(positions[a * 3 + 2] - positions[c * 3 + 2]);
      const zbd = Math.abs(positions[b * 3 + 2] - positions[d * 3 + 2]);
      if (zac <= zbd) indices.push(a, b, c, a, c, d);
      else indices.push(a, b, d, b, c, d);
    }
  }

  // Walls and a flat back, around the border loop.
  const loop: number[] = [];
  for (let i = 0; i < gw; i++) loop.push(at(i, 0));
  for (let j = 1; j < gh; j++) loop.push(at(gw - 1, j));
  for (let i = gw - 2; i >= 0; i--) loop.push(at(i, gh - 1));
  for (let j = gh - 2; j > 0; j--) loop.push(at(0, j));

  const firstBack = positions.length / 3;
  for (const v of loop) positions.push(positions[v * 3], positions[v * 3 + 1], back);
  const centre = positions.length / 3;
  positions.push(0, 0, back);
  for (let k = 0; k < loop.length; k++) {
    const k2 = (k + 1) % loop.length;
    const t0 = loop[k], t1 = loop[k2], b0 = firstBack + k, b1 = firstBack + k2;
    indices.push(t0, b1, t1, t0, b0, b1);
    indices.push(centre, b1, b0);
  }

  return createMesh(positions, indices);
}

/**
 * Extrusion: the image's shape is cut out and given thickness, like a badge
 * or keychain. Best for logos and icons, especially PNGs with a transparent
 * background.
 */
export function imageToExtrudedMesh(img: RGBAImage, options: ExtrudeOptions = {}): Mesh {
  checkImage(img);
  const [gw, gh] = gridSize(img, options.resolution ?? 120);
  const mask = shapeMask(img, gw, gh, options);

  const s = 2 / Math.max(gw, gh);
  const half = Math.max(0.01, options.depth ?? 0.15);
  const zFront = -half, zBack = half;
  const ox = (gw * s) / 2;
  const oy = (gh * s) / 2;

  const positions: number[] = [];
  const indices: number[] = [];
  const vertexIds = new Map<number, number>();
  // Corner (i, j) of the cell grid on the front (layer 0) or back (layer 1).
  const corner = (i: number, j: number, layer: 0 | 1) => {
    const key = ((j * (gw + 1) + i) << 1) | layer;
    let id = vertexIds.get(key);
    if (id === undefined) {
      id = positions.length / 3;
      positions.push(i * s - ox, oy - j * s, layer === 0 ? zFront : zBack);
      vertexIds.set(key, id);
    }
    return id;
  };
  const quad = (a: number, b: number, c: number, d: number) => indices.push(a, b, c, a, c, d);
  const filled = (i: number, j: number) => i >= 0 && j >= 0 && i < gw && j < gh && mask[j * gw + i] === 1;

  let any = false;
  for (let j = 0; j < gh; j++) {
    // Front and back: one quad per horizontal run of filled cells.
    let i = 0;
    while (i < gw) {
      if (!filled(i, j)) { i++; continue; }
      any = true;
      const start = i;
      while (i < gw && filled(i, j)) i++;
      quad(corner(start, j, 0), corner(i, j, 0), corner(i, j + 1, 0), corner(start, j + 1, 0));
      quad(corner(start, j, 1), corner(start, j + 1, 1), corner(i, j + 1, 1), corner(i, j, 1));
    }
    // Left/right walls where a cell's horizontal neighbour is empty.
    for (let x = 0; x <= gw; x++) {
      if (filled(x - 1, j) !== filled(x, j)) {
        quad(corner(x, j, 0), corner(x, j + 1, 0), corner(x, j + 1, 1), corner(x, j, 1));
      }
    }
  }
  if (!any) {
    throw new ModelParseError('No shape found in the image. Try another threshold or turn on Invert.');
  }
  // Top/bottom walls, merged along x.
  for (let y = 0; y <= gh; y++) {
    let x = 0;
    while (x < gw) {
      if (filled(x, y - 1) === filled(x, y)) { x++; continue; }
      const start = x;
      const kind = filled(x, y);
      while (x < gw && filled(x, y - 1) !== filled(x, y) && filled(x, y) === kind) x++;
      quad(corner(start, y, 0), corner(x, y, 0), corner(x, y, 1), corner(start, y, 1));
    }
  }

  return createMesh(positions, indices);
}

/** 1 where the shape is, 0 elsewhere, on a gw x gh grid. */
export function shapeMask(img: RGBAImage, gw: number, gh: number, options: ExtrudeOptions = {}): Uint8Array {
  const source = options.source ?? 'auto';
  const useAlpha = source === 'alpha' || (source === 'auto' && hasTransparency(img));
  const mask = new Uint8Array(gw * gh);

  if (useAlpha) {
    const alpha = resizeGray(channel(img, (_r, _g, _b, a) => a), gw, gh, 'stretch');
    for (let k = 0; k < mask.length; k++) mask[k] = alpha.data[k] >= 128 ? 1 : 0;
  } else {
    const gray = resizeGray(luminance(img), gw, gh, 'stretch');
    const threshold = options.threshold ?? 128;
    // The border is taken as background: if it is light, the shape is the dark part.
    let borderSum = 0, borderCount = 0;
    for (let i = 0; i < gw; i++) { borderSum += gray.data[i] + gray.data[(gh - 1) * gw + i]; borderCount += 2; }
    for (let j = 0; j < gh; j++) { borderSum += gray.data[j * gw] + gray.data[j * gw + gw - 1]; borderCount += 2; }
    const darkShape = borderSum / borderCount >= threshold;
    for (let k = 0; k < mask.length; k++) {
      const dark = gray.data[k] < threshold;
      mask[k] = dark === darkShape ? 1 : 0;
    }
  }

  if (options.invert) for (let k = 0; k < mask.length; k++) mask[k] ^= 1;
  return mask;
}
