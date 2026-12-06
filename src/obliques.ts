// Which photos see a point, which side they look from, and how to rank them (replaces server method01).
import { worldToPixel, type Photo } from "./camera.ts";

export const NADIR = 8; // direction index; 0..3 (or 0..7 in 8-way mode) = sectors from flyingAzimuth, clockwise
export interface Cand { photo: Photo; col: number; row: number; dir: number; bearing: number; day: number; flight: number; score: number; res: number; dist: number; elev: number }
export interface LocateOpt { flyingAzimuth: number; nadirAngle: number; eight?: boolean }

/** All photos whose image contains the 3D point, tagged with the side they look from. */
export function locate(photos: Photo[], x: number, y: number, z: number, o: LocateOpt): Cand[] {
  const out: Cand[] = [];
  for (const p of photos) {
    const r = worldToPixel(p, x, y, z);
    if (!r) continue;
    const dx = p.Qx - x, dy = p.Qy - y, dz = p.Qz - z, hd = Math.hypot(dx, dy);
    const bearing = (Math.atan2(dx, dy) * 180 / Math.PI + 360) % 360;
    const elev = Math.atan2(dz, hd) * 180 / Math.PI;
    const step = o.eight ? 45 : 90;
    const tilt = 90 - Math.asin(Math.min(1, p.q[8])) * 180 / Math.PI; // camera axis off straight-down
    const dir = tilt < o.nadirAngle ? NADIR : Math.round((((bearing - o.flyingAzimuth) % 360 + 360) % 360) / step) % (360 / step);
    const dist = Math.hypot(hd, dz);
    out.push({ photo: p, col: r.col, row: r.row, dir, bearing, elev, dist, day: Math.floor(Date.parse(p.date) / 864e5), flight: 0,
      score: Math.hypot(r.col - p.width / 2, r.row - p.height / 2) / (p.width / 2), res: dist / (p.fpc * p.scale) });
  }
  return out;
}

/** Merge photo days closer than `gapDays` into one flight; maps each day to the first day of its flight. */
export function flightMap(days: Iterable<number>, gapDays: number) {
  const sorted = [...new Set(days)].sort((a, b) => a - b), key = new Map<number, number>();
  let start = sorted[0];
  sorted.forEach((d, i) => { if (i > 0 && d - sorted[i - 1] >= gapDays) start = d; key.set(d, start); });
  return key;
}
export function groupFlights(c: Cand[], gapDays: number, key = flightMap(c.map(x => x.day), gapDays)) { c.forEach(x => (x.flight = key.get(x.day) ?? x.day)); }

export type Sort = "date" | "resolution" | "center";
/** Newest flight first; ties broken by centre distance (or resolution). Returns candidates per direction. */
export function rank(c: Cand[], sort: Sort, dirs = 9): Cand[][] {
  const by: Cand[][] = Array.from({ length: dirs }, () => []);
  for (const x of c) by[x.dir]?.push(x);
  for (const l of by) l.sort((a, b) => sort === "center" ? a.score - b.score : b.flight - a.flight || (sort === "resolution" ? a.res - b.res : a.score - b.score));
  return by;
}

const NAMES = ["North", "North-East", "East", "South-East", "South", "South-West", "West", "North-West"];
/** Display name of the side photo `dir` looks from. Uses the compass name when aligned, otherwise degrees. */
export function dirName(dir: number, fa: number, eight = false) {
  if (dir === NADIR) return "Nadir";
  const az = (fa + dir * (eight ? 45 : 90)) % 360;
  return az % 45 === 0 ? NAMES[az / 45] : `${az}°`;
}
