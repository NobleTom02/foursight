import OlMap from "ol/Map.js";
import View from "ol/View.js";
import TileLayer from "ol/layer/Tile.js";
import VectorLayer from "ol/layer/Vector.js";
import ImageLayer from "ol/layer/Image.js";
import WebGLTile from "ol/layer/WebGLTile.js";
import VectorSource from "ol/source/Vector.js";
import ImageStatic from "ol/source/ImageStatic.js";
import GeoTIFF from "ol/source/GeoTIFF.js";
import OSM from "ol/source/OSM.js";
import XYZ from "ol/source/XYZ.js";
import GeoJSON from "ol/format/GeoJSON.js";
import Feature from "ol/Feature.js";
import { Point, LineString, Polygon } from "ol/geom.js";
import { Style, Stroke, Fill, Text, Circle as CircleStyle } from "ol/style.js";
import Projection from "ol/proj/Projection.js";
import { addProjection, transform } from "ol/proj.js";
import { register } from "ol/proj/proj4.js";
import proj4 from "proj4";
import { S, on, setPoint, terrain, type Project } from "./store.ts";
import { locate, NADIR } from "./obliques.ts";
import { footprint } from "./camera.ts";
import { lines, fmt, toast } from "./tools.ts";
import { t } from "./i18n.ts";

const DIRCOL = ["#4da3ff", "#ffd24d", "#ff6b6b", "#6bff95", "#b58bff", "#ff9d4d", "#4dffe0", "#ff4dd2", "#ffffff"];
let map: OlMap, view: View;
const src = { marker: new VectorSource(), fp: new VectorSource(), items: new VectorSource(), counts: new VectorSource() };
let layers: Record<string, any> = {}, project: Project;
export const isLocal = () => project.epsg === "LOCAL";

