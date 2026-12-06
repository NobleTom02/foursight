import { S, on, emit, saveSettings, saveItems, setPoint, recompute, type Tool, type Settings } from "./store.ts";
import { NADIR, flightMap, dirName } from "./obliques.ts";
import { PhotoView } from "./viewer.ts";
import { initMap, flyTo, resize, setOrtho, setLayerVisible, fromLonLat, isLocal } from "./map.ts";
import { search, listProjects, loadProject, shareUrl, type Entry } from "./data.ts";
import { cancel, finish, clearAll, csv, geojson, download, fmt, toast, MEASURES } from "./tools.ts";
import { t, setLang, loadDictionary, isRtl, LANGS } from "./i18n.ts";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const esc = (s: string) => s.replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
let views: PhotoView[] = [];

const TOOLS: [Tool, string, string][] = [["pan", "✋", "Pan or navigate in the map"], ["locate", "⌖", "Locate oblique photos"], ["xyz", "xyz", "Get xyz"],
  ["dist", "↔", "Measure distance"], ["height", "↕", "Measure height"], ["area", "▱", "Measure area"], ["perim", "⬡", "Perimeter"],
  ["line", "╱", "Add Line"], ["circle", "◯", "Add Circle"], ["rect", "▭", "Add Rectangle"], ["tri", "△", "Add Triangle"], ["arrow", "➚", "Add Arrow"], ["text", "T", "Add Text"]];

export async function buildUI() {
  document.documentElement.dir = isRtl() ? "rtl" : "ltr";
  const bar = $("bar"), projects = await listProjects();
  bar.innerHTML = `
    <select id="proj" title="${t("Select")}">${projects.map(p => `<option value="${p.name}" ${p.name === S.project?.name ? "selected" : ""}>${esc(p.title ?? p.name)}</option>`).join("")}</select>
    <div class="search"><input id="q" placeholder="${esc(t("Search by address or place"))}" autocomplete="off"><div id="res" hidden></div></div>
    <span class="grp" id="modes">${(["map", "split", "photos"] as const).map(m => `<button data-m="${m}" title="${m}">${{ map: "🗺", split: "◧", photos: "🖼" }[m]}</button>`).join("")}</span>
    <span class="grp" id="tools">${TOOLS.map(([k, ic, tip]) => `<button data-t="${k}" title="${esc(t(tip))}">${ic}</button>`).join("")}<input type="color" id="color" value="${S.color}" title="${esc(t("Color"))}"></span>
    <span class="grp">
      <button id="bLog" title="${esc(t("Measures Pad"))}">📋</button><button id="bClear" title="${esc(t("Clear Measurements and Notes"))}">🗑</button>
      <button id="bFilter" title="${esc(t("Choose Oblique Sortie Dates"))}">📅</button><button id="bLayers" title="${esc(t("Layers"))}">☰</button>
      <button id="bSet" title="${esc(t("Settings"))}">⚙</button><button id="bShare" title="${esc(t("share"))}">🔗</button><button id="bAbout" title="${esc(t("About"))}">ℹ</button></span>`;
  $("proj").onchange = async e => { await loadProject((e.target as HTMLSelectElement).value); };
  bar.querySelectorAll<HTMLElement>("#modes button").forEach(b => (b.onclick = () => { S.mode = b.dataset.m as any; S.focus = null; emit("mode"); }));
  bar.querySelectorAll<HTMLElement>("#tools button").forEach(b => (b.onclick = () => setTool(b.dataset.t as Tool)));
  $<HTMLInputElement>("color").oninput = e => (S.color = (e.target as HTMLInputElement).value);
  $("bLog").onclick = logger; $("bClear").onclick = () => confirm(t("Are you sure")) && clearAll(); $("bFilter").onclick = filterDlg;
  $("bLayers").onclick = layersDlg; $("bSet").onclick = settingsDlg; $("bShare").onclick = shareDlg; $("bAbout").onclick = aboutDlg;
  searchBox(); markActive();
}

