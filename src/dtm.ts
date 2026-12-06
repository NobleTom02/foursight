// Terrain grid: row-major from the south-west corner (x0,y0), bilinear lookup.
export interface Dtm { x0: number; y0: number; cell: number; cols: number; rows: number; data: number[]; noData?: number }
export type Terrain = (x: number, y: number) => number;

export function zAt(d: Dtm | null, x: number, y: number, fallback = 0): number {
  if (!d) return fallback;
  const fx = (x - d.x0) / d.cell, fy = (y - d.y0) / d.cell, i = Math.floor(fx), j = Math.floor(fy);
  if (i < 0 || j < 0 || i >= d.cols - 1 || j >= d.rows - 1) return fallback;
  const v = (a: number, b: number) => d.data[b * d.cols + a];
  const a = v(i, j), b = v(i + 1, j), c = v(i, j + 1), e = v(i + 1, j + 1);
  if (a === d.noData || b === d.noData || c === d.noData || e === d.noData) return fallback;
  const tx = fx - i, ty = fy - j;
  return a * (1 - tx) * (1 - ty) + b * tx * (1 - ty) + c * (1 - tx) * ty + e * tx * ty;
}
