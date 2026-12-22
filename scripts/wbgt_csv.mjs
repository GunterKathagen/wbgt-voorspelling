// WBGT voor een CSV-bestand met uurwaarden, met dezelfde berekening als de tool (wbgt.mjs, zoals wbgtUur in bouw.mjs),
// maar met een vrij te kiezen hoogte van de windmeting. Gebruikt door analyse/vergelijk.py voor de KMI-metingen.
// gebruik: node scripts/wbgt_csv.mjs invoer.csv uitvoer.csv
// invoer (komma, punt als decimaalteken): tijd_utc (einde van het uur), lat, lon, ta (°C), rh (%), wind (m/s), z (m), straling (W/m², gemiddelde over het uur), druk (hPa)
// uitvoer: dezelfde kolommen plus wbgt_zon en wbgt_schaduw (leeg als een invoerwaarde ontbreekt)
import fs from "node:fs";
import WBGT from "./wbgt.mjs";

const [,, IN, OUT] = process.argv;
const lines = fs.readFileSync(IN, "utf8").replace(/\r/g, "").trim().split("\n");
const kop = lines[0].split(","), ix = Object.fromEntries(kop.map((k, i) => [k, i]));
for (const k of ["tijd_utc", "lat", "lon", "ta", "rh", "wind", "z", "straling", "druk"]) if (!(k in ix)) throw new Error("kolom ontbreekt: " + k);
const num = (s) => (s === undefined || s === "" ? NaN : +s);
const uit = [lines[0] + ",wbgt_zon,wbgt_schaduw"];
for (let r = 1; r < lines.length; r++) {
  const c = lines[r].split(","), t = Date.parse(c[ix.tijd_utc]);
  const ta = num(c[ix.ta]), rh = num(c[ix.rh]), v = num(c[ix.wind]), z = num(c[ix.z]), S = num(c[ix.straling]), p = num(c[ix.druk]);
  let zo = "", sh = "";
  if ([t, ta, rh, v, z, S, p].every(Number.isFinite)) {
    const q = { date: new Date(t - 1800000), lat: num(c[ix.lat]), lon: num(c[ix.lon]), taC: ta, rhPct: Math.min(100, Math.max(1, rh)), pHpa: p, v, z, S: Math.max(0, S) };
    const a = WBGT.calc({ ...q, S: 0 }).wbgt, b = q.S > 0 ? WBGT.calc(q).wbgt : a;
    if (Number.isFinite(a) && Number.isFinite(b)) { zo = b.toFixed(2); sh = a.toFixed(2); }
  }
  uit.push(lines[r] + "," + zo + "," + sh);
}
fs.writeFileSync(OUT, uit.join("\n") + "\n");