function setTool(k: Tool) { cancel(); S.tool = S.tool === k && k !== "pan" ? "pan" : k; markActive(); emit("tool"); }
function markActive() {
  document.querySelectorAll<HTMLElement>("#tools button").forEach(b => b.classList.toggle("on", b.dataset.t === S.tool));
  document.querySelectorAll<HTMLElement>("#modes button").forEach(b => b.classList.toggle("on", b.dataset.m === S.mode));
  $("ws").dataset.tool = S.tool;
}
on("mode", () => { $("main").dataset.mode = S.mode; $("ws").classList.toggle("focus", S.focus !== null); views.forEach(v => v.el.classList.toggle("big", v.dir === S.focus)); markActive(); setTimeout(resize, 50); setTimeout(() => views.forEach(v => v.recenter(false)), 80); });
on("tool", markActive);
addEventListener("keydown", e => {
  if ((e.target as HTMLElement).matches("input,select,textarea")) return;
  if (e.key === "Escape") { if (S.draft.length) cancel(); else { S.tool = "pan"; S.focus = null; emit("mode"); } markActive(); }
  if (e.key === "Enter") finish();
});

// ---- workspace ---------------------------------------------------------------------------------
export function buildWorkspace() {
  const ws = $("ws"); ws.innerHTML = ""; views = [];
  const dirs = S.settings.eightDirections ? [0, 1, 2, 3, 4, 5, 6, 7, NADIR] : [0, 1, 2, 3, NADIR];
  ws.style.setProperty("--n", String(dirs.length - 1));
  for (const d of dirs) views.push(new PhotoView(ws, d, f => { S.focus = S.focus === f ? null : f; emit("mode"); }));
  const info = document.createElement("div"); info.id = "info"; ws.append(info);
  const hint = document.createElement("div"); hint.id = "hint"; hint.textContent = t("Click on a location in the map see an oblique for the chosen location."); ws.append(hint);
  refreshViews();
}
function refreshViews() {
  views.forEach(v => v.refresh());
  const none = S.cands.every(l => !l.length);
  $("hint").hidden = !!S.pt && !none; $("hint").textContent = S.pt && none ? t("none oblique photos here") : t("Click on a location in the map see an oblique for the chosen location.");
  const f = S.focus ?? views.find(v => v.cand)?.dir ?? 0, v = views.find(x => x.dir === f);
  $("info").innerHTML = `<b>${t(dirName(f, S.project?.flyingAzimuth ?? 0, S.settings.eightDirections))}</b><br>${v?.details() ?? ""}${S.pt ? `<hr><b>X</b> ${S.pt.x.toFixed(2)}<br><b>Y</b> ${S.pt.y.toFixed(2)}<br><b>Z</b> ${S.pt.z.toFixed(2)}` : ""}`;
  $("pt").textContent = S.pt ? `${t("Get xyz")}: ${S.pt.x.toFixed(1)}, ${S.pt.y.toFixed(1)}, ${S.pt.z.toFixed(1)}  ·  ${t("Number of Photos")}: ${S.cands.reduce((n, l) => n + l.length, 0)}` : "";
}
on("point", refreshViews); on("sel", refreshViews);
on("draft", () => views.forEach(v => v.draw())); on("items", () => views.forEach(v => v.draw()));
on("settings", () => { views.forEach(v => v.draw()); });

