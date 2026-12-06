// Synthetic demo world (terrain + boxes + roads), ray-traced through each Photo's camera.
import { pixelRay, type Photo } from "./camera.ts";
export const hill = (x: number, y: number) => 6 + 5 * Math.sin(x / 60) * Math.cos(y / 70);
// [x0,y0,x1,y1,height above local terrain,rgb,name]
export const BOXES: [number, number, number, number, number, number[], string][] = [
  [-60, -40, -10, 20, 45, [200, 90, 70], "Red Tower"], [20, -20, 70, 40, 80, [90, 140, 210], "Blue Tower"],
  [-30, 50, 30, 90, 25, [220, 190, 80], "Yellow Hall"], [-100, -100, -80, -20, 15, [110, 190, 120], "Green Shed"],
];
export const topZ = (b: (typeof BOXES)[number]) => hill((b[0] + b[2]) / 2, (b[1] + b[3]) / 2) + b[4];
export const ROADS = { main: { y: -60, x0: -250, x1: 250, w: 8 }, side: { x: 5, y0: -250, y1: 45, w: 6 } };
const SHADE = [0.85, 0.7, 0.6, 0.5, 1]; // faces: -x,+x,-y,+y,top

function ground(x: number, y: number) {
  const r = ROADS;
  if (Math.abs(y - r.main.y) < r.main.w / 2 && x > r.main.x0 && x < r.main.x1) return [80, 80, 86];
  if (Math.abs(x - r.side.x) < r.side.w / 2 && y > r.side.y0 && y < r.side.y1) return [80, 80, 86];
  const g = (Math.floor(x / 25) + Math.floor(y / 25)) & 1, k = 0.8 + (hill(x, y) - 1) / 40;
  return (g ? [58, 84, 56] : [66, 94, 62]).map(v => v * k);
}

function trace(o: number[], d: number[]): number[] {
  let best = Infinity, col = [18, 28, 48];
  if (d[2] < 0) { // march down to the terrain
    let t = 0;
    for (let i = 0; i < 400 && t < 6000; i++) {
      const h = o[2] + d[2] * t - hill(o[0] + d[0] * t, o[1] + d[1] * t);
      if (h < 0.05) { best = t; col = ground(o[0] + d[0] * t, o[1] + d[1] * t); break; }
      t += Math.max(0.4, h * 0.6);
    }
  }
  for (const b of BOXES) {
    const lo = [b[0], b[1], -30], hi = [b[2], b[3], topZ(b)];
    let tn = 0, tf = best, face = 4;
    for (let i = 0; i < 3 && tn <= tf; i++) {
      if (Math.abs(d[i]) < 1e-9) { if (o[i] < lo[i] || o[i] > hi[i]) tf = -1; continue; }
      let a = (lo[i] - o[i]) / d[i], c = (hi[i] - o[i]) / d[i];
      if (a > c) [a, c] = [c, a];
      if (a > tn) { tn = a; face = i === 2 ? 4 : i * 2 + (d[i] > 0 ? 0 : 1); }
      tf = Math.min(tf, c);
    }
    if (tn <= tf && tn < best) { best = tn; col = b[5].map(v => v * SHADE[face]); }
  }
  return col;
}

export function renderPhoto(p: Photo, c: HTMLCanvasElement) {
  c.width = p.width; c.height = p.height;
  const g = c.getContext("2d")!, img = g.createImageData(p.width, p.height);
  for (let r = 0; r < p.height; r++) for (let q = 0; q < p.width; q++) {
    const { o, d } = pixelRay(p, q + 0.5, r + 0.5), col = trace(o, d), i = (r * p.width + q) * 4;
    img.data[i] = col[0]; img.data[i + 1] = col[1]; img.data[i + 2] = col[2]; img.data[i + 3] = 255;
  }
  g.putImageData(img, 0, 0);
}
