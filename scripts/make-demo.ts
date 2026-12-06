// Generates public/data/demo/* : project, photos, terrain, layers, search index. Run: npm run demo
import { writeFileSync, mkdirSync, existsSync, readFileSync } from "node:fs";
import { lookAt, makePhoto } from "../src/camera.ts";
import { BOXES, hill, topZ, ROADS } from "../src/scene.ts";

const out = "public/data/demo/"; mkdirSync(out, { recursive: true });
const w = (f: string, o: unknown) => writeFileSync(out + f, JSON.stringify(o));

const photos = [];
const flights = [["A", "2024-05-10", 1], ["B", "2025-06-02", 1.15]] as const; // [id,date,altitude factor]
for (const [fl, date, k] of flights) {
  for (let dir = 0; dir < 4; dir++) {           // dir = side the camera sits on: N,E,S,W
    const a = dir * (Math.PI / 2), ux = Math.sin(a), uy = Math.cos(a);
    for (const s of [-150, 0, 150]) {           // three photos along each side
      const cx = ux * 450 + uy * s, cy = uy * 450 - ux * s, tx = uy * s, ty = -ux * s;
      photos.push(lookAt(`${fl}-${"NESW"[dir]}${s}`, { x: cx, y: cy, z: 330 * k }, { x: tx, y: ty, z: hill(tx, ty) }, date));
    }
  }
  for (const [x, y] of [[-150, -150], [150, -150], [-150, 150], [150, 150]])
    photos.push(makePhoto(`${fl}-nadir${x}${y}`, x, y, 650 * k, 0, 90, date));
}
w("photos.json", photos);

const cell = 10, n = 61, x0 = -300;             // 600 m terrain grid
w("dtm.json", { x0, y0: x0, cell, cols: n, rows: n, data: Array.from({ length: n * n }, (_, i) => +hill(x0 + (i % n) * cell, x0 + Math.floor(i / n) * cell).toFixed(2)) });

const poly = (b: (typeof BOXES)[number]) => [[b[0], b[1]], [b[2], b[1]], [b[2], b[3]], [b[0], b[3]], [b[0], b[1]]];
w("buildings.geojson", { type: "FeatureCollection", features: BOXES.map(b => ({ type: "Feature", properties: { name: b[6], height: +topZ(b).toFixed(1) }, geometry: { type: "Polygon", coordinates: [poly(b)] } })) });
const { main, side } = ROADS;
w("streets.geojson", { type: "FeatureCollection", features: [
  { type: "Feature", properties: { name: "Main St" }, geometry: { type: "LineString", coordinates: [[main.x0, main.y], [main.x1, main.y]] } },
  { type: "Feature", properties: { name: "Side St" }, geometry: { type: "LineString", coordinates: [[side.x, side.y0], [side.x, side.y1]] } }] });
w("coverage.geojson", { type: "FeatureCollection", features: [{ type: "Feature", properties: {}, geometry: { type: "Polygon", coordinates: [[[-300, -300], [300, -300], [300, 300], [-300, 300], [-300, -300]]] } }] });

w("search.json", {
  addresses: BOXES.map((b, i) => ({ label: `${i % 2 ? "Side St" : "Main St"} ${i + 1}`, x: (b[0] + b[2]) / 2, y: (b[1] + b[3]) / 2 })),
  parcels: BOXES.map((b, i) => ({ label: `Block ${100 + i} / Parcel ${i + 1}`, x: (b[0] + b[2]) / 2, y: (b[1] + b[3]) / 2 })),
});
w("project.json", {
  name: "demo", title: "Demo town (synthetic)", epsg: "LOCAL", extent: [-300, -300, 300, 300], flyingAzimuth: 0,
  photos: "photos.json", dtm: "dtm.json", search: "search.json", coverage: "coverage.geojson", groundZ: 6,
  layers: [
    { name: "Buildings", url: "buildings.geojson", color: "#ff7a00", fill: "rgba(255,122,0,0.25)", width: 2, labelField: "name" },
    { name: "Streets", url: "streets.geojson", color: "#ffee00", width: 3, labelField: "name" }],
});
const idx = "public/data/projects.json", others = existsSync(idx) ? JSON.parse(readFileSync(idx, "utf8")).filter((p: any) => p.name !== "demo") : [];
writeFileSync(idx, JSON.stringify([...others, { name: "demo", title: "Demo town (synthetic)", camera: "virtual", date: "10/05/2024 – 02/06/2025" }]));
console.log(photos.length, "photos");
