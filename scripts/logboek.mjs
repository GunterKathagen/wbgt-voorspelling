// Logboek van het archief: één bestand per maand (logboek_JJJJ-MM.csv) in de maandrelease, met een regel per
// gebeurtenis: een modelrun bewaard, een run overgeslagen, een fout. bouw.mjs en alaro.mjs schrijven de gebeurtenissen
// van deze taak in ARCHIEF_DIR/logboek.jsonl; deze stap haalt het logboek van de maand op, voegt de regels toe en zet
// het op de uploadlijst, als laatste bestand (lukt een eerder bestand niet, dan komt het logboek van deze taak niet in
// de release en zijn de regels alleen in het verslag van GitHub Actions te zien).
// Zo blijft achteraf na te gaan welke code (commit) en welke taak elk bestand maakte, en waarom iets ontbreekt.
// Omgevingsvariabelen: ARCHIEF_DIR, GH_TOKEN, GITHUB_REPOSITORY, GITHUB_RUN_ID, GITHUB_RUN_ATTEMPT, GITHUB_SHA,
//   GITHUB_EVENT_NAME (door GitHub Actions gezet).
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { log, setOutput, voegToe } from "./bouw.mjs";

export const KOP = "tijd_utc;taak;commit;aanleiding;bron;modelrun;resultaat;rijen;details";
const schoon = (x) => String(x ?? "").replace(/[;\r\n]+/g, " ").replace(/\s+/g, " ").trim();

// het logboek van de maand uit de release: tekst, "" als het er nog niet is, null als dat niet na te gaan is
async function bestaand(rel, naam, env) {
  const repo = env.GITHUB_REPOSITORY, tok = env.GH_TOKEN || env.GITHUB_TOKEN;
  if (!repo || !tok) return null;
  const H = { Authorization: "Bearer " + tok, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28" };
  const r = await fetch("https://api.github.com/repos/" + repo + "/releases/tags/" + rel, { headers: H });
  if (r.status === 404) return "";
  if (!r.ok) return null;
  const id = (await r.json()).id;
  for (let p = 1; p < 50; p++) {
    const a = await fetch("https://api.github.com/repos/" + repo + "/releases/" + id + "/assets?per_page=100&page=" + p, { headers: H });
    if (!a.ok) return null;
    const lijst = await a.json(), x = lijst.find((b) => b.name === naam);
    if (x) {
      const d = await fetch(x.url, { headers: { ...H, Accept: "application/octet-stream" } });
      return d.ok ? await d.text() : null;
    }
    if (lijst.length < 100) break;
  }
  return "";
}

export async function main(env = process.env) {
  const dir = env.ARCHIEF_DIR || "archief-tmp", bron = path.join(dir, "logboek.jsonl");
  if (!fs.existsSync(bron)) { log("logboek: geen gebeurtenissen"); return; }
  const g = fs.readFileSync(bron, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
  const taak = (env.GITHUB_RUN_ID || "") + (env.GITHUB_RUN_ATTEMPT && env.GITHUB_RUN_ATTEMPT !== "1" ? "/" + env.GITHUB_RUN_ATTEMPT : "");
  const commit = (env.GITHUB_SHA || "").slice(0, 7), aanleiding = env.GITHUB_EVENT_NAME || "";
  const perMaand = new Map();
  for (const e of g) {
    const m = e.tijd_utc.slice(0, 7);
    if (!perMaand.has(m)) perMaand.set(m, []);
    perMaand.get(m).push([e.tijd_utc.slice(0, 19) + "Z", taak, commit, aanleiding, e.bron, e.modelrun, e.resultaat, e.rijen ?? "", e.details].map(schoon).join(";"));
  }
  const uit = [];
  for (const [m, rijen] of perMaand) {
    const rel = "archief-" + m, naam = "logboek_" + m + ".csv", oud = await bestaand(rel, naam, env);
    // nooit een logboek overschrijven dat niet gelezen kon worden
    if (oud === null) { console.log("::warning::logboek: " + rel + "/" + naam + " niet te lezen; " + rijen.length + " regels niet bewaard:\n" + rijen.join("\n")); continue; }
    const tekst = (oud.trim() ? oud.replace(/\s*$/, "\n") : KOP + "\n") + rijen.join("\n") + "\n";
    fs.writeFileSync(path.join(dir, naam), tekst);
    uit.push([rel, naam]);
    log("logboek:", naam, "+" + rijen.length, "regels");
  }
  if (uit.length) { voegToe(dir, uit); setOutput(env, "archief", "true"); }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href)
  main().catch((e) => { console.log("::warning::logboek niet bijgewerkt: " + e.message); });
