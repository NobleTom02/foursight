import "./style.css";
import { S, on, loadSettings, recompute } from "./store.ts";
import { loadDictionary, setLang } from "./i18n.ts";
import { listProjects, loadProject, readShare, applyShare } from "./data.ts";
import { initMap } from "./map.ts";
import { buildUI, buildWorkspace } from "./ui.ts";

loadSettings();
setLang(S.settings.lang); await loadDictionary(S.settings.lang);
const share = readShare();
const first = share?.p ?? (await listProjects())[0].name;

on("data", () => { initMap("map", S.project!); buildWorkspace(); recompute(); document.title = S.project!.title ?? S.project!.name; });
await buildUI();
await loadProject(first);
await buildUI(); // project select now knows the current project
if (share) applyShare(share);
document.getElementById("main")!.dataset.mode = S.mode;
