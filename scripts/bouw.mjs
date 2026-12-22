// Bouwt de gegevensbestanden voor de hittetool:
//  - wbgt_voorspelling.json: ECMWF IFS HRES (9 km), uurwaarden van vandaag tot dag 7, op een rooster van
//    ongeveer 9 km over België (formaat "wbgt-be-1", hetzelfde formaat als het ALARO-bestand);
//  - wbgt_ensemble.json: ECMWF IFS-ensemble 0,25 graden (51 leden), per rastercel, per dag en per uur
//    (6 tot 22 uur Brussel) het 50e, 60e, 75e en 90e percentiel over de leden, in de zon en in de schaduw
//    (formaat "wbgt-ens-2"; tot versie 1.27 van de tool was dat per lid het hoogste uur van de dag, "wbgt-ens-1").
// WBGT per punt en per uur volgens Liljegren et al. (2008), met dezelfde code als de tool (wbgt.mjs).
// Gegevens: ECMWF (CC BY 4.0) via Open-Meteo (CC BY 4.0). Niet-commercieel gebruik, in het algemeen belang.
//
// Omgevingsvariabelen:
//   OUT_DIR            map waarin de site wordt klaargezet (standaard _site)
//   PAGES_URL          adres van de gepubliceerde site; wordt gebruikt om de vorige bestanden te hergebruiken
//   FORCE              "true": alles opnieuw berekenen
//   OPEN_METEO_APIKEY  optioneel, sleutel van een betalend plan (als geheim in GitHub, nooit in de code)
//   GITHUB_EVENT_NAME  "push": site opnieuw publiceren met de vorige gegevens
//   ARCHIEF_DIR        tijdelijke map voor de archiefbestanden (standaard archief-tmp); zie archiveer() hieronder
import fs from "node:fs";
import zlib from "node:zlib";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import WBGT from "./wbgt.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const BELGIE = JSON.parse(fs.readFileSync(path.join(HERE, "belgie.json"), "utf8"));
const VARS = ["temperature_2m", "relative_humidity_2m", "wind_speed_10m", "shortwave_radiation", "surface_pressure"];
// voor de uurwaarden ook de gegevens die alleen in het archief komen; 10 variabelen is het maximum dat Open-Meteo
// nog als één aanvraag telt (meer telt zwaarder mee voor de limieten)
const VARS_H = [...VARS, "dew_point_2m", "direct_radiation", "diffuse_radiation", "cloud_cover", "surface_temperature"];
const AW = [29, 26, 22, 18]; // actiewaarden art. V.1-3, § 2, tweede lid
const GRID_H = { nx: 33, ny: 27, lon0: 2.5, lat0: 51.55, dlon: 0.12, dlat: 0.08 };    // ongeveer 8,5 op 8,9 km
const GRID_E = { nx: 17, ny: 9, lon0: 2.375, lat0: 51.625, dlon: 0.25, dlat: 0.25 };  // rooster van het ECMWF-ensemble
const TZ = "Europe/Brussels";
const fDate = new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" });
const fHour = new Intl.DateTimeFormat("en-GB", { timeZone: TZ, hour: "2-digit", hourCycle: "h23" });
const hourOf = (d) => parseInt(fHour.format(d), 10) % 24;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

