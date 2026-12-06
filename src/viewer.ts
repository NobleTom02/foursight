// One oblique photo pane: pan/zoom canvas + overlays (layers, measures, notes, crosshair, resolution grid).
import { project, pixelToGround, type Photo, type V3 } from "./camera.ts";
import { dirName, type Cand } from "./obliques.ts";
import { S, cur, select, terrain, setPoint, type Item } from "./store.ts";
import { click, finish, lines, fmt, densify, cancel } from "./tools.ts";
import { renderPhoto } from "./scene.ts";
import { t } from "./i18n.ts";
import { resolve } from "./data.ts";

const imgs = new Map<string, Promise<HTMLCanvasElement | HTMLImageElement>>();
function loadImage(p: Photo) {
  let r = imgs.get(p.id);
  if (!r) {
    r = new Promise(res => {
      if (p.url?.toLowerCase().endsWith(".xml")) deepZoom(p, resolve(p.url)).then(res, () => res(blank(p)));
      else if (p.url) { const im = new Image(); im.crossOrigin = "anonymous"; im.onload = () => res(im); im.onerror = () => res(blank(p)); im.src = resolve(p.url!); }
      else setTimeout(() => { const c = document.createElement("canvas"); renderPhoto(p, c); res(c); }, 0); // demo: synthetic photo
    });
    imgs.set(p.id, r);
    if (imgs.size > 40) imgs.delete(imgs.keys().next().value!);
  }
  return r;
}
/** Stitch one level of a Deep Zoom (.xml + _files/<level>/<col>_<row>.<fmt>) image into a canvas.
 *  ponytail: loads a single level (photo.maxLevel, else half resolution); per-tile streaming if full-res zoom is needed. */
async function deepZoom(p: Photo & { maxLevel?: number }, url: string) {
  const x = new DOMParser().parseFromString(await (await fetch(url)).text(), "text/xml");
  const img = x.getElementsByTagName("Image")[0], size = x.getElementsByTagName("Size")[0];
  const ts = +img.getAttribute("TileSize")!, ov = +img.getAttribute("Overlap")!, fmt = img.getAttribute("Format")!;
  const W = +size.getAttribute("Width")!, H = +size.getAttribute("Height")!, top = Math.ceil(Math.log2(Math.max(W, H)));
  const L = p.maxLevel ?? top - 1, f = 2 ** (top - L), w = Math.ceil(W / f), h = Math.ceil(H / f);
  const c = document.createElement("canvas"); c.width = w; c.height = h; const g = c.getContext("2d")!;
  const base = url.replace(/\.xml$/i, "_files/") + L + "/";
  const jobs = [];
  for (let i = 0; i * ts < w; i++) for (let j = 0; j * ts < h; j++) jobs.push(new Promise<void>(ok => {
    const t = new Image(); t.crossOrigin = "anonymous";
    t.onload = () => { g.drawImage(t, i * ts - (i ? ov : 0), j * ts - (j ? ov : 0)); ok(); }; t.onerror = () => ok();
    t.src = `${base}${i}_${j}.${fmt}`;
  }));
  await Promise.all(jobs);
  return c;
}

function blank(p: Photo) { const c = document.createElement("canvas"); c.width = p.width; c.height = p.height; const g = c.getContext("2d")!; g.fillStyle = "#222"; g.fillRect(0, 0, p.width, p.height); g.fillStyle = "#f66"; g.fillText("image not found", 20, 30); return c; }

const resCache = new Map<string, { col: number; row: number; cm: number }[]>();
function resolutionGrid(p: Photo) {
  let g = resCache.get(p.id);
  if (!g) { g = []; for (let r = 40; r < p.height; r += Math.round(p.height / 6)) for (let c = 40; c < p.width; c += Math.round(p.width / 8)) {
    const w = pixelToGround(p, c, r, terrain); if (w) g.push({ col: c, row: r, cm: Math.hypot(w.x - p.Qx, w.y - p.Qy, w.z - p.Qz) / (p.fpc * p.scale) * 100 }); }
    resCache.set(p.id, g); }
  return g;
}

