import { S, emit, loadItems, recompute, setPoint, type Feat, type Project } from "./store.ts";

const json = <T>(u: string): Promise<T> => fetch(u).then(r => { if (!r.ok) throw new Error(`${u}: ${r.status}`); return r.json(); });
export const resolve = (u: string) => (/^(https?:|\/|data:|blob:)/.test(u) ? u : (S.project?.base ?? "") + u);
export interface Entry { label: string; x: number; y: number }
export const search = { addresses: [] as Entry[], parcels: [] as Entry[] };

export const listProjects = () => json<{ name: string; title?: string; camera?: string; date?: string }[]>("data/projects.json");

function bbox(c: any, b: [number, number, number, number] = [1e18, 1e18, -1e18, -1e18]) {
  if (typeof c[0] === "number") { b[0] = Math.min(b[0], c[0]); b[1] = Math.min(b[1], c[1]); b[2] = Math.max(b[2], c[0]); b[3] = Math.max(b[3], c[1]); }
  else for (const x of c) bbox(x, b);
  return b;
}

export async function loadProject(name: string) {
  const base = `data/${name}/`, p = await json<Project>(base + "project.json");
  p.base = base; S.project = p;
  const [photos, dtm, vecs, cov, srch] = await Promise.all([
    json<any[]>(base + p.photos), p.dtm ? json<any>(base + p.dtm) : null,
    Promise.all(p.layers.map(l => json<any>(base + l.url))), p.coverage ? json<any>(base + p.coverage) : null, p.search ? json<any>(base + p.search) : null]);
  S.photos = photos; S.dtm = dtm; S.coverage = cov;
  S.vectors = p.layers.map((def, i) => ({ def, features: vecs[i].features.map((f: any): Feat => ({ properties: f.properties ?? {}, geometry: f.geometry, bbox: bbox(f.geometry.coordinates), type: "Feature" } as any)) }));
  search.addresses = srch?.addresses ?? []; search.parcels = srch?.parcels ?? [];
  S.pt = null; S.filter = { flights: null, dirs: null }; S.draft = []; loadItems();
  emit("data");
}

/** Share link: everything needed to reopen the same view (no server; state lives in the URL hash). */
export function shareUrl() {
  const st = { p: S.project?.name, x: S.pt?.x, y: S.pt?.y, z: S.pt?.z, f: S.filter.flights && [...S.filter.flights], d: S.filter.dirs && [...S.filter.dirs], m: S.mode, i: S.items, fo: S.focus };
  const b = btoa(unescape(encodeURIComponent(JSON.stringify(st))));
  return location.href.split("#")[0] + "#s=" + b;
}
export function readShare(): any | null {
  const m = /#s=(.+)$/.exec(location.hash); if (!m) return null;
  try { return JSON.parse(decodeURIComponent(escape(atob(m[1])))); } catch { return null; }
}
export function applyShare(st: any) {
  if (st.f) S.filter.flights = new Set(st.f); if (st.d) S.filter.dirs = new Set(st.d);
  if (st.i?.length) S.items = st.i;
  if (st.m) { S.mode = st.m; emit("mode"); }
  if (st.x !== undefined) setPoint({ x: st.x, y: st.y, z: st.z }); else recompute();
  if (st.fo !== null && st.fo !== undefined) { S.focus = st.fo; emit("mode"); }
}