function inRings(lon, lat, rings) {
  let inside = false;
  for (const r of rings) for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const [xi, yi] = r[i], [xj, yj] = r[j];
    if ((yi > lat) !== (yj > lat) && lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
// cellen waarvan het midden of een hoek in België ligt, zodat grensgemeenten een waarde krijgen
function cellsFor(g) {
  const idx = [], pts = [];
  for (let r = 0; r < g.ny; r++) for (let c = 0; c < g.nx; c++) {
    const lon = g.lon0 + (c + 0.5) * g.dlon, lat = g.lat0 - (r + 0.5) * g.dlat;
    const hit = [[0, 0], [-0.45, -0.45], [0.45, -0.45], [-0.45, 0.45], [0.45, 0.45]]
      .some(([a, b]) => inRings(lon + a * g.dlon, lat + b * g.dlat, BELGIE));
    if (hit) { idx.push(r * g.nx + c); pts.push({ lat, lon }); }
  }
  return { idx, pts };
}
function hosts(env) {
  const key = env.OPEN_METEO_APIKEY || "";
  return key
    ? { api: "https://customer-api.open-meteo.com", ens: "https://customer-ensemble-api.open-meteo.com", key, paid: true }
    : { api: "https://api.open-meteo.com", ens: "https://ensemble-api.open-meteo.com", key: "", paid: false };
}
function url(base, pts, days, model, key, vars = VARS, past = 0) {
  return base + "?latitude=" + pts.map((p) => p.lat.toFixed(3)).join(",") + "&longitude=" + pts.map((p) => p.lon.toFixed(3)).join(",")
    + "&hourly=" + vars.join(",") + "&models=" + model + "&forecast_days=" + days + (past ? "&past_days=" + past : "") + "&timezone=UTC&wind_speed_unit=ms"
    + (key ? "&apikey=" + encodeURIComponent(key) : "");
}
async function getJSON(u, label, tries = 4) {
  for (let i = 1; i <= tries; i++) {
    let r;
    try { r = await fetch(u, { headers: { "User-Agent": "wbgt-voorspelling (GitHub Actions)" } }); }
    catch (e) { log(label, "netwerkfout:", e.message); if (i === tries) throw e; await sleep(15000); continue; }
    if (r.status === 429 || r.status >= 500) {
      log(label, "HTTP", r.status, i < tries ? "opnieuw proberen" : "opgegeven");
      if (i === tries) throw new Error("HTTP " + r.status);
      await sleep(r.status === 429 ? 65000 : 15000); continue;
    }
    const j = await r.json().catch(() => null);
    if (!r.ok || !j || j.error) throw new Error(label + ": HTTP " + r.status + " " + ((j && j.reason) || ""));
    return j;
  }
}
async function tryJSON(u) {
  try { const r = await fetch(u, { cache: "no-store" }); return r.ok ? await r.json() : null; } catch { return null; }
}
async function metaRun(u) {
  const m = await tryJSON(u);
  const t = m && m.last_run_initialisation_time;
  return typeof t === "number" ? new Date(t * 1000).toISOString() : null;
}
// WBGT in de zon en in de schaduw voor één punt en één uur. De straling is het gemiddelde over het
// voorgaande uur; de zonnestand wordt daarom op het midden van dat uur berekend.
function wbgtUur(t, lat, lon, ta, rh, v, S, p) {
  if ([ta, rh, v, S, p].some((x) => x == null || !Number.isFinite(x))) return null;
  S = Math.max(0, S);
  const q = { date: new Date(t.getTime() - 1800000), lat, lon, taC: ta, rhPct: Math.min(100, Math.max(1, rh)), pHpa: p, v, z: 10, S };
  const sh = WBGT.calc({ ...q, S: 0 }).wbgt, zo = S > 0 ? WBGT.calc(q).wbgt : sh;
  return [zo, sh];
}
function encode16(arr, scale) {
  const out = new Int16Array(arr.length);
  for (let i = 0; i < arr.length; i++) {
    const v = arr[i];
    out[i] = Number.isFinite(v) ? Math.max(-32767, Math.min(32767, Math.round(v * scale))) : -32768;
  }
  return Buffer.from(out.buffer).toString("base64");
}
const r1 = (x) => Math.round(x * 10) / 10;

let LAATSTE_UUR = null; // arrays van de laatste berekening van de uurwaarden, voor het archief

// ---------- uurwaarden: IFS HRES 9 km, vandaag tot dag 7 ----------
// Open-Meteo levert ook de dag ervoor (past_days=1), alleen voor het archief: de run van 18 UTC komt pas na
// middernacht UTC binnen en zonder die dag zouden de uren 18 tot 23 UTC van de vorige dag nooit bewaard worden.
// Het sitebestand begint zoals voorheen om 0 u UTC van vandaag.
const VERLEDEN_DAGEN = 1, DAGEN_H = 8;
async function bouwUur(H, run) {
  const { idx, pts } = cellsFor(GRID_H), B = 160, res = [];
  log("uurwaarden:", pts.length, "punten");
  for (let i = 0; i < pts.length; i += B) {
    const ch = pts.slice(i, i + B);
    const j = await getJSON(url(H.api + "/v1/forecast", ch, DAGEN_H, "ecmwf_ifs", H.key, VARS_H, VERLEDEN_DAGEN), "uurwaarden " + (i / B + 1));
    const a = Array.isArray(j) ? j : [j];
    if (a.length !== ch.length) throw new Error("uurwaarden: aantal punten klopt niet");
    res.push(...a);
  }
  const times = res[0].hourly.time.map((s) => new Date(Date.parse(s + "Z")));
  const nt = times.length, nc = pts.length, n = nt * nc;
  // eerste uur van vandaag (UTC): vanaf hier gaat alles naar het sitebestand (ook als Open-Meteo de vorige dag niet zou leveren)
  const off = Math.max(0, nt - DAGEN_H * 24);
  if (nt < DAGEN_H * 24 || times[off].getUTCHours() !== 0) throw new Error("uurwaarden: de reeks begint of eindigt niet zoals verwacht");
  const A = { wbgt_zon: new Float32Array(n), wbgt_schaduw: new Float32Array(n), ta: new Float32Array(n), rh: new Float32Array(n), wind10: new Float32Array(n), straling: new Float32Array(n) };
  const X = { druk: new Float32Array(n), dauwpunt: new Float32Array(n), straling_direct: new Float32Array(n), straling_diffuus: new Float32Array(n),
    bewolking: new Float32Array(n), t_oppervlak: new Float32Array(n) }; // alleen voor het archief
  const num = (x) => (x == null || !Number.isFinite(x) ? NaN : x);
  let leeg = 0;
  for (let k = 0; k < nc; k++) {
    const h = res[k].hourly || {};
    for (let t = 0; t < nt; t++) {
      const i = t * nc + k, ta = h.temperature_2m?.[t], rh = h.relative_humidity_2m?.[t], v = h.wind_speed_10m?.[t], S = h.shortwave_radiation?.[t], p = h.surface_pressure?.[t];
      X.druk[i] = num(p); X.dauwpunt[i] = num(h.dew_point_2m?.[t]); X.straling_direct[i] = num(h.direct_radiation?.[t]); X.straling_diffuus[i] = num(h.diffuse_radiation?.[t]);
      X.bewolking[i] = num(h.cloud_cover?.[t]); X.t_oppervlak[i] = num(h.surface_temperature?.[t]);
      const w = wbgtUur(times[t], pts[k].lat, pts[k].lon, ta, rh, v, S, p);
      if (!w) { A.ta[i] = A.rh[i] = A.wind10[i] = A.straling[i] = A.wbgt_zon[i] = A.wbgt_schaduw[i] = NaN; if (t >= off) leeg++; continue; }
      A.ta[i] = ta; A.rh[i] = rh; A.wind10[i] = v; A.straling[i] = Math.max(0, S); A.wbgt_zon[i] = w[0]; A.wbgt_schaduw[i] = w[1];
    }
  }
  const schaal = { wbgt_zon: 100, wbgt_schaduw: 100, ta: 100, rh: 10, wind10: 100, straling: 10 };
  const data = {}; for (const k of Object.keys(schaal)) data[k] = encode16(A[k].subarray(off * nc), schaal[k]);
  log("uurwaarden klaar:", nt - off, "uren,", leeg, "lege waarden (en", off, "uren van de vorige dag voor het archief)");
  // per punt de roostercel en de hoogte die Open-Meteo gebruikte (de temperatuur is naar die hoogte gecorrigeerd)
  const model = res.map((r) => ({ lat: num(r.latitude), lon: num(r.longitude), hoogte: num(r.elevation) }));
  LAATSTE_UUR = { times, A, X, pts, idx, model };
  return {
    formaat: "wbgt-be-1", bron: "ECMWF IFS HRES (9 km) via Open-Meteo", model: "ecmwf_ifs", run, aangemaakt: new Date().toISOString(),
    raster: { nx: GRID_H.nx, lon0: GRID_H.lon0, lat0: GRID_H.lat0, dlon: GRID_H.dlon, dlat: GRID_H.dlat },
    cellen: idx, tijden: times.slice(off).map((d) => d.toISOString()), schaal, data,
    licentie: "ECMWF-gegevens CC BY 4.0, via Open-Meteo (open-meteo.com, CC BY 4.0)"
  };
}

// ---------- ensemble: IFS 0,25 graden, 51 leden, percentielen per uur ----------
// Per lid en per uur de WBGT; daarna per uur de percentielen over de leden. De tool leidt daaruit per dag af in welke
// uren het gekozen percentiel boven een actiewaarde ligt. Open-Meteo levert uurwaarden; het ensemble zelf heeft een stap
// van 3 uur, dus de uren zijn bij benadering.
const ENS_Q = [50, 60, 75, 90], ENS_UREN = Array.from({ length: 24 }, (_, i) => i); // 0 tot 23 u Brussel: ook nachtwerk
function kwantiel(a, q) { // a oplopend gesorteerd; lineaire interpolatie tussen leden, zoals in de tool
  const h = (a.length - 1) * q, i = Math.floor(h);
  return i + 1 < a.length ? a[i] + (h - i) * (a[i + 1] - a[i]) : a[i];
}
async function bouwEns(H, run, wait) {
  const { idx, pts } = cellsFor(GRID_E), B = 17; // 17 punten x 51 leden x 5 variabelen weegt ongeveer 430 aanvragen
  log("ensemble:", pts.length, "punten");
  const perCel = [], dagSet = new Set();
  for (let i = 0; i < pts.length; i += B) {
    if (i && wait) await sleep(65000); // gratis: hoogstens 600 aanvragen per minuut
    const ch = pts.slice(i, i + B);
    const j = await getJSON(url(H.ens + "/v1/ensemble", ch, 9, "ecmwf_ifs025", H.key), "ensemble " + (i / B + 1));
    const a = Array.isArray(j) ? j : [j];
    if (a.length !== ch.length) throw new Error("ensemble: aantal punten klopt niet");
    a.forEach((loc, li) => {
      const h = loc.hourly, p0 = ch[li];
      const T = h.time.map((s) => new Date(Date.parse(s + "Z")));
      const sfx = Object.keys(h).filter((k) => k.startsWith("temperature_2m")).map((k) => k.slice(14));
      const per = {}; // dag -> uur -> [zon[], schaduw[]]
      sfx.forEach((s) => {
        const ta = h["temperature_2m" + s], rh = h["relative_humidity_2m" + s], v = h["wind_speed_10m" + s], sw = h["shortwave_radiation" + s], pr = h["surface_pressure" + s];
        if (!ta || !rh || !v || !sw || !pr) return;
        for (let t = 0; t < T.length; t++) {
          const hr = hourOf(T[t]); if (hr < ENS_UREN[0] || hr > ENS_UREN[ENS_UREN.length - 1]) continue;
          const w = wbgtUur(T[t], p0.lat, p0.lon, ta[t], rh[t], v[t], sw[t], pr[t]); if (!w) continue;
          const key = fDate.format(T[t]), D = per[key] || (per[key] = {}), U = D[hr] || (D[hr] = [[], []]);
          U[0].push(w[0]); U[1].push(w[1]);
        }
      });
      const out = {};
      for (const [key, D] of Object.entries(per)) {
        // per percentiel een rij met een waarde per uur (x10, geheel getal; null als er te weinig leden zijn)
        const zon = ENS_Q.map(() => []), sch = ENS_Q.map(() => []); let n = 0;
        ENS_UREN.forEach((u) => {
          const U = D[u], ok = U && U[0].length >= 10; if (ok) n++;
          const zs = ok ? U[0].slice().sort((x, y) => x - y) : null, ss = ok ? U[1].slice().sort((x, y) => x - y) : null;
          ENS_Q.forEach((q, qi) => { zon[qi].push(ok ? Math.round(kwantiel(zs, q / 100) * 10) : null); sch[qi].push(ok ? Math.round(kwantiel(ss, q / 100) * 10) : null); });
        });
        if (n >= 6) { out[key] = [zon, sch]; dagSet.add(key); }
      }
      perCel.push(out);
    });
  }
  const dagen = [...dagSet].sort();
  log("ensemble klaar:", dagen.length, "dagen");
  return {
    formaat: "wbgt-ens-2", bron: "ECMWF IFS-ensemble 0,25° via Open-Meteo", model: "ecmwf_ifs025", run, aangemaakt: new Date().toISOString(),
    leden: 51, aw: AW, q: ENS_Q, uren: ENS_UREN, schaal: 10, tijdzone: "Europe/Brussels",
    uitleg: "data[cel][dag] = [zon, schaduw]; zon[i][u] = percentiel q[i] over de leden van de WBGT op uur uren[u] (x schaal). Open-Meteo levert uurwaarden; het ensemble heeft een stap van 3 uur.",
    raster: { nx: GRID_E.nx, lon0: GRID_E.lon0, lat0: GRID_E.lat0, dlon: GRID_E.dlon, dlat: GRID_E.dlat },
    cellen: idx, dagen, data: perCel.map((c) => dagen.map((k) => c[k] || null)),
    licentie: "ECMWF-gegevens CC BY 4.0, via Open-Meteo (open-meteo.com, CC BY 4.0)"
  };
}

// ---------- archief: tijdreeks, daguren tot dag 7 en dagmaxima ----------
// De bestanden komen niet in de repository maar als bijlagen bij een release per maand (archief-JJJJ-MM);
// scripts/archief_upload.sh zet ze daar en maakt na elk jaar één zip (archief-JJJJ). Releasebestanden staan buiten
// de git-geschiedenis, zodat de repository niet groeit. De bestanden van een run worden achteraf niet gewijzigd.
//   reeks_<run>.csv.gz  : per uur de meest recente voorspelling (vanaf het vorige bewaarde uur tot run + 5 uur)
//   vooruit_<run>.csv.gz: alleen 00 en 12 UTC; alle daguren (8 tot 18 uur Brussel) tot dag 7, met alle weergegevens
//   maxima_<run>.csv.gz : alleen 00 en 12 UTC; per dag de hoogste WBGT (8 tot 18 uur Brussel) tot dag 7
//   ensemble_<run>.json.gz: alleen 00 en 12 UTC; het ensemblebestand zoals de site het publiceert (zie main)
//   logboek.jsonl       : gebeurtenissen van deze taak, door scripts/logboek.mjs in logboek_JJJJ-MM.csv gezet
// CSV met puntkomma en decimale komma (Belgische Excel); cellen.csv geeft de coördinaten per cel, met de roostercel
// en de hoogte die Open-Meteo gebruikte.
// Het laatst bewaarde uur staat in archief_status.json op de gepubliceerde site.
const fLokaal = new Intl.DateTimeFormat("sv-SE", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
const komma = (x, d) => (Number.isFinite(x) ? x.toFixed(d).replace(".", ",") : "");
function schrijfGz(file, tekst) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, zlib.gzipSync(Buffer.from(tekst, "utf8"), { level: 9 }));
}
// voegt bestanden toe aan de uploadlijst (release, bestand), zonder dubbels
function voegToe(dir, paren) {
  fs.mkdirSync(dir, { recursive: true });
  const lp = path.join(dir, "upload.tsv"), oud = fs.existsSync(lp) ? fs.readFileSync(lp, "utf8").split("\n").filter(Boolean) : [];
  fs.writeFileSync(lp, [...new Set([...oud, ...paren.map((p) => p.join("\t"))])].join("\n") + "\n");
}
// een regel voor het maandlogboek (scripts/logboek.mjs zet ze in logboek_JJJJ-MM.csv)
function gebeurtenis(dir, g) {
  fs.mkdirSync(dir, { recursive: true });
  fs.appendFileSync(path.join(dir, "logboek.jsonl"), JSON.stringify({ tijd_utc: new Date().toISOString(), ...g }) + "\n");
}
// korte vingerafdruk van een tekst (FNV-1a), om veranderingen te herkennen
function kort(t) { let h = 0x811c9dc5; for (let i = 0; i < t.length; i++) { h ^= t.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; } return h.toString(16).padStart(8, "0"); }
function archiveer(dir, run, U, st) {
  if (!run || !U) return null;
  const R = Date.parse(run), stamp = run.slice(0, 13) + "Z", rel = "archief-" + run.slice(0, 7);
  const { times, A, X, pts, idx, model } = U, nc = pts.length, uit = [], tel = {};
  const volledig = [0, 12].includes(new Date(R).getUTCHours());
  const KOP = "tijd_utc;tijd_brussel;cel;wbgt_zon;wbgt_schaduw;ta;rh;dauwpunt;wind10;straling;straling_direct;straling_diffuus;druk;bewolking;t_oppervlak";
  const rij = (d, i, k, extra) => d.toISOString().slice(0, 16) + "Z;" + fLokaal.format(d) + ";" + (extra !== undefined ? extra + ";" : "") + idx[k] + ";" + komma(A.wbgt_zon[i], 1) + ";" + komma(A.wbgt_schaduw[i], 1) + ";"
    + komma(A.ta[i], 1) + ";" + komma(A.rh[i], 0) + ";" + komma(X.dauwpunt[i], 1) + ";" + komma(A.wind10[i], 1) + ";" + komma(A.straling[i], 0) + ";"
    + komma(X.straling_direct[i], 0) + ";" + komma(X.straling_diffuus[i], 0) + ";" + komma(X.druk[i], 1) + ";" + komma(X.bewolking[i], 0) + ";" + komma(X.t_oppervlak[i], 1);
  fs.mkdirSync(dir, { recursive: true });
  // reeks
  if (st.laatste_run !== run) {
    const start = Math.max(st.laatste_uur ? Date.parse(st.laatste_uur) + 3600000 : R, times[0].getTime(), R - 48 * 3600000);
    const eind = R + 5 * 3600000, rijen = [KOP];
    let laatste = null;
    times.forEach((d, t) => {
      const ms = d.getTime(); if (ms < start || ms > eind) return;
      for (let k = 0; k < nc; k++) rijen.push(rij(d, t * nc + k, k));
      laatste = d.toISOString();
    });
    if (laatste) { schrijfGz(path.join(dir, "reeks_" + stamp + ".csv.gz"), rijen.join("\n") + "\n"); uit.push("reeks_" + stamp + ".csv.gz"); st.laatste_uur = laatste; tel.reeks = rijen.length - 1; log("archief: reeks", rijen.length - 1, "rijen"); }
  }
  if (volledig && st.laatste_run !== run) {
    // vooruit
    const runDag0 = Date.parse(fDate.format(new Date(R))), vr = [KOP.replace("tijd_brussel;", "tijd_brussel;dagen_vooruit;")];
    times.forEach((d, t) => {
      const hr = hourOf(d); if (hr < 8 || hr > 18 || d.getTime() < R) return;
      const vooruit = Math.round((Date.parse(fDate.format(d)) - runDag0) / 86400000);
      for (let k = 0; k < nc; k++) vr.push(rij(d, t * nc + k, k, vooruit));
    });
    if (vr.length > 1) { schrijfGz(path.join(dir, "vooruit_" + stamp + ".csv.gz"), vr.join("\n") + "\n"); uit.push("vooruit_" + stamp + ".csv.gz"); tel.vooruit = vr.length - 1; log("archief: vooruit", vr.length - 1, "rijen"); }
    // dagmaxima
    const mx = {};
    times.forEach((d, t) => {
      const hr = hourOf(d); if (hr < 8 || hr > 18) return;
      const dag = fDate.format(d), M = mx[dag] || (mx[dag] = [new Float32Array(nc).fill(-99), new Float32Array(nc).fill(-99), new Uint8Array(nc)]);
      for (let k = 0; k < nc; k++) {
        const i = t * nc + k; if (!Number.isFinite(A.wbgt_zon[i])) continue;
        if (A.wbgt_zon[i] > M[0][k]) M[0][k] = A.wbgt_zon[i];
        if (A.wbgt_schaduw[i] > M[1][k]) M[1][k] = A.wbgt_schaduw[i];
        M[2][k]++;
      }
    });
    const mr = ["run_utc;dag;dagen_vooruit;cel;max_zon;max_schaduw"];
    for (const dag of Object.keys(mx).sort()) {
      const M = mx[dag], vooruit = Math.round((Date.parse(dag) - runDag0) / 86400000);
      if (vooruit < 0) continue; // de vorige dag (alleen opgehaald voor de reeks)
      for (let k = 0; k < nc; k++) if (M[2][k] >= 6) mr.push(stamp + ";" + dag + ";" + vooruit + ";" + idx[k] + ";" + komma(M[0][k], 1) + ";" + komma(M[1][k], 1));
    }
    if (mr.length > 1) { schrijfGz(path.join(dir, "maxima_" + stamp + ".csv.gz"), mr.join("\n") + "\n"); uit.push("maxima_" + stamp + ".csv.gz"); tel.maxima = mr.length - 1; log("archief: maxima", mr.length - 1, "rijen"); }
  }
  if (!uit.length) return null;
  // cellen en uitleg gaan mee in elke maandrelease; per cel ook de roostercel en de hoogte die Open-Meteo gebruikte
  const m = model || [], cellen = "cel;lat;lon;lat_model;lon_model;hoogte_model\n" + idx.map((c, k) => c + ";" + komma(pts[k].lat, 3) + ";" + komma(pts[k].lon, 3) + ";"
    + komma(m[k]?.lat, 4) + ";" + komma(m[k]?.lon, 4) + ";" + komma(m[k]?.hoogte, 0)).join("\n") + "\n";
  fs.writeFileSync(path.join(dir, "cellen.csv"), cellen);
  uit.push("cellen.csv");
  const leesmij = path.join(HERE, "..", "archief", "LEESMIJ.md");
  if (fs.existsSync(leesmij)) { fs.copyFileSync(leesmij, path.join(dir, "LEESMIJ.md")); uit.push("LEESMIJ.md"); }
  voegToe(dir, uit.map((f) => [rel, f]));
  gebeurtenis(dir, { bron: "ECMWF HRES", modelrun: stamp, resultaat: "bewaard",
    rijen: (tel.reeks || 0) + (tel.vooruit || 0) + (tel.maxima || 0),
    details: Object.entries(tel).map(([k, v]) => k + " " + v).join(", ") + ", roostercellen " + kort(cellen) });
  st.laatste_run = run; st.bijgewerkt = new Date().toISOString();
  return st;
}

export async function main(env = process.env) {
  const OUT = env.OUT_DIR || "_site";
  fs.mkdirSync(OUT, { recursive: true });
  const H = hosts(env), force = env.FORCE === "true", push = env.GITHUB_EVENT_NAME === "push";
  const wait = !H.paid && env.TEST_NO_WAIT !== "1";
  const base = env.PAGES_URL ? env.PAGES_URL.replace(/\/?$/, "/") : "";
  const prevH = base ? await tryJSON(base + "wbgt_voorspelling.json") : null;
  const prevE = base ? await tryJSON(base + "wbgt_ensemble.json") : null;
  const prevA = (base ? await tryJSON(base + "archief_status.json") : null) || {};
  // metadata-aanvragen tellen niet mee voor de limieten van Open-Meteo
  const runH = await metaRun("https://api.open-meteo.com/data/ecmwf_ifs/static/meta.json");
  const runE = await metaRun("https://ensemble-api.open-meteo.com/data/ecmwf_ifs025_ensemble/static/meta.json");
  const age = (f) => (f && Date.parse(f.aangemaakt)) ? Date.now() - Date.parse(f.aangemaakt) : Infinity;
  const needH = force || !prevH || (runH ? prevH.run !== runH : age(prevH) > 6 * 3600000);
  // het ensemble alleen bij de runs van 00 en 12 UTC, of als het bestand ouder is dan 30 uur (spaart aanvragen)
  const needE = force || !prevE || age(prevE) > 30 * 3600000 || (runE && prevE.run !== runE && [0, 12].includes(new Date(runE).getUTCHours()));
  log("vorige uurwaarden:", prevH ? prevH.run || prevH.aangemaakt : "geen", "| nieuwe run:", runH || "onbekend", "| bouwen:", needH);
  log("vorig ensemble:", prevE ? prevE.run || prevE.aangemaakt : "geen", "| nieuwe run:", runE || "onbekend", "| bouwen:", needE);
  if (!needH && !needE && !push) { setOutput(env, "changed", "false"); log("niets nieuws, site blijft zoals ze is"); return; }

  let fout = 0, gebouwd = 0;
  const ADIR = env.ARCHIEF_DIR || "archief-tmp";
  async function stap(need, prev, file, bouw, bron) {
    if (need) {
      try { const o = await bouw(); fs.writeFileSync(path.join(OUT, file), JSON.stringify(o)); gebouwd++; return o; }
      catch (e) {
        fout++; console.log("::warning::" + file + " niet vernieuwd: " + e.message + (prev ? " (vorige versie blijft staan)" : ""));
        gebeurtenis(ADIR, { bron, resultaat: "fout", details: e.message }); setOutput(env, "archief", "true");
      }
    }
    if (prev) fs.writeFileSync(path.join(OUT, file), JSON.stringify(prev));
    return null;
  }
  await stap(needH, prevH, "wbgt_voorspelling.json", () => bouwUur(H, runH), "ECMWF HRES");
  let statusA = prevA;
  if (needH && LAATSTE_UUR) {
    try { const st = archiveer(ADIR, runH, LAATSTE_UUR, { ...prevA }); if (st) { statusA = st; fs.writeFileSync(path.join(ADIR, "status_vorig.json"), JSON.stringify(prevA) + "\n"); setOutput(env, "archief", "true"); } }
    catch (e) { console.log("::warning::archief niet bijgewerkt: " + e.message); gebeurtenis(ADIR, { bron: "ECMWF HRES", modelrun: runH, resultaat: "fout", details: "archief: " + e.message }); setOutput(env, "archief", "true"); }
  }
  fs.writeFileSync(path.join(OUT, "archief_status.json"), JSON.stringify(statusA, null, 1) + "\n");
  if (needH && needE && wait) await sleep(65000);
  const ens = await stap(needE, prevE, "wbgt_ensemble.json", () => bouwEns(H, runE, wait), "ECMWF-ensemble");
  // het ensemble zoals gepubliceerd ook in het archief: Open-Meteo bewaart de afzonderlijke leden maar enkele dagen,
  // zodat de percentielen achteraf niet meer te berekenen zijn
  if (ens && ens.run) {
    try {
      const stamp = ens.run.slice(0, 13) + "Z", naam = "ensemble_" + stamp + ".json.gz", rel = "archief-" + ens.run.slice(0, 7);
      schrijfGz(path.join(ADIR, naam), JSON.stringify(ens));
      voegToe(ADIR, [[rel, naam]]);
      gebeurtenis(ADIR, { bron: "ECMWF-ensemble", modelrun: stamp, resultaat: "bewaard", rijen: ens.cellen?.length || 0, details: (ens.dagen?.length || 0) + " dagen, " + (ens.leden || "?") + " leden" });
      setOutput(env, "archief", "true"); log("archief:", naam);
    } catch (e) { console.log("::warning::ensemble niet in het archief: " + e.message); }
  }
  fs.copyFileSync(path.join(HERE, "..", "site", "index.html"), path.join(OUT, "index.html"));
  // testversie van de tool, naast de gewone (alleen als het bestand bestaat)
  const testp = path.join(HERE, "..", "site", "test.html");
  if (fs.existsSync(testp)) fs.copyFileSync(testp, path.join(OUT, "test.html"));
  if (!gebouwd && !push) {
    // niets nieuws kunnen maken: de site blijft staan, de run wordt als mislukt gemeld zodat de eigenaar een mail krijgt
    setOutput(env, "changed", "false"); log("geen nieuwe gegevens kunnen maken"); process.exitCode = 1; return;
  }
  setOutput(env, "changed", "true");
  log("klaar", fout ? "(met " + fout + " fout(en), zie de waarschuwingen)" : "");
}
function setOutput(env, k, v) { if (env.GITHUB_OUTPUT) fs.appendFileSync(env.GITHUB_OUTPUT, k + "=" + v + "\n"); }

// hulpfuncties die scripts/alaro.mjs gebruikt, zodat beide archieven dezelfde cellen, tijden en WBGT-berekening hebben
export { cellsFor, GRID_H, wbgtUur, komma, fLokaal, schrijfGz, log, sleep, setOutput, voegToe, gebeurtenis };

if (import.meta.url === pathToFileURL(process.argv[1]).href) main().catch((e) => { console.error(e); process.exit(1); });