export class PhotoView {
  el = document.createElement("div"); cv = document.createElement("canvas"); title = document.createElement("span"); sel = document.createElement("select");
  cand: Cand | null = null; img: HTMLCanvasElement | HTMLImageElement | null = null; zoom = 2; k = 1; ox = 0; oy = 0; token = 0;

  constructor(parent: HTMLElement, public dir: number, onFocus: (d: number) => void) {
    this.el.className = "pane"; this.el.dataset.dir = String(dir);
    const head = document.createElement("div"); head.className = "phead";
    const btn = (txt: string, tip: string, f: () => void) => { const b = document.createElement("button"); b.textContent = txt; b.title = t(tip); b.onclick = f; return b; };
    head.append(this.title, this.sel, btn("‹", "Prev", () => select(dir, S.sel[dir] - 1)), btn("›", "Next", () => select(dir, S.sel[dir] + 1)),
      btn("⤢", "Full screen", () => onFocus(dir)), btn("⬇", "Download Image", () => this.exportPng()));
    this.sel.onchange = () => select(dir, +this.sel.value);
    this.el.append(head, this.cv); parent.append(this.el);
    new ResizeObserver(() => { this.cv.width = this.cv.clientWidth * devicePixelRatio; this.cv.height = this.cv.clientHeight * devicePixelRatio; this.recenter(false); }).observe(this.cv);
    this.input();
  }

  refresh() {
    const list = S.cands[this.dir], c = cur(this.dir), same = c?.photo.id === this.cand?.photo.id;
    this.cand = c;
    const name = dirName(this.dir, S.project?.flyingAzimuth ?? 0, S.settings.eightDirections);
    this.title.textContent = `${t(name)}${list.length ? ` ${S.sel[this.dir] + 1}/${list.length}` : ""}`;
    this.sel.innerHTML = list.map((x, i) => `<option value="${i}" ${i === S.sel[this.dir] ? "selected" : ""}>${new Date(x.photo.date).toLocaleDateString(S.settings.lang)}${x.flight !== x.day ? "*" : ""} · ${(x.res * 100).toFixed(0)}cm</option>`).join("");
    this.el.classList.toggle("empty", !c);
    if (!c) { this.img = null; this.draw(); return; }
    const tok = ++this.token;
    loadImage(c.photo).then(im => { if (tok !== this.token) return; this.img = im; this.recenter(!same); });
  }

  /** Centre the point (or keep the current centre) at the current zoom. */
  recenter(reset = true) {
    if (!this.img || !this.cand) return this.draw();
    const W = this.cv.width, H = this.cv.height, fit = Math.min(W / this.img.width, H / this.img.height);
    if (reset) this.zoom = this.zoom || 2;
    this.k = fit * this.zoom;
    this.ox = W / 2 - this.cand.col * this.k; this.oy = H / 2 - this.cand.row * this.k;
    this.draw();
  }

