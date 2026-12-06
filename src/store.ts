import type { Photo, V3 } from "./camera.ts";
import type { Dtm } from "./dtm.ts";
import { zAt } from "./dtm.ts";
import { locate, groupFlights, flightMap, rank, NADIR, type Cand, type Sort } from "./obliques.ts";

export interface LayerDef { name: string; url: string; color?: string; fill?: string; width?: number; labelField?: string; overObliques?: boolean }
export interface Project {
  name: string; title?: string; epsg: string; proj4?: string; extent: [number, number, number, number];
  flyingAzimuth: number; photos: string; dtm?: string; search?: string; coverage?: string; groundZ?: number;
  layers: LayerDef[]; base?: string; orthos?: { name: string; type: "xyz" | "geotiff"; url: string }[]; photoBase?: string;
  start?: [number, number]; // point to open on
}
export interface Settings {
  footprint: boolean; counts: boolean; dtm: boolean; coverage: boolean; crosshair: boolean; layersOverObliques: boolean; resolutionGrid: boolean; showNadir: boolean;
  eightDirections: boolean; nadirAngle: number; sort: Sort; groupDays: number; units: "metric" | "imperial"; lang: string; basemap: "osm" | "imagery" | "none"; syncWindows: boolean;
  brightness: number; contrast: number; filter: "none" | "gray" | "invert" | "sharpen";
}
export type Tool = "pan" | "locate" | "xyz" | "dist" | "height" | "area" | "perim" | "line" | "circle" | "rect" | "tri" | "arrow" | "text";
export type Item = { id: number; kind: Tool; pts: V3[]; color: string; text?: string; value?: number; unit?: "m" | "m2"; extra?: string; photo?: string; at: string; remarks: string; saved: boolean };

export const defaults: Settings = { footprint: false, counts: false, dtm: false, coverage: false, crosshair: true, layersOverObliques: true, resolutionGrid: false, showNadir: true,
  eightDirections: false, nadirAngle: 10, sort: "date", groupDays: 7, units: "metric", lang: "en", basemap: "osm", syncWindows: false, brightness: 100, contrast: 100, filter: "none" };

export interface Feat { properties: Record<string, unknown>; geometry: { type: string; coordinates: any }; bbox: [number, number, number, number] }
export interface Vec { def: LayerDef; features: Feat[] }
export const S = {
  vectors: [] as Vec[], coverage: null as any, project: null as Project | null, photos: [] as Photo[], dtm: null as Dtm | null,
  pt: null as V3 | null, cands: Array.from({ length: 9 }, () => [] as Cand[]), sel: Array(9).fill(0) as number[],
  filter: { flights: null as Set<number> | null, dirs: null as Set<number> | null },
  tool: "pan" as Tool, draft: [] as V3[], items: [] as Item[], settings: { ...defaults } as Settings,
  mode: "split" as "map" | "split" | "photos", focus: null as number | null, color: "#ff2d95", nextId: 1,
};
type Ev = "data" | "point" | "sel" | "draft" | "items" | "settings" | "mode" | "tool";
const hs: Record<string, (() => void)[]> = {};
export const on = (e: Ev, f: () => void) => (hs[e] ??= []).push(f);
export const emit = (e: Ev) => hs[e]?.forEach(f => f());

export const terrain = (x: number, y: number) => zAt(S.dtm, x, y, S.project?.groundZ ?? 0);
const key = (k: string) => `obl:${S.project?.name}:${k}`;
const load = <T>(k: string, d: T): T => { try { return JSON.parse(localStorage.getItem(key(k)) ?? "") ?? d; } catch { return d; } };
export const save = (k: string, v: unknown) => localStorage.setItem(key(k), JSON.stringify(v));

export function loadSettings() { S.settings = { ...defaults, ...JSON.parse(localStorage.getItem("obl:settings") ?? "{}") }; }
export function saveSettings() { localStorage.setItem("obl:settings", JSON.stringify(S.settings)); emit("settings"); }
export function loadItems() { S.items = load<Item[]>("items", []); S.nextId = Math.max(0, ...S.items.map(i => i.id)) + 1; }
export function saveItems() { save("items", S.items); emit("items"); }

/** All photos covering the current point, filtered and ranked per direction. */
export function recompute(keepFlight = true) {
  const old = S.cands.map((c, d) => c[S.sel[d]]?.flight);
  if (!S.pt || !S.project) { S.cands = Array.from({ length: 9 }, () => []); emit("point"); return; }
  const { settings: s, pt } = S;
  let c = locate(S.photos, pt.x, pt.y, pt.z, { flyingAzimuth: S.project.flyingAzimuth, nadirAngle: s.nadirAngle, eight: s.eightDirections });
  groupFlights(c, s.groupDays, flightMap(S.photos.map(p => Math.floor(Date.parse(p.date) / 864e5)), s.groupDays));
  if (!s.showNadir) c = c.filter(x => x.dir !== NADIR);
  if (S.filter.flights) c = c.filter(x => S.filter.flights!.has(x.flight));
  if (S.filter.dirs) c = c.filter(x => S.filter.dirs!.has(x.dir));
  S.cands = rank(c, s.sort);
  S.sel = S.cands.map((l, d) => { const i = keepFlight ? l.findIndex(x => x.flight === old[d]) : -1; return Math.max(0, i); });
  emit("point");
}

export function setPoint(p: { x: number; y: number; z?: number }) {
  S.pt = { x: p.x, y: p.y, z: p.z ?? terrain(p.x, p.y) };
  recompute();
}
export const cur = (dir: number) => S.cands[dir]?.[S.sel[dir]] ?? null;
export function select(dir: number, i: number) {
  const n = S.cands[dir].length; if (!n) return;
  S.sel[dir] = (i + n) % n; emit("sel");
}
