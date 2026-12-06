import "./style.css";
import { S, on, loadSettings, recompute, setPoint } from "./store.ts";
import { loadDictionary, setLang } from "./i18n.ts";
import { listProjects, loadProject, readShare, applyShare } from "./data.ts";
import { initMap, flyTo } from "./map.ts";
import { buildUI, buildWorkspace } from "./ui.ts";

loadSettings();
setLang(S.settings.lang); await loadDictionary(S.settings.lang);
let share = readShare();
const first = share?.p ?? (await listProjects())[0].name;

on("data", () => {
  initMap("map", S.project!); buildWorkspace(); recompute(); document.title = S.project!.title ?? S.project!.name;
  const s = S.project!.start;
  if (s && !share) { setPoint({ x: s[0], y: s[1] }); requestAnimationFrame(() => flyTo(s[0], s[1])); } // after the map's initial fit
});
await buildUI();
await loadProject(first);
await buildUI(); // project select now knows the current project
if (share) applyShare(share);
share = null; // later project switches open on their start point
document.getElementById("main")!.dataset.mode = S.mode;
