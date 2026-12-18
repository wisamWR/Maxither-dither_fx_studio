import type { TextResult } from '../types.js';
import type { Mesh } from './mesh.js';

/** Dark to bright. The first character is used for empty space. */
export const DEFAULT_3D_CHARSET = ' .,-~:;=!*#$@';

export interface Rotation3D {
  /** Radians around each axis. Applied in the order Y, X, Z. */
  x: number;
  y: number;
  z: number;
}

export interface Ascii3DConfig {
  /** Output width in characters. */
  cols: number;
  /** Output height in characters. Defaults to a square-looking frame. */
  rows?: number;
  /** Characters from dark to bright; the first one is the background. */
  charset?: string;
  rotation: Rotation3D;
  /** 1 fits a unit-radius model to the frame; larger values zoom in. */
  zoom?: number;
  /** Camera distance from the model centre, in model units. Lower = stronger perspective. */
  distance?: number;
  /** Direction towards the light, in view space (x right, y up, -z towards the viewer). */
  light?: [number, number, number];
  /** Minimum brightness of a surface facing away from the light, 0..1. */
  ambient?: number;
  /** Character cell height divided by width. Monospace fonts are about 2. */
  cellAspect?: number;
  /** Samples per character along each axis, for smoother edges. */
  supersample?: number;
  /** Swap dark and bright. */
  invert?: boolean;
}

export interface Ascii3DFrame extends TextResult {
  /** Per-cell brightness 0..1 (row-major); 0 where nothing was drawn. */
  intensity: Float32Array;
}

const DEFAULT_LIGHT: [number, number, number] = [-0.5, 0.6, -0.65];

/**
 * Render a mesh to ASCII with a z-buffer and flat (per-face) lighting.
 * Faces are lit from both sides, so meshes with inconsistent winding still
 * render correctly.
 */
export function renderMeshAscii(mesh: Mesh, config: Ascii3DConfig): Ascii3DFrame {
  const cols = Math.max(1, Math.floor(config.cols));
  const cellAspect = config.cellAspect ?? 2;
  const rows = Math.max(1, Math.floor(config.rows ?? Math.round(cols / cellAspect)));
  const charset = config.charset && config.charset.length >= 2 ? config.charset : DEFAULT_3D_CHARSET;
  const ss = Math.max(1, Math.min(4, Math.floor(config.supersample ?? 2)));
  const zoom = config.zoom ?? 1;
  const distance = Math.max(1.2, config.distance ?? 3.5);
  const ambient = clamp01(config.ambient ?? 0.15);
  const L = normalize3(config.light ?? DEFAULT_LIGHT);

  const W = cols * ss;
  const H = rows * ss;
  const depth = new Float32Array(W * H); // 1/z, 0 = empty
  const shade = new Float32Array(W * H);

  // Pixels are cellAspect times taller than wide. Fit a unit sphere into the
  // smaller of the frame's width and its height in width units, with a margin
  // because perspective makes the near side look bigger.
  const halfExtent = Math.min(W, H * cellAspect) / 2;
  const scale = halfExtent * 0.85 * zoom;
  const cx = W / 2, cy = H / 2;

  const m = rotationMatrix(config.rotation);
  const p = mesh.positions;
  const vertexCount = p.length / 3;
  const sx = new Float32Array(vertexCount);
  const sy = new Float32Array(vertexCount);
  const vz = new Float32Array(vertexCount);
  const vx = new Float32Array(vertexCount);
  const vy = new Float32Array(vertexCount);

  for (let i = 0; i < vertexCount; i++) {
    const x = p[i * 3], y = p[i * 3 + 1], z = p[i * 3 + 2];
    const rx = m[0] * x + m[1] * y + m[2] * z;
    const ry = m[3] * x + m[4] * y + m[5] * z;
    const rz = m[6] * x + m[7] * y + m[8] * z + distance;
    vx[i] = rx; vy[i] = ry; vz[i] = rz;
    const persp = distance / rz;
    sx[i] = cx + rx * persp * scale;
    sy[i] = cy - (ry * persp * scale) / cellAspect;
  }

  const idx = mesh.indices;
  const near = 0.05;
  for (let t = 0; t < idx.length; t += 3) {
    const a = idx[t], b = idx[t + 1], c = idx[t + 2];
    if (vz[a] <= near || vz[b] <= near || vz[c] <= near) continue;

    // Face normal in view space, flipped to face the camera (two-sided).
    const e1x = vx[b] - vx[a], e1y = vy[b] - vy[a], e1z = vz[b] - vz[a];
    const e2x = vx[c] - vx[a], e2y = vy[c] - vy[a], e2z = vz[c] - vz[a];
    let nx = e1y * e2z - e1z * e2y;
    let ny = e1z * e2x - e1x * e2z;
    let nz = e1x * e2y - e1y * e2x;
    const nl = Math.hypot(nx, ny, nz);
    if (nl === 0) continue;
    nx /= nl; ny /= nl; nz /= nl;
    // The camera looks along +z from the origin; a front face points towards it.
    if (nx * vx[a] + ny * vy[a] + nz * vz[a] > 0) { nx = -nx; ny = -ny; nz = -nz; }
    const lambert = Math.max(0, nx * L[0] + ny * L[1] + nz * L[2]);
    const lit = ambient + (1 - ambient) * lambert;

    rasterTriangle(
      sx[a], sy[a], 1 / vz[a],
      sx[b], sy[b], 1 / vz[b],
      sx[c], sy[c], 1 / vz[c],
      lit, W, H, depth, shade,
    );
  }

  // Average samples per character; empty samples count as 0 so edges fade.
  const intensity = new Float32Array(cols * rows);
  const lines: string[] = new Array(rows);
  const levels = charset.length - 1;
  const area = ss * ss;
  for (let r = 0; r < rows; r++) {
    let line = '';
    for (let c = 0; c < cols; c++) {
      let sum = 0;
      let covered = 0;
      for (let y = r * ss; y < (r + 1) * ss; y++) {
        for (let x = c * ss; x < (c + 1) * ss; x++) {
          const k = y * W + x;
          if (depth[k] > 0) { sum += shade[k]; covered++; }
        }
      }
      let v = sum / area;
      if (config.invert && covered > 0) v = 1 - v;
      intensity[r * cols + c] = covered > 0 ? v : 0;
      line += covered > 0
        ? charset[Math.min(levels, 1 + Math.floor(v * levels))]
        : charset[0];
    }
    lines[r] = line;
  }

  return { text: lines.join('\n'), rows, cols, intensity };
}

