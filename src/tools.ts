// Measuring / drawing: click handling, geometry, values, exports.
import { pixelToGround, heightFromPixel, type V3 } from "./camera.ts";
import type { Cand } from "./obliques.ts";
import { S, emit, saveItems, setPoint, terrain, type Item, type Tool } from "./store.ts";
import { t } from "./i18n.ts";

export const MEASURES: Tool[] = ["dist", "height", "area", "perim"];
const NEED: Partial<Record<Tool, number>> = { dist: 2, height: 2, circle: 2, rect: 2, arrow: 2, tri: 3, text: 1 };
const MIN: Partial<Record<Tool, number>> = { area: 3, perim: 3, line: 2 };

export function toast(msg: string, ms = 3500) {
  const el = document.getElementById("toast")!; el.textContent = msg; el.hidden = false;
  clearTimeout((toast as any).h); (toast as any).h = setTimeout(() => (el.hidden = true), ms);
}

const xy = (a: V3, b: V3) => Math.hypot(b.x - a.x, b.y - a.y);
const shoelace = (p: V3[]) => Math.abs(p.reduce((s, a, i) => { const b = p[(i + 1) % p.length]; return s + a.x * b.y - b.x * a.y; }, 0)) / 2;
export function valueOf(kind: Tool, pts: V3[]): { value: number; unit: "m" | "m2"; extra?: string } | null {
  switch (kind) {
    case "dist": return { value: xy(pts[0], pts[1]), unit: "m", extra: `3D ${fmt(Math.hypot(xy(pts[0], pts[1]), pts[1].z - pts[0].z), "m")}` };
    case "height": return { value: pts[1].z - pts[0].z, unit: "m" };
    case "area": return { value: shoelace(pts), unit: "m2" };
    case "perim": return { value: pts.reduce((s, a, i) => s + xy(a, pts[(i + 1) % pts.length]), 0), unit: "m" };
    default: return null;
  }
}
export function fmt(v: number, unit: "m" | "m2") {
  const imp = S.settings.units === "imperial";
  if (unit === "m") return imp ? `${(v * 3.28084).toFixed(2)} ft` : `${v.toFixed(2)} m`;
  return imp ? `${(v * 10.7639).toFixed(1)} ft²` : v >= 1e6 ? `${(v / 1e6).toFixed(3)} km²` : `${v.toFixed(1)} m²`;
}

/** Densify so straight world edges follow the terrain when projected. */
export function densify(pts: V3[], closed: boolean, step = 8): V3[] {
  const out: V3[] = [], n = closed ? pts.length : pts.length - 1;
  for (let i = 0; i < n; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length], k = Math.min(60, Math.max(1, Math.ceil(xy(a, b) / step)));
    for (let j = 0; j < k; j++) { const f = j / k, x = a.x + (b.x - a.x) * f, y = a.y + (b.y - a.y) * f; out.push({ x, y, z: terrain(x, y) + 0.1 }); }
  }
  const l = pts[pts.length - 1]; out.push(closed ? out[0] : { ...l, z: terrain(l.x, l.y) + 0.1 });
  return out;
}

/** Polylines to draw for an item (world coordinates). */
export function lines(kind: Tool, pts: V3[]): V3[][] {
  const g = (p: V3[], c = false) => densify(p, c);
  switch (kind) {
    case "dist": case "height": return pts.length > 1 ? [pts] : [];
    case "area": case "perim": return pts.length > 2 ? [[...pts, pts[0]]] : [pts];
    case "line": return pts.length > 1 ? [g(pts)] : [];
    case "tri": return pts.length > 2 ? [g(pts, true)] : pts.length > 1 ? [g(pts)] : [];
    case "circle": { if (pts.length < 2) return []; const r = xy(pts[0], pts[1]);
      return [Array.from({ length: 73 }, (_, i) => { const a = (i / 72) * 2 * Math.PI, x = pts[0].x + r * Math.cos(a), y = pts[0].y + r * Math.sin(a); return { x, y, z: terrain(x, y) + 0.1 }; })]; }
    case "rect": { if (pts.length < 2) return []; const [a, b] = pts; return [g([a, { ...a, x: b.x }, b, { ...a, y: b.y }], true)]; }
    case "arrow": { if (pts.length < 2) return []; const [a, b] = pts, L = xy(a, b), ang = Math.atan2(a.y - b.y, a.x - b.x), h = (s: number) => ({ x: b.x + 0.2 * L * Math.cos(ang + s), y: b.y + 0.2 * L * Math.sin(ang + s), z: b.z });
      return [g([a, b]), g([h(0.45), b, h(-0.45)])]; }
    default: return [];
  }
}

