// Archief van het ALARO-model van het KMI, naast dat van ECMWF, om de twee later te kunnen vergelijken.
// Het KMI zet per run (00, 06, 12 en 18 UTC) GRIB-bestanden op zijn opendataplatform en houdt alleen de laatste
// runs bij (ongeveer een dag). Deze stap kijkt bij elke geplande taak welke runs nog niet in de maandrelease staan,
// haalt voor die runs de nodige velden op, zet ze om naar dezelfde 479 cellen als het ECMWF-archief en berekent
// de WBGT met dezelfde code (wbgtUur in bouw.mjs, die wbgt.mjs gebruikt).
// Gegevens: KMI, ALARO (opendata.meteo.be, CC BY 4.0). De site en de tool gebruiken ALARO niet.
//
// Uitvoer in ARCHIEF_DIR (standaard archief-tmp), opgeladen door scripts/archief_upload.sh:
//   alaro_<run>.csv.gz : per uur 1 tot 60 uur na het begin van de run, alle cellen
//   cellen_alaro.csv   : per cel de hoogte van het ALARO-rooster op die plaats
// Omgevingsvariabelen: ARCHIEF_DIR, GH_TOKEN en GITHUB_REPOSITORY (om te zien wat al bewaard is),
//   ALARO_URL (standaard het KMI-adres), ALARO_MAX (hoogstens zoveel runs per keer, standaard 4).
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { leesGrib1 } from "./grib1.mjs";
import { cellsFor, GRID_H, wbgtUur, komma, fLokaal, schrijfGz, log, sleep, setOutput } from "./bouw.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const BASIS = "https://opendata.meteo.be/ftp/forecasts/alaro_40l/";
const VELDEN = ["2T", "RH2M", "10U", "10V", "SurfSWrad", "MSLP", "ORO"];
const STAPPEN = 60, G0 = 9.80665, RD = 287.05;
const KOP = "tijd_utc;tijd_brussel;stap;cel;wbgt_zon;wbgt_schaduw;ta;rh;wind10;straling;straling_kwant;druk";

async function haal(u, soort, tries = 3) {
  const naam = u.replace(/\/$/, "").split("/").pop();
  for (let i = 1; i <= tries; i++) {
    try {
      const r = await fetch(u, { headers: { "User-Agent": "wbgt-voorspelling (GitHub Actions)" }, signal: AbortSignal.timeout(180000) });
      if (r.status === 404) return null;
      if (!r.ok) throw new Error("HTTP " + r.status);
      return soort === "tekst" ? await r.text() : new Uint8Array(await r.arrayBuffer());
    } catch (e) {
      if (i === tries) throw new Error(naam + ": " + e.message);
      log("alaro:", naam, e.message, "opnieuw proberen");
      await sleep(20000);
    }
  }
}