function rasterTriangle(
  x0: number, y0: number, w0: number,
  x1: number, y1: number, w1: number,
  x2: number, y2: number, w2: number,
  lit: number, W: number, H: number,
  depth: Float32Array, shade: Float32Array,
) {
  const area = (x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0);
  if (area === 0) return;
  const minX = Math.max(0, Math.floor(Math.min(x0, x1, x2)));
  const maxX = Math.min(W - 1, Math.ceil(Math.max(x0, x1, x2)));
  const minY = Math.max(0, Math.floor(Math.min(y0, y1, y2)));
  const maxY = Math.min(H - 1, Math.ceil(Math.max(y0, y1, y2)));
  if (minX > maxX || minY > maxY) return;

  const inv = 1 / area;
  for (let y = minY; y <= maxY; y++) {
    const py = y + 0.5;
    for (let x = minX; x <= maxX; x++) {
      const px = x + 0.5;
      // Barycentric weights; their sign matches the triangle's winding.
      const b0 = ((x1 - px) * (y2 - py) - (x2 - px) * (y1 - py)) * inv;
      const b1 = ((x2 - px) * (y0 - py) - (x0 - px) * (y2 - py)) * inv;
      const b2 = 1 - b0 - b1;
      if (b0 < 0 || b1 < 0 || b2 < 0) continue;
      const w = b0 * w0 + b1 * w1 + b2 * w2; // 1/z interpolates linearly on screen
      const k = y * W + x;
      if (w > depth[k]) {
        depth[k] = w;
        shade[k] = lit;
      }
    }
  }
}

/** Row-major 3x3 rotation: Z * X * Y (Y is applied first). */
export function rotationMatrix(r: Rotation3D): Float64Array {
  const cx = Math.cos(r.x), sx = Math.sin(r.x);
  const cy = Math.cos(r.y), sy = Math.sin(r.y);
  const cz = Math.cos(r.z), sz = Math.sin(r.z);
  // X * Y
  const a00 = cy, a01 = 0, a02 = sy;
  const a10 = sx * sy, a11 = cx, a12 = -sx * cy;
  const a20 = -cx * sy, a21 = sx, a22 = cx * cy;
  // Z * (X * Y)
  return Float64Array.of(
    cz * a00 - sz * a10, cz * a01 - sz * a11, cz * a02 - sz * a12,
    sz * a00 + cz * a10, sz * a01 + cz * a11, sz * a02 + cz * a12,
    a20, a21, a22,
  );
}

function normalize3(v: [number, number, number]): [number, number, number] {
  const l = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
}

function clamp01(v: number): number {
  return Math.min(1, Math.max(0, v));
}