export function initMap(target: string, p: Project) {
  project = p;
  if (isLocal()) addProjection(new Projection({ code: "LOCAL", units: "m", extent: p.extent }));
  else { if (p.proj4) proj4.defs(p.epsg, p.proj4); register(proj4); }
  const [a, b, c, d] = p.extent;
  view = new View({ projection: p.epsg, center: [(a + c) / 2, (b + d) / 2], zoom: 2, extent: [a - (c - a), b - (d - b), c + (c - a), d + (d - b)], constrainResolution: false });
  map?.setTarget(undefined);
  map = new OlMap({ target, view, layers: [] });
  const gj = new GeoJSON({ dataProjection: p.epsg, featureProjection: p.epsg });
  layers = {};
  layers.osm = new TileLayer({ source: new OSM(), visible: false });
  layers.imagery = new TileLayer({ source: new XYZ({ url: "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}", maxZoom: 19 }), visible: false });
  map.addLayer(layers.osm); map.addLayer(layers.imagery);
  (p.orthos ?? []).forEach((o, i) => {
    const l = o.type === "xyz" ? new TileLayer({ source: new XYZ({ url: o.url }), visible: i === 0 }) : new WebGLTile({ source: new GeoTIFF({ sources: [{ url: o.url }] }), visible: i === 0 });
    layers["ortho" + i] = l; map.addLayer(l);
  });
  if (S.dtm) { // colour-coded terrain image
    const d = S.dtm, cv = document.createElement("canvas"); cv.width = d.cols; cv.height = d.rows; const g = cv.getContext("2d")!, im = g.createImageData(d.cols, d.rows);
    const v = d.data.filter(z => z !== d.noData), lo = Math.min(...v), hi = Math.max(...v);
    for (let r = 0; r < d.rows; r++) for (let q = 0; q < d.cols; q++) {
      const z = d.data[r * d.cols + q], f = (z - lo) / (hi - lo || 1), o = ((d.rows - 1 - r) * d.cols + q) * 4;
      im.data.set(z === d.noData ? [0, 0, 0, 0] : [60 + 190 * f, 120 + 100 * (1 - Math.abs(f - 0.5) * 2), 220 - 190 * f, 255], o);
    }
    g.putImageData(im, 0, 0);
    layers.dtm = new ImageLayer({ opacity: 0.5, visible: false, source: new ImageStatic({ url: cv.toDataURL(), imageExtent: [d.x0, d.y0, d.x0 + (d.cols - 1) * d.cell, d.y0 + (d.rows - 1) * d.cell], projection: p.epsg }) });
    map.addLayer(layers.dtm);
  }
  S.vectors.forEach((v, i) => {
    const style = (f: any) => new Style({ stroke: new Stroke({ color: v.def.color ?? "#ff0", width: v.def.width ?? 2 }), fill: v.def.fill ? new Fill({ color: v.def.fill }) : undefined,
      text: v.def.labelField && f.get(v.def.labelField) ? new Text({ text: String(f.get(v.def.labelField)), fill: new Fill({ color: "#fff" }), stroke: new Stroke({ color: "#000", width: 3 }), font: "12px system-ui" }) : undefined });
    layers["v" + i] = new VectorLayer({ source: new VectorSource({ features: gj.readFeatures({ type: "FeatureCollection", features: v.features }) }), style });
    map.addLayer(layers["v" + i]);
  });
  if (S.coverage) layers.coverage = new VectorLayer({ visible: false, opacity: 0.35, source: new VectorSource({ features: gj.readFeatures(S.coverage) }), style: new Style({ fill: new Fill({ color: "#ffd000" }), stroke: new Stroke({ color: "#ffd000", width: 1 }) }) }), map.addLayer(layers.coverage);
  map.addLayer(new VectorLayer({ source: src.fp, style: f => new Style({ stroke: new Stroke({ color: f.get("color"), width: f.get("sel") ? 3 : 1.5, lineDash: f.get("sel") ? undefined : [6, 4] }), fill: f.get("sel") ? new Fill({ color: f.get("color") + "22" }) : undefined }) }));
  map.addLayer(new VectorLayer({ source: src.counts, style: f => new Style({ text: new Text({ text: f.get("txt"), font: "600 13px system-ui", fill: new Fill({ color: "#fff" }), stroke: new Stroke({ color: "#000", width: 3 }) }) }) }));
  map.addLayer(new VectorLayer({ source: src.items, style: f => new Style({ stroke: new Stroke({ color: f.get("color"), width: 3 }), image: new CircleStyle({ radius: 4, fill: new Fill({ color: f.get("color") }) }),
    text: f.get("txt") ? new Text({ text: f.get("txt"), offsetY: -10, font: "600 13px system-ui", fill: new Fill({ color: "#fff" }), stroke: new Stroke({ color: "#000", width: 3 }) }) : undefined }) }));
  map.addLayer(new VectorLayer({ source: src.marker, style: new Style({ image: new CircleStyle({ radius: 9, stroke: new Stroke({ color: "#f0f", width: 3 }), fill: new Fill({ color: "rgba(255,0,255,0.15)" }) }) }) }));

  requestAnimationFrame(() => { map.updateSize(); view.fit(p.extent, { size: map.getSize() }); });
  map.on("singleclick", e => { hideMenu(); setPoint({ x: e.coordinate[0], y: e.coordinate[1] }); });
  map.on("pointermove", e => showCoords(e.coordinate as [number, number]));
  map.on("moveend", drawCounts);
  (map.getViewport() as HTMLElement).addEventListener("contextmenu", e => { e.preventDefault(); contextMenu(e as MouseEvent); });
  applySettings(); drawPoint(); drawItems();
}

export const resize = () => map?.updateSize();
export function flyTo(x: number, y: number, res = 1.5) { view.animate({ center: [x, y], resolution: Math.max(0.05, Math.min(res, view.getResolution() ?? res)), duration: 500 }); }

/** Lon/lat -> project CRS (for place search). */
export const fromLonLat = (lon: number, lat: number) => transform([lon, lat], "EPSG:4326", project.epsg) as [number, number];

function showCoords(c: [number, number]) {
  let s = `X ${c[0].toFixed(1)}  Y ${c[1].toFixed(1)}`;
  if (!isLocal()) { try { const [lo, la] = transform(c, project.epsg, "EPSG:4326"); s += `   ${la.toFixed(6)}, ${lo.toFixed(6)}`; } catch { /* unknown CRS */ } }
  document.getElementById("coords")!.textContent = s;
}

export function applySettings() {
  const s = S.settings, local = isLocal();
  layers.osm.setVisible(!local && s.basemap === "osm"); layers.imagery.setVisible(!local && s.basemap === "imagery");
  layers.dtm?.setVisible(s.dtm); layers.coverage?.setVisible(s.coverage);
  drawFootprints(); drawCounts();
}
export const setOrtho = (i: number) => Object.keys(layers).filter(k => k.startsWith("ortho")).forEach(k => layers[k].setVisible(k === "ortho" + i));
export const setLayerVisible = (i: number, v: boolean) => layers["v" + i]?.setVisible(v);