// namen van de bijlagen die al in de release van die maand staan (null als dat niet na te gaan is)
async function alBewaard(rel, env) {
  const repo = env.GITHUB_REPOSITORY, tok = env.GH_TOKEN || env.GITHUB_TOKEN;
  if (!repo || !tok) return null;
  const H = { Authorization: "Bearer " + tok, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28" };
  const r = await fetch("https://api.github.com/repos/" + repo + "/releases/tags/" + rel, { headers: H });
  if (r.status === 404) return new Set();
  if (!r.ok) return null;
  const id = (await r.json()).id, namen = new Set();
  for (let p = 1; p < 50; p++) {
    const a = await fetch("https://api.github.com/repos/" + repo + "/releases/" + id + "/assets?per_page=100&page=" + p, { headers: H });
    if (!a.ok) return null;
    const lijst = await a.json();
    for (const x of lijst) namen.add(x.name);
    if (lijst.length < 100) break;
  }
  return namen;
}

// zet één run om; geeft null als de bestanden (nog) niet volledig zijn
async function verwerk(run, basis, cel) {
  const V = {};
  for (const v of VELDEN) {
    const b = await haal(basis + run + "/alaro40l_" + run + "_" + v + ".grb", "bin");
    if (!b) return { fout: v + " ontbreekt" };
    let m;
    try { m = leesGrib1(b); } catch (e) { return { fout: v + ": " + e.message }; }
    const per = new Map(m.map((x) => [x.stap, x]));
    const nodig = v === "SurfSWrad" ? Array.from({ length: STAPPEN }, (_, k) => k + 1) : Array.from({ length: STAPPEN + 1 }, (_, k) => k);
    if (nodig.some((s) => !per.has(s))) return { fout: v + ": " + m.length + " berichten, niet alle stappen 0 tot " + STAPPEN };
    V[v] = per;
  }
  // één rooster voor alle velden
  const r0 = V["2T"].get(0), sleutel = (x) => [x.Ni, x.Nj, x.lat1, x.lon1, x.lat2, x.lon2, x.jPositief].join(",");
  for (const v of VELDEN) for (const x of V[v].values()) if (sleutel(x) !== sleutel(r0)) return { fout: v + ": ander rooster" };
  const { Ni, Nj, lat1, lon1, lat2, lon2 } = r0;
  // bilineaire interpolatie naar de celcentra; de stappen in de kop zijn afgerond, dus uit eerste en laatste punt
  const dlat = (lat2 - lat1) / (Nj - 1), dlon = (lon2 - lon1) / (Ni - 1);
  const W = cel.pts.map(({ lat, lon }) => {
    const fj = (lat - lat1) / dlat, fi = (lon - lon1) / dlon;   // dlat is negatief als het rooster van noord naar zuid loopt
    if (fj < 0 || fi < 0 || fj > Nj - 1 || fi > Ni - 1) throw new Error("alaro: cel buiten het rooster");
    const j = Math.min(Nj - 2, Math.floor(fj)), i = Math.min(Ni - 2, Math.floor(fi)), wj = fj - j, wi = fi - i;
    return [j * Ni + i, (j + 1) * Ni + i, j * Ni + i + 1, (j + 1) * Ni + i + 1, (1 - wj) * (1 - wi), wj * (1 - wi), (1 - wj) * wi, wj * wi];
  });
  const at = (x, k) => { const w = W[k], a = x.waarden; return a[w[0]] * w[4] + a[w[1]] * w[5] + a[w[2]] * w[6] + a[w[3]] * w[7]; };
  const R = Date.UTC(+run.slice(0, 4), +run.slice(4, 6) - 1, +run.slice(6, 8), +run.slice(8, 10));
  const rhSchaal = Math.max(...V.RH2M.get(1).waarden) <= 1.5 ? 100 : 1;     // het KMI levert procent; veiligheid voor 0 tot 1
  const rijen = [KOP], hoogte = new Float64Array(cel.pts.length);
  for (let s = 1; s <= STAPPEN; s++) {
    const d = new Date(R + s * 3600000), tu = d.toISOString().slice(0, 16) + "Z", tb = fLokaal.format(d);
    const sw1 = V.SurfSWrad.get(s), sw0 = s > 1 ? V.SurfSWrad.get(s - 1) : null;
    const kwant = Math.max(sw1.kwant, sw0 ? sw0.kwant : 0) / 3600;           // afrondingsstap van de opgetelde straling, in W/m2
    for (let k = 0; k < cel.pts.length; k++) {
      const T2 = at(V["2T"].get(s), k), phi = at(V.ORO.get(s), k), z = phi / G0;
      const ta = T2 - 273.15, rh = at(V.RH2M.get(s), k) * rhSchaal, v = Math.hypot(at(V["10U"].get(s), k), at(V["10V"].get(s), k));
      const S = Math.max(0, (at(sw1, k) - (sw0 ? at(sw0, k) : 0)) / 3600);   // gemiddelde over het voorgaande uur
      const p = at(V.MSLP.get(s), k) * Math.exp(-phi / (RD * (T2 + 0.0065 * z / 2))) / 100;   // druk aan het oppervlak, hPa
      if (s === 1) hoogte[k] = z;
      const w = wbgtUur(d, cel.pts[k].lat, cel.pts[k].lon, ta, rh, v, S, p) || [NaN, NaN];
      rijen.push(tu + ";" + tb + ";" + s + ";" + cel.idx[k] + ";" + komma(w[0], 1) + ";" + komma(w[1], 1) + ";" + komma(ta, 1) + ";" + komma(rh, 0) + ";"
        + komma(v, 1) + ";" + komma(S, 0) + ";" + komma(kwant, 1) + ";" + komma(p, 1));
    }
  }
  return { rijen, hoogte };
}

export async function main(env = process.env) {
  const dir = env.ARCHIEF_DIR || "archief-tmp", basis = (env.ALARO_URL || BASIS).replace(/\/?$/, "/"), max = +(env.ALARO_MAX || 4);
  const lijst = await haal(basis, "tekst");
  if (!lijst) throw new Error("lijst van de runs niet gevonden");
  const runs = [...new Set([...lijst.matchAll(/href="(\d{10})\/"/g)].map((m) => m[1]))].sort();
  if (!runs.length) { log("alaro: geen runs op de server"); return; }
  const cel = cellsFor(GRID_H), bewaard = new Map(), nieuw = [];
  for (const run of runs) {
    const rel = "archief-" + run.slice(0, 4) + "-" + run.slice(4, 6), naam = "alaro_" + run.slice(0, 4) + "-" + run.slice(4, 6) + "-" + run.slice(6, 8) + "T" + run.slice(8, 10) + "Z.csv.gz";
    if (!bewaard.has(rel)) bewaard.set(rel, await alBewaard(rel, env));
    const al = bewaard.get(rel);
    if (al === null) { console.log("::warning::alaro: niet na te gaan wat al bewaard is (" + rel + "); niets gedaan"); return; }
    if (!al.has(naam)) nieuw.push({ run, rel, naam });
  }
  log("alaro: runs op de server", runs.join(" "), "| nog te bewaren", nieuw.map((x) => x.run).join(" ") || "geen");
  const uit = [];
  for (const x of nieuw.slice(0, max)) {
    const r = await verwerk(x.run, basis, cel);
    if (r.fout) { log("alaro:", x.run, "overgeslagen:", r.fout, "(volgende keer opnieuw)"); continue; }
    schrijfGz(path.join(dir, x.naam), r.rijen.join("\n") + "\n");
    uit.push([x.rel, x.naam]);
    if (!uit.some(([rel, f]) => rel === x.rel && f === "cellen_alaro.csv")) {
      fs.writeFileSync(path.join(dir, "cellen_alaro.csv"), "cel;lat;lon;hoogte_alaro\n"
        + cel.idx.map((c, k) => c + ";" + komma(cel.pts[k].lat, 3) + ";" + komma(cel.pts[k].lon, 3) + ";" + komma(r.hoogte[k], 0)).join("\n") + "\n");
      uit.push([x.rel, "cellen_alaro.csv"]);
      const leesmij = path.join(HERE, "..", "archief", "LEESMIJ.md");
      if (fs.existsSync(leesmij) && !fs.existsSync(path.join(dir, "LEESMIJ.md"))) fs.copyFileSync(leesmij, path.join(dir, "LEESMIJ.md"));
      if (fs.existsSync(path.join(dir, "LEESMIJ.md"))) uit.push([x.rel, "LEESMIJ.md"]);
    }
    log("alaro:", x.run, "bewaard,", r.rijen.length - 1, "rijen");
  }
  if (!uit.length) return;
  // toevoegen aan de lijst van bouw.mjs (die ze misschien al heeft gemaakt), zonder dubbels
  const lp = path.join(dir, "upload.tsv"), oud = fs.existsSync(lp) ? fs.readFileSync(lp, "utf8").split("\n").filter(Boolean) : [];
  const alle = [...new Set([...oud, ...uit.map((u) => u.join("\t"))])];
  fs.writeFileSync(lp, alle.join("\n") + "\n");
  setOutput(env, "archief", "true");
}

if (import.meta.url === pathToFileURL(process.argv[1]).href)
  main().catch((e) => { console.log("::warning::alaro niet bijgewerkt: " + e.message); });