  draw() { const g = this.cv.getContext("2d")!; g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, this.cv.width, this.cv.height); if (this.img && this.cand) this.render(g, this.cand.photo, this.k, this.ox, this.oy, this.cv.width, this.cv.height, true); }

  /** Draw image + overlays into any context: k = zoom, (ox,oy) = offset. */
  render(g: CanvasRenderingContext2D, p: Photo, k: number, ox: number, oy: number, W: number, H: number, filters: boolean) {
    const s = S.settings;
    g.save();
    if (filters) g.filter = [`brightness(${s.brightness}%)`, `contrast(${s.contrast}%)`, { none: "", gray: "grayscale(1)", invert: "invert(1)", sharpen: "url(#sharpen)" }[s.filter]].join(" ");
    g.imageSmoothingQuality = "high"; g.drawImage(this.img!, ox, oy, p.width * k, p.height * k);
    g.restore(); g.filter = "none";
    const P = (v: V3) => { const r = project(p, v.x, v.y, v.z); return r ? [r.col * k + ox, r.row * k + oy] : null; };
    const poly = (pts: V3[]) => { let pen = false; g.beginPath(); for (const v of pts) { const a = P(v); if (!a) { pen = false; continue; } pen ? g.lineTo(a[0], a[1]) : g.moveTo(a[0], a[1]); pen = true; } g.stroke(); };
    const fs = 12 * devicePixelRatio, label = (txt: string, x: number, y: number, col = "#fff") => { g.font = `600 ${fs}px system-ui`; g.lineWidth = 3; g.strokeStyle = "#000"; g.strokeText(txt, x, y); g.fillStyle = col; g.fillText(txt, x, y); };
    g.lineJoin = "round";

    if (s.layersOverObliques && S.pt) for (const v of S.vectors) {
      if (v.def.overObliques === false) continue;
      g.strokeStyle = v.def.color ?? "#ff0"; g.lineWidth = (v.def.width ?? 2) * devicePixelRatio;
      for (const f of v.features) {
        const [a, b, c, d] = f.bbox; if (S.pt.x < a - 500 || S.pt.x > c + 500 || S.pt.y < b - 500 || S.pt.y > d + 500) continue;
        for (const ring of featureLines(f.geometry)) poly(densify(ring.map(([x, y]) => ({ x, y, z: 0 })), false, 12));
        const lab = v.def.labelField && f.properties[v.def.labelField], m = P({ x: (a + c) / 2, y: (b + d) / 2, z: terrain((a + c) / 2, (b + d) / 2) });
        if (lab && m && m[0] > 0 && m[0] < W && m[1] > 0 && m[1] < H) label(String(lab), m[0], m[1], v.def.color ?? "#ff0");
      }
    }
    if (s.resolutionGrid) for (const r of resolutionGrid(p)) { label(`${r.cm.toFixed(0)}`, r.col * k + ox, r.row * k + oy, "#7df"); }

    const draw = (kind: Item["kind"], pts: V3[], color: string, text?: string, value?: number, unit?: "m" | "m2") => {
      g.strokeStyle = color; g.lineWidth = 2.5 * devicePixelRatio; g.fillStyle = color;
      for (const l of lines(kind, pts)) poly(l);
      for (const v of pts) { const a = P(v); if (a) { g.beginPath(); g.arc(a[0], a[1], 3.5 * devicePixelRatio, 0, 7); g.fill(); } }
      const a = P(pts[pts.length - 1]);
      if (a) { if (text) label(text, a[0] + 6, a[1] - 6, color); else if (value !== undefined) label(fmt(value, unit!), a[0] + 8, a[1] - 8); }
    };
    for (const i of S.items) draw(i.kind, i.pts, i.color, i.text, i.value, i.unit);
    if (S.draft.length) draw(S.tool, S.draft, S.color);

    if (s.crosshair && S.pt) { const a = P(S.pt); if (a) { g.strokeStyle = "#f0f"; g.lineWidth = 2 * devicePixelRatio; const r = 12 * devicePixelRatio;
      g.beginPath(); g.arc(a[0], a[1], r, 0, 7); g.moveTo(a[0] - 2 * r, a[1]); g.lineTo(a[0] - r / 2, a[1]); g.moveTo(a[0] + r / 2, a[1]); g.lineTo(a[0] + 2 * r, a[1]);
      g.moveTo(a[0], a[1] - 2 * r); g.lineTo(a[0], a[1] - r / 2); g.moveTo(a[0], a[1] + r / 2); g.lineTo(a[0], a[1] + 2 * r); g.stroke(); } }
  }

  exportPng() {
    const c = this.cand; if (!c || !this.img) return;
    const p = c.photo, bar = 44, cv = document.createElement("canvas"); cv.width = p.width; cv.height = p.height + bar;
    const g = cv.getContext("2d")!; this.render(g, p, 1, 0, 0, p.width, p.height, true);
    g.fillStyle = "#111"; g.fillRect(0, p.height, p.width, bar); g.fillStyle = "#ddd"; g.font = "14px system-ui";
    g.fillText(`${S.project?.title ?? S.project?.name}  ·  ${t(dirName(this.dir, S.project?.flyingAzimuth ?? 0))}  ·  ${new Date(p.date).toLocaleDateString()}  ·  ${p.id}`, 10, p.height + 18);
    g.fillText(S.pt ? `X ${S.pt.x.toFixed(1)}  Y ${S.pt.y.toFixed(1)}  Z ${S.pt.z.toFixed(1)}   ${(c.res * 100).toFixed(0)} cm/px` : "", 10, p.height + 36);
    cv.toBlob(b => { const a = document.createElement("a"); a.href = URL.createObjectURL(b!); a.download = `${p.id}.png`; a.click(); }, "image/png");
  }

  details() {
    const c = this.cand; if (!c) return "";
    const p = c.photo;
    return `<b>${t("Azimuth")}:</b> ${c.bearing.toFixed(0)}°<br><b>${t("Camera elevation")}:</b> ${p.Qz.toFixed(0)} m<br><b>${t("Distance to target")}:</b> ${c.dist.toFixed(0)} m<br><b>${t("Angle to target")}:</b> ${c.elev.toFixed(0)}°<br><b>${t("Resolution (cm/pixel)")}:</b> ${(c.res * 100).toFixed(1)}<br><b>${t("Date")}:</b> ${new Date(p.date).toLocaleDateString()}<br><b>${t("File")}:</b> ${p.id}`;
  }

  private input() {
    const cv = this.cv; let drag: { x: number; y: number; ox: number; oy: number; moved: boolean } | null = null;
    const pos = (e: MouseEvent) => { const r = cv.getBoundingClientRect(); return [((e.clientX - r.left) * cv.width) / r.width, ((e.clientY - r.top) * cv.height) / r.height]; };
    cv.addEventListener("pointerdown", e => { if (e.button !== 0) return; cv.setPointerCapture(e.pointerId); const [x, y] = pos(e); drag = { x, y, ox: this.ox, oy: this.oy, moved: false }; });
    cv.addEventListener("pointermove", e => { if (!drag) return; const [x, y] = pos(e); if (Math.hypot(x - drag.x, y - drag.y) > 4 * devicePixelRatio) drag.moved = true; if (drag.moved) { this.ox = drag.ox + x - drag.x; this.oy = drag.oy + y - drag.y; this.draw(); } });
    cv.addEventListener("pointerup", e => {
      if (!drag || !this.cand) { drag = null; return; }
      const [x, y] = pos(e), d = drag; drag = null;
      if (d.moved) { // sync windows: the ground under this pane's centre becomes the new point
        if (S.settings.syncWindows) { const g = pixelToGround(this.cand.photo, (this.cv.width / 2 - this.ox) / this.k, (this.cv.height / 2 - this.oy) / this.k, terrain); if (g) setPoint(g); }
        return;
      }
      click(this.cand, (x - this.ox) / this.k, (y - this.oy) / this.k);
    });
    cv.addEventListener("dblclick", () => { if (this.cand) finish(this.cand.photo.id); });
    cv.addEventListener("contextmenu", e => { e.preventDefault(); if (S.draft.length) (S.draft.length > 2 ? finish(this.cand?.photo.id) : cancel()); });
    cv.addEventListener("wheel", e => {
      e.preventDefault(); if (!this.img) return; const [x, y] = pos(e), f = e.deltaY < 0 ? 1.25 : 0.8, nk = Math.min(40, Math.max(0.1, this.k * f)), r = nk / this.k;
      this.ox = x - (x - this.ox) * r; this.oy = y - (y - this.oy) * r; this.zoom *= r; this.k = nk; this.draw();
    }, { passive: false });
  }
}

export function featureLines(g: { type: string; coordinates: any }): number[][][] {
  switch (g.type) {
    case "LineString": return [g.coordinates];
    case "MultiLineString": case "Polygon": return g.coordinates;
    case "MultiPolygon": return g.coordinates.flat();
    default: return [];
  }
}