// ---- search -----------------------------------------------------------------------------------
function searchBox() {
  const q = $<HTMLInputElement>("q"), res = $("res");
  const go = (e: Entry) => { res.hidden = true; q.value = e.label; setPoint({ x: e.x, y: e.y }); flyTo(e.x, e.y); };
  const show = (list: { label: string; run: () => void; tag?: string }[]) => {
    res.hidden = !list.length; res.innerHTML = "";
    for (const r of list) { const b = document.createElement("button"); b.innerHTML = `${esc(r.label)} <small>${r.tag ?? ""}</small>`; b.onclick = r.run; res.append(b); }
  };
  const local = (s: string) => {
    const k = s.toLowerCase();
    return [...search.addresses.filter(a => a.label.toLowerCase().includes(k)).slice(0, 8).map(a => ({ label: a.label, tag: t("Address"), run: () => go(a) })),
      ...search.parcels.filter(a => a.label.toLowerCase().includes(k)).slice(0, 8).map(a => ({ label: a.label, tag: t("Parcels"), run: () => go(a) }))];
  };
  q.oninput = () => { const s = q.value.trim(); if (s.length < 2) return show([]); show(local(s)); };
  q.onkeydown = async e => {
    if (e.key !== "Enter") return; const s = q.value.trim();
    const m = /^(-?\d+(?:\.\d+)?)[\s,;]+(-?\d+(?:\.\d+)?)$/.exec(s); // "x, y" in project coordinates
    if (m) return go({ label: s, x: +m[1], y: +m[2] });
    if (isLocal() || s.length < 3) return;
    // Place search: only on Enter (Nominatim forbids search-as-you-type)
    const r: any[] = await fetch(`https://nominatim.openstreetmap.org/search?format=json&limit=6&accept-language=${S.settings.lang}&q=${encodeURIComponent(s)}`).then(r => r.json()).catch(() => []);
    show([...local(s), ...r.map(p => { const [x, y] = fromLonLat(+p.lon, +p.lat); return { label: p.display_name as string, tag: "POI", run: () => go({ label: p.display_name, x, y }) }; })]);
    if (!r.length) toast(t("No results found"));
  };
  addEventListener("click", e => { if (!(e.target as HTMLElement).closest(".search")) res.hidden = true; });
}

// ---- dialogs ----------------------------------------------------------------------------------
function dlg(title: string, body: string | HTMLElement, wide = false) {
  document.querySelectorAll("dialog.app").forEach(d => d.remove());
  const d = document.createElement("dialog"); d.className = "app" + (wide ? " wide" : "");
  d.innerHTML = `<h3>${esc(title)} <button class="x" aria-label="${t("Close")}">✕</button></h3><div class="body"></div>`;
  const b = d.querySelector(".body") as HTMLElement; typeof body === "string" ? (b.innerHTML = body) : b.append(body);
  d.querySelector(".x")!.addEventListener("click", () => d.close()); d.addEventListener("close", () => d.remove());
  document.body.append(d); d.showModal(); return b;
}
const chk = (id: string, label: string, v: boolean) => `<label><input type="checkbox" id="${id}" ${v ? "checked" : ""}> ${esc(t(label))}</label>`;
const opt = (v: string, label: string, cur: string) => `<option value="${v}" ${v === cur ? "selected" : ""}>${esc(label)}</option>`;

function settingsDlg() {
  const s = S.settings;
  const b = dlg(t("Settings"), `
    <label>${t("Measure Units")} <select id="s-units">${opt("metric", t("Metric"), s.units)}${opt("imperial", t("Imperial"), s.units)}</select></label>
    <label>${t("Obliques Sort")} <select id="s-sort">${opt("date", t("Latest then Resolution"), s.sort)}${opt("resolution", t("Best resolution"), s.sort)}${opt("center", t("Center of image"), s.sort)}</select></label>
    <label>${t("Maximum days to union flights")} <input type="number" id="s-days" min="0" max="365" value="${s.groupDays}"></label>
    ${chk("s-nadir", "Show nadir photos", s.showNadir)}
    <label>${t("Vertical angle greater than")} <input type="number" id="s-na" min="0" max="45" value="${s.nadirAngle}"></label>
    ${chk("s-8", "All Directions", s.eightDirections)}${chk("s-cross", "Locate", s.crosshair)}${chk("s-sync", "This function gives you the option to move in one oblique and the other windows will move", s.syncWindows)}
    <fieldset><legend>${t("Image Tools")}</legend>
      <label>${t("Brightness")} <input type="range" id="s-br" min="40" max="200" value="${s.brightness}"></label>
      <label>${t("Contrast")} <input type="range" id="s-co" min="40" max="250" value="${s.contrast}"></label>
      <label><select id="s-fl">${opt("none", t("Default"), s.filter)}${opt("gray", t("Grayscale"), s.filter)}${opt("invert", t("Invert"), s.filter)}${opt("sharpen", t("Sharpen"), s.filter)}</select></label></fieldset>
    <label>Language <select id="s-lang">${Object.entries(LANGS).map(([k, v]) => opt(k, v, s.lang)).join("")}</select></label>`);
  const set = <K extends keyof Settings>(id: string, k: K, get: (e: HTMLInputElement) => Settings[K], rebuild = false) => {
    ($(id) as HTMLInputElement).onchange = ($(id) as HTMLInputElement).oninput = async () => {
      S.settings[k] = get($(id) as HTMLInputElement); saveSettings();
      if (k === "lang") { setLang(S.settings.lang); await loadDictionary(S.settings.lang); await buildUI(); }
      if (rebuild) { buildWorkspace(); }
      recompute();
    };
  };
  void b;
  set("s-units", "units", e => e.value as any); set("s-sort", "sort", e => e.value as any); set("s-days", "groupDays", e => +e.value);
  set("s-nadir", "showNadir", e => e.checked); set("s-na", "nadirAngle", e => +e.value); set("s-8", "eightDirections", e => e.checked, true);
  set("s-cross", "crosshair", e => e.checked); set("s-sync", "syncWindows", e => e.checked); set("s-br", "brightness", e => +e.value);
  set("s-co", "contrast", e => +e.value); set("s-fl", "filter", e => e.value as any); set("s-lang", "lang", e => e.value);
}