function drawPoint() {
  src.marker.clear();
  if (!S.pt) return;
  src.marker.addFeature(new Feature(new Point([S.pt.x, S.pt.y])));
  const ext = view.calculateExtent(map.getSize());
  if (S.pt.x < ext[0] || S.pt.x > ext[2] || S.pt.y < ext[1] || S.pt.y > ext[3]) view.animate({ center: [S.pt.x, S.pt.y], duration: 300 });
}

export function drawFootprints() {
  src.fp.clear();
  if (!S.settings.footprint) return;
  S.cands.forEach((l, d) => { const c = l[S.sel[d]]; if (!c) return;
    const f = footprint(c.photo, terrain).map(p => [p.x, p.y]);
    const ft = new Feature(new Polygon([[...f, f[0]]])); ft.set("color", DIRCOL[d]); ft.set("sel", true); src.fp.addFeature(ft);
    const cam = new Feature(new Point([c.photo.Qx, c.photo.Qy])); cam.set("color", DIRCOL[d]); src.fp.addFeature(cam);
  });
}

export function drawItems() {
  src.items.clear();
  const add = (kind: any, pts: any[], color: string, txt?: string) => {
    for (const l of lines(kind, pts)) { const f = new Feature(new LineString(l.map(p => [p.x, p.y]))); f.set("color", color); src.items.addFeature(f); }
    const last = pts[pts.length - 1]; if (last) { const f = new Feature(new Point([last.x, last.y])); f.set("color", color); f.set("txt", txt); src.items.addFeature(f); }
  };
  for (const i of S.items) add(i.kind, i.pts, i.color, i.text ?? (i.value !== undefined ? fmt(i.value, i.unit!) : undefined));
  if (S.draft.length) add(S.tool, S.draft, S.color);
}

/** Photo counts per direction on a coarse grid over the view (replaces server method24). */
export function drawCounts() {
  src.counts.clear();
  if (!S.settings.counts || !S.project) return;
  const size = map.getSize()!, ext = view.calculateExtent(size), nx = Math.max(1, Math.round(size[0] / 200)), ny = Math.max(1, Math.round(size[1] / 200));
  for (let i = 0; i < nx; i++) for (let j = 0; j < ny; j++) {
    const x = ext[0] + ((i + 0.5) * (ext[2] - ext[0])) / nx, y = ext[1] + ((j + 0.5) * (ext[3] - ext[1])) / ny, n = [0, 0, 0, 0, 0, 0, 0, 0, 0];
    for (const c of locate(S.photos, x, y, terrain(x, y), { flyingAzimuth: S.project.flyingAzimuth, nadirAngle: S.settings.nadirAngle, eight: S.settings.eightDirections })) n[c.dir]++;
    const f = new Feature(new Point([x, y])); f.set("txt", S.settings.eightDirections ? n.slice(0, 8).join("/") + ` ⊙${n[NADIR]}` : n.slice(0, 4).join("/") + ` ⊙${n[NADIR]}`); src.counts.addFeature(f);
  }
}

function hideMenu() { document.getElementById("ctx")!.hidden = true; }
function contextMenu(e: MouseEvent) {
  const r = (map.getTargetElement() as HTMLElement).getBoundingClientRect(), c = map.getCoordinateFromPixel([e.clientX - r.left, e.clientY - r.top])! as [number, number], z = terrain(c[0], c[1]);
  const n = locate(S.photos, c[0], c[1], z, { flyingAzimuth: S.project!.flyingAzimuth, nadirAngle: S.settings.nadirAngle }).length;
  const m = document.getElementById("ctx")!; m.hidden = false; m.style.left = e.clientX + "px"; m.style.top = e.clientY + "px";
  m.innerHTML = "";
  const item = (txt: string, f: () => void) => { const b = document.createElement("button"); b.textContent = txt; b.onclick = () => { hideMenu(); f(); }; m.append(b); };
  item(`${t("Locate")} ${n} ${t("obliques")}`, () => setPoint({ x: c[0], y: c[1] }));
  item(t("Get xyz"), () => toast(`X ${c[0].toFixed(2)}   Y ${c[1].toFixed(2)}   Z ${z.toFixed(2)}`));
  item(t("Coordinate"), () => navigator.clipboard?.writeText(`${c[0].toFixed(2)},${c[1].toFixed(2)}`));
}

on("point", () => { drawPoint(); drawFootprints(); });
on("sel", drawFootprints);
on("items", drawItems); on("draft", drawItems);
on("settings", applySettings);