export function finish(photo?: string) {
  const k = S.tool, d = S.draft;
  if (d.length > 1 && Math.hypot(xy(d[d.length - 1], d[d.length - 2]), d[d.length - 1].z - d[d.length - 2].z) < 0.05) d.pop(); // dblclick = two clicks
  if (d.length < (NEED[k] ?? MIN[k] ?? 99)) { cancel(); return; }
  const v = valueOf(k, d);
  let text: string | undefined;
  if (k === "text") { text = prompt(t("Free text")) ?? ""; if (!text) { cancel(); return; } }
  const it: Item = { id: S.nextId++, kind: k, pts: [...d], color: S.color, text, ...(v ?? {}), photo, at: new Date().toISOString(), remarks: "", saved: true };
  S.items.push(it); S.draft = [];
  saveItems(); emit("draft");
  if (v) toast(`${t("Measure Result")}: ${fmt(v.value, v.unit)}${v.extra ? "  (" + v.extra + ")" : ""}`);
}
export function cancel() { S.draft = []; emit("draft"); }

export function click(c: Cand, col: number, row: number) {
  const k = S.tool, p = c.photo;
  if (k === "pan") return;
  const g = pixelToGround(p, col, row, terrain);
  if (k === "locate" || k === "xyz") {
    if (!g) return toast(t("Terrain missing at the requested point"));
    if (k === "locate") setPoint(g); else toast(`X ${g.x.toFixed(2)}   Y ${g.y.toFixed(2)}   Z ${g.z.toFixed(2)}`);
    return;
  }
  let pt = g;
  if (k === "height") {
    if (S.draft.length === 1) { const b = S.draft[0], z = heightFromPixel(p, col, row, b.x, b.y, b.z); pt = z === null ? null : { x: b.x, y: b.y, z }; }
  }
  if (!pt) return toast(t("Terrain missing at the requested point"));
  S.draft.push(pt); emit("draft");
  if (k === "height" && S.draft.length === 1) toast(t("Click on the top point only"), 2500);
  if (S.draft.length >= (NEED[k] ?? Infinity)) finish(p.id);
}

export const clearAll = () => { S.items = []; S.draft = []; saveItems(); emit("draft"); };

const q = (s: string) => `"${s.replace(/"/g, '""')}"`;
export function csv(items: Item[]) {
  const head = ["date", "project", "result", "type", "source", "coords", "remarks"].join(",");
  return "\uFEFF" + [head, ...items.map(i => [i.at.slice(0, 19).replace("T", " "), S.project?.name, i.value === undefined ? "" : fmt(i.value, i.unit!), i.kind, i.photo ?? "",
    `${i.pts[0].x.toFixed(2)} ${i.pts[0].y.toFixed(2)}`, i.remarks].map(v => q(String(v ?? ""))).join(","))].join("\r\n");
}
export function geojson(items: Item[]) {
  return { type: "FeatureCollection", features: items.map(i => {
    const poly = i.kind === "area" || i.kind === "tri" || i.kind === "rect" || i.kind === "circle", ls = lines(i.kind, i.pts)[0] ?? i.pts;
    const c = ls.map(p => [p.x, p.y, p.z]);
    const geometry = i.kind === "text" ? { type: "Point", coordinates: c[0] } : poly ? { type: "Polygon", coordinates: [[...c, c[0]]] } : { type: "LineString", coordinates: c };
    return { type: "Feature", properties: { id: i.id, kind: i.kind, value: i.value, unit: i.unit, text: i.text, remarks: i.remarks, date: i.at }, geometry };
  }) };
}
export function download(name: string, data: BlobPart, type = "text/plain") {
  const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([data], { type })); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