function layersDlg() {
  const s = S.settings, p = S.project!;
  dlg(t("Layers"), `
    <fieldset><legend>${t("Map Background")}</legend>
      ${["osm", "imagery", "none"].map(k => `<label><input type="radio" name="bm" value="${k}" ${s.basemap === k ? "checked" : ""} ${isLocal() ? "disabled" : ""}> ${{ osm: t("OSM"), imagery: "Imagery", none: t("None") }[k]}</label>`).join("")}
      ${(p.orthos ?? []).map((o, i) => `<label><input type="radio" name="or" value="${i}" ${i === 0 ? "checked" : ""}> ${esc(o.name)}</label>`).join("")}</fieldset>
    <fieldset>${S.vectors.map((v, i) => `<label><input type="checkbox" class="vl" data-i="${i}" checked> ${esc(v.def.name)}</label>`).join("")}</fieldset>
    ${chk("l-fp", "Obliques Coverage", s.coverage)}${chk("l-dtm", "Terrain Data", s.dtm)}${chk("l-foot", "Select Image", s.footprint)}${chk("l-cnt", "Obliques Count", s.counts)}
    ${chk("l-over", "Show layers over obliques", s.layersOverObliques)}${chk("l-res", "Oblique Resolution", s.resolutionGrid)}`);
  document.querySelectorAll<HTMLInputElement>("input[name=bm]").forEach(r => (r.onchange = () => { s.basemap = r.value as any; saveSettings(); }));
  document.querySelectorAll<HTMLInputElement>("input[name=or]").forEach(r => (r.onchange = () => setOrtho(+r.value)));
  document.querySelectorAll<HTMLInputElement>(".vl").forEach(c => (c.onchange = () => setLayerVisible(+c.dataset.i!, c.checked)));
  const bind = (id: string, k: keyof Settings) => ($<HTMLInputElement>(id).onchange = e => { (s as any)[k] = (e.target as HTMLInputElement).checked; saveSettings(); });
  bind("l-fp", "coverage"); bind("l-dtm", "dtm"); bind("l-foot", "footprint"); bind("l-cnt", "counts"); bind("l-over", "layersOverObliques"); bind("l-res", "resolutionGrid");
}

