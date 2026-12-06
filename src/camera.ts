// Oblique photo camera model, recovered from the legacy client (obWorld2Pic / obPic2World).
// World: x east, y north, z up. Internally depth = Qz - Z, so the camera looks down +depth.
// q = rotation rows (camera right, image-up, depth axis). Pixel (col,row) = (m, -n).
import type { Terrain } from "./dtm.ts";

export interface Photo {
  id: string; date: string; url?: string;
  Qx: number; Qy: number; Qz: number;            // camera centre (old Qxorg/Qyorg/Qzorg)
  q: number[];                                   // q11..q33 row-major
  fpc: number; scale: number; x0: number; y0: number; // focal, QScale, QPicX0, QPicY0
  width: number; height: number;
  k1?: number; k2?: number; k3?: number;         // radial distortion
}
export type V3 = { x: number; y: number; z: number };
const D2R = Math.PI / 180;

/** Project a world point; null if behind the camera. Not clipped to the image. */
export function project(p: Photo, x: number, y: number, z: number) {
  const dx = x - p.Qx, dy = y - p.Qy, dz = p.Qz - z, q = p.q;
  const Z = q[6] * dx + q[7] * dy + q[8] * dz;
  if (Z <= 0) return null;
  const u = (p.fpc * (q[0] * dx + q[1] * dy + q[2] * dz)) / Z, v = (p.fpc * (q[3] * dx + q[4] * dy + q[5] * dz)) / Z;
  const r2 = u * u + v * v, d = (p.k1 ?? 0) * r2 + (p.k2 ?? 0) * r2 * r2 + (p.k3 ?? 0) * r2 ** 3;
  return { col: (u + u * d) * p.scale + p.x0, row: -((v + v * d) * p.scale + p.y0), depth: Z };
}

export function worldToPixel(p: Photo, x: number, y: number, z: number, margin = 0) {
  const r = project(p, x, y, z);
  return r && r.col >= -margin && r.col < p.width + margin && r.row >= -margin && r.row < p.height + margin ? r : null;
}

/** Pixel -> world ray (origin, unit direction). Distortion is ignored (small; ponytail: iterate if lenses are strong). */
export function pixelRay(p: Photo, col: number, row: number) {
  const u = (col - p.x0) / p.scale, v = (-row - p.y0) / p.scale, q = p.q;
  const d = [0, 1, 2].map(i => q[i] * u + q[3 + i] * v + q[6 + i] * p.fpc);
  const len = Math.hypot(d[0], d[1], d[2]);
  return { o: [p.Qx, p.Qy, p.Qz], d: [d[0] / len, d[1] / len, -d[2] / len] };
}

/** Where the pixel's ray meets the terrain. March then bisect. null if it never hits (sky). */
export function pixelToGround(p: Photo, col: number, row: number, terrain: Terrain): V3 | null {
  const { o, d } = pixelRay(p, col, row);
  if (d[2] >= -1e-4) return null;
  const f = (t: number) => o[2] + d[2] * t - terrain(o[0] + d[0] * t, o[1] + d[1] * t);
  let a = 0, t = 0;
  while (t < 20000) {
    const h = f(t);
    if (h <= 0) { let lo = a, hi = t; for (let i = 0; i < 40; i++) { const m = (lo + hi) / 2; f(m) > 0 ? (lo = m) : (hi = m); }
      t = (lo + hi) / 2; return { x: o[0] + d[0] * t, y: o[1] + d[1] * t, z: o[2] + d[2] * t }; }
    a = t; t += Math.min(500, Math.max(1, h * 0.5)); // ponytail: step can skip a sharp peak on rough DTMs
  }
  return null;
}

/** Height z above (x,y) whose projection is nearest the clicked pixel (vertical-line search). */
export function heightFromPixel(p: Photo, col: number, row: number, x: number, y: number, zBase: number): number | null {
  const cost = (z: number) => { const r = project(p, x, y, z); return r ? Math.hypot(r.col - col, r.row - row) : 1e9; };
  let lo = zBase - 20, hi = zBase + 500;
  for (let i = 0; i < 80; i++) { const a = lo + (hi - lo) / 3, b = hi - (hi - lo) / 3; cost(a) < cost(b) ? (hi = b) : (lo = a); }
  const z = (lo + hi) / 2;
  return cost(z) < 1e8 ? z : null;
}

/** Ground polygon seen by the photo (corners clipped to 3 km when they point at the sky). */
export function footprint(p: Photo, terrain: Terrain): V3[] {
  return [[0, 0], [p.width, 0], [p.width, p.height], [0, p.height]].map(([c, r]) => {
    const g = pixelToGround(p, c, r, terrain);
    if (g) return g;
    const { o, d } = pixelRay(p, c, r), h = Math.hypot(d[0], d[1]) || 1;
    return { x: o[0] + (d[0] / h) * 3000, y: o[1] + (d[1] / h) * 3000, z: 0 };
  });
}

/** Camera at (x,y,z) heading `az` deg (0 = north, clockwise), looking `dep` deg below horizon (90 = nadir). */
export function makePhoto(id: string, x: number, y: number, z: number, az: number, dep: number, date = "2024-01-01", w = 640, h = 480, fov = 55): Photo {
  const A = az * D2R, T = dep * D2R;
  const f = [Math.cos(T) * Math.sin(A), Math.cos(T) * Math.cos(A), Math.sin(T)];
  let r = [Math.cos(A), -Math.sin(A), 0];
  const cross = (a: number[], b: number[]) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  let up = cross(f, r);
  if (up[2] > 0) up = up.map(c => -c);
  if (Math.abs(f[2]) > 0.999) { r = [1, 0, 0]; up = [0, 1, 0]; } // nadir: image-up = north
  const scale = w / 2 / Math.tan((fov * D2R) / 2);
  return { id, date, Qx: x, Qy: y, Qz: z, q: [...r, ...up, ...f], fpc: 1, scale, x0: w / 2, y0: -h / 2, width: w, height: h };
}

/** Camera at C aimed at T. */
export function lookAt(id: string, c: V3, t: V3, date: string, w = 640, h = 480, fov = 55): Photo {
  const hd = Math.hypot(t.x - c.x, t.y - c.y);
  return makePhoto(id, c.x, c.y, c.z, hd < 1e-6 ? 0 : Math.atan2(t.x - c.x, t.y - c.y) / D2R, Math.atan2(c.z - t.z, hd) / D2R, date, w, h, fov);
}
