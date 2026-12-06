// Reuses the legacy 11-language dictionary: look a phrase up by its English text; fall back to English.
type Entry = Record<string, string | number>;
let by = new Map<string, Entry>(), lang = "en";
export async function loadDictionary(l: string) {
  lang = l;
  if (by.size) return;
  const d: Entry[] = await fetch("dictionary.json").then(r => r.json()).catch(() => []);
  by = new Map(d.map(e => [String(e.en ?? "").trim().toLowerCase(), e]));
}
export const setLang = (l: string) => (lang = l);
export const getLang = () => lang;
export const LANGS: Record<string, string> = { en: "English", he: "עברית", da: "Dansk", de: "Deutsch", es: "Español", fr: "Français", nl: "Nederlands", ar: "العربية", jp: "日本語", ch: "中文", ru: "Русский" };
export const t = (s: string) => String(by.get(s.trim().toLowerCase())?.[lang] ?? s).trim();
export const isRtl = () => lang === "he" || lang === "ar";