function filterDlg() {
  const days = S.photos.map(p => Math.floor(Date.parse(p.date) / 864e5)), fm = flightMap(days, S.settings.groupDays);
  const flights = [...new Set(fm.values())].sort((a, b) => b - a), all = S.filter.flights;
  const dirs = S.settings.eightDirections ? [0, 1, 2, 3, 4, 5, 6, 7, NADIR] : [0, 1, 2, 3, NADIR];
  const b = dlg(t("Choose Oblique Sortie Dates"), `
    <div class="cols"><fieldset><legend>${t("Date")}</legend>${flights.map(f => `<label><input type="checkbox" class="fl" value="${f}" ${!all || all.has(f) ? "checked" : ""}> ${new Date(f * 864e5).toLocaleDateString(S.settings.lang)}</label>`).join("")}</fieldset>
    <fieldset><legend>${t("Looking")}</legend>${dirs.map(d => `<label><input type="checkbox" class="di" value="${d}" ${!S.filter.dirs || S.filter.dirs.has(d) ? "checked" : ""}> ${t(dirName(d, S.project!.flyingAzimuth, S.settings.eightDirections))}</label>`).join("")}</fieldset></div>
    <p><button id="f-all">${t("Check all")}</button> <button id="f-none">${t("Uncheck all")}</button> <button id="f-ok" class="primary">${t("Apply")}</button></p>`);
  const boxes = () => [...b.querySelectorAll<HTMLInputElement>("input.fl,input.di")];
  $("f-all").onclick = () => boxes().forEach(x => (x.checked = true)); $("f-none").onclick = () => boxes().forEach(x => (x.checked = false));
  $("f-ok").onclick = () => {
    const pick = (cls: string) => [...b.querySelectorAll<HTMLInputElement>(cls)];
    const f = pick("input.fl"), d = pick("input.di");
    S.filter.flights = f.every(x => x.checked) ? null : new Set(f.filter(x => x.checked).map(x => +x.value));
    S.filter.dirs = d.every(x => x.checked) ? null : new Set(d.filter(x => x.checked).map(x => +x.value));
    recompute(false); (b.closest("dialog") as HTMLDialogElement).close();
  };
}

function logger() {
  const render = () => {
    const rows = S.items.map(i => `<tr data-id="${i.id}"><td>${new Date(i.at).toLocaleString(S.settings.lang)}</td><td>${i.kind}</td><td>${i.value === undefined ? esc(i.text ?? "") : fmt(i.value, i.unit!)}${i.extra ? `<br><small>${i.extra}</small>` : ""}</td>
      <td>${esc(i.photo ?? "")}</td><td><input class="rem" value="${esc(i.remarks)}"></td><td><button class="go" title="${t("Locate")}">⌖</button><button class="del" title="${t("Clear")}">✕</button></td></tr>`).join("");
    b.innerHTML = S.items.length ? `<table><thead><tr><th>${t("Date")}</th><th>Type</th><th>${t("Measure Result")}</th><th>${t("File")}</th><th>${t("Message")}</th><th></th></tr></thead><tbody>${rows}</tbody></table>`
      : `<p>${t("No measures found")}</p>`;
    b.insertAdjacentHTML("beforeend", `<p><button id="x-csv">${t("export to excel")}</button> <button id="x-gj">GeoJSON</button></p>`);
    b.querySelectorAll<HTMLElement>("tr[data-id]").forEach(tr => {
      const it = S.items.find(i => i.id === +tr.dataset.id!)!;
      (tr.querySelector(".rem") as HTMLInputElement).onchange = e => { it.remarks = (e.target as HTMLInputElement).value; saveItems(); };
      (tr.querySelector(".del") as HTMLElement).onclick = () => { S.items = S.items.filter(i => i !== it); saveItems(); render(); };
      (tr.querySelector(".go") as HTMLElement).onclick = () => { setPoint(it.pts[0]); flyTo(it.pts[0].x, it.pts[0].y); };
    });
    $("x-csv").onclick = () => download("measures.csv", csv(S.items), "text/csv"); $("x-gj").onclick = () => download("items.geojson", JSON.stringify(geojson(S.items)), "application/geo+json");
  };
  const b = dlg(t("Measures Pad"), "", true); render();
}
void MEASURES;

function shareDlg() {
  const url = shareUrl();
  const b = dlg(t("share"), `<p>${t("Share Url to a friend")}</p><textarea id="su" rows="4" readonly>${esc(url)}</textarea><p><button id="cp" class="primary">${t("Copy url")}</button></p>`);
  $("cp").onclick = () => { navigator.clipboard?.writeText(url); toast(t("Saved Succesfully")); }; void b;
}
function aboutDlg() {
  const p = S.project!;
  dlg(t("About"), `<p><b>${esc(p.title ?? p.name)}</b></p><p>${t("Number of Photos")}: ${S.photos.length}<br>${t("Coordinate System")}: ${esc(p.epsg)}<br>${t("Date")}: ${[...new Set(S.photos.map(x => x.date))].sort().map(d => new Date(d).toLocaleDateString()).join(", ")}</p>
    <p>${t("Left click")}</p>`.replace(`<p>${t("Left click")}</p>`, ""));
}
