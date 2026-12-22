// Kleine lezer voor GRIB editie 1, alleen wat de ALARO-bestanden van het KMI gebruiken:
// een regelmatig lengte-breedterooster (gegevensvoorstelling 0), eenvoudige verpakking (simple packing), geen bitmap.
// Alles wat daarvan afwijkt geeft een fout, zodat er nooit stilzwijgend verkeerde waarden uitkomen.
// Waarde = (R + X * 2^E) / 10^D  (WMO Manual on Codes, FM 92 GRIB editie 1).

const u24 = (b, o) => (b[o] << 16) | (b[o + 1] << 8) | b[o + 2];
const u16 = (b, o) => (b[o] << 8) | b[o + 1];
const s16 = (b, o) => { const v = u16(b, o); return v & 0x8000 ? -(v & 0x7fff) : v; };       // tekenbit + grootte
const s24 = (b, o) => { const v = u24(b, o); return v & 0x800000 ? -(v & 0x7fffff) : v; };
function ibm(b, o) {                                                                           // IBM-zwevendekommagetal, 4 bytes
  const s = b[o] & 0x80 ? -1 : 1, e = (b[o] & 0x7f) - 64, m = u24(b, o + 1);
  return m === 0 ? 0 : s * (m / 16777216) * Math.pow(16, e);
}

// geeft een lijst berichten: { param, tabel, centrum, proces (code van het model of de modelversie), niveautype, niveau, stap, Ni, Nj, lat1, lon1, lat2, lon2, jPositief, waarden, bits, E, D, kwant }
// houd (optioneel): functie die op de kop van een bericht ({ niveautype, niveau, stap }) beslist of het gelezen wordt;
// zo worden berichten die niet nodig zijn (bv. hogere drukniveaus) niet uitgepakt
export function leesGrib1(buf, houd = null) {
  const b = buf instanceof Uint8Array ? buf : new Uint8Array(buf), uit = [];
  let o = 0;
  while (o < b.length) {
    if (b[o] !== 0x47 || b[o + 1] !== 0x52 || b[o + 2] !== 0x49 || b[o + 3] !== 0x42) {      // "GRIB"
      if (b.subarray(o).every((x) => x === 0)) break;                                         // opvulling op het einde
      throw new Error("GRIB: geen bericht op positie " + o);
    }
    const lengte = u24(b, o + 4), ed = b[o + 7];
    if (ed !== 1) throw new Error("GRIB: editie " + ed + ", alleen editie 1 wordt gelezen");
    if (o + lengte > b.length) throw new Error("GRIB: bestand afgebroken (bericht op " + o + ")");
    if (String.fromCharCode(...b.subarray(o + lengte - 4, o + lengte)) !== "7777") throw new Error("GRIB: einde van bericht ontbreekt");
    // sectie 1 (PDS)
    const p = o + 8, pl = u24(b, p), vlag = b[p + 7];
    if (!(vlag & 0x80)) throw new Error("GRIB: geen roosterbeschrijving");
    if (vlag & 0x40) throw new Error("GRIB: bitmap wordt niet ondersteund");
    const eenheid = b[p + 17], P1 = b[p + 18], P2 = b[p + 19], tri = b[p + 20];
    let stap = tri === 10 ? P1 * 256 + P2 : (tri >= 2 && tri <= 5 ? P2 : P1);
    if (eenheid === 0) stap /= 60; else if (eenheid !== 1) throw new Error("GRIB: tijdseenheid " + eenheid);
    const D = s16(b, p + 26);
    if (houd && !houd({ niveautype: b[p + 9], niveau: u16(b, p + 10), stap })) { o += lengte; continue; }
    // sectie 2 (GDS)
    const g = p + pl, gl = u24(b, g);
    if (b[g + 5] !== 0) throw new Error("GRIB: roostertype " + b[g + 5] + ", alleen een lengte-breedterooster");
    const Ni = u16(b, g + 6), Nj = u16(b, g + 8);
    const lat1 = s24(b, g + 10) / 1000, lon1 = s24(b, g + 13) / 1000, lat2 = s24(b, g + 17) / 1000, lon2 = s24(b, g + 20) / 1000;
    const scan = b[g + 27];
    if (scan & 0x80) throw new Error("GRIB: rooster van oost naar west wordt niet ondersteund");
    if (scan & 0x20) throw new Error("GRIB: kolomsgewijze volgorde wordt niet ondersteund");
    // sectie 4 (BDS)
    const d = g + gl, dl = u24(b, d), dv = b[d + 3];
    if (dv & 0xf0) throw new Error("GRIB: alleen eenvoudige verpakking op roosterpunten (vlag " + (dv >> 4) + ")");
    const E = s16(b, d + 4), R = ibm(b, d + 6), bits = b[d + 10], n = Ni * Nj;
    const fE = Math.pow(2, E), fD = Math.pow(10, -D), w = new Float64Array(n);
    if (bits === 0) w.fill(R * fD);
    else {
      if (bits > 32) throw new Error("GRIB: " + bits + " bits per waarde");
      const start = d + 11;
      if (start + Math.ceil(n * bits / 8) > d + dl) throw new Error("GRIB: te weinig gegevens");
      if (bits <= 24) {                                   // snelle weg: bits uit een schuivend venster van 32 bits
        const mask = (1 << bits) - 1;
        let acc = 0, nacc = 0, q = start;
        for (let k = 0; k < n; k++) {
          while (nacc < bits) { acc = ((acc << 8) | b[q++]) >>> 0; nacc += 8; }
          const x = (acc >>> (nacc - bits)) & mask;
          nacc -= bits; acc = nacc ? acc & ((1 << nacc) - 1) : 0;
          w[k] = (R + x * fE) * fD;
        }
      } else {
        let pos = start * 8;
        for (let k = 0; k < n; k++, pos += bits) {
          let x = 0;
          for (let r = 0; r < bits; r++) { const q = pos + r; x = x * 2 + ((b[q >> 3] >> (7 - (q & 7))) & 1); }
          w[k] = (R + x * fE) * fD;
        }
      }
    }
    uit.push({ param: b[p + 8], tabel: b[p + 3], centrum: b[p + 4], proces: b[p + 5], niveautype: b[p + 9], niveau: u16(b, p + 10), stap, tri,
      Ni, Nj, lat1, lon1, lat2, lon2, jPositief: !!(scan & 0x40), waarden: w, bits, E, D, kwant: bits ? fE * fD : 0 });
    o += lengte;
  }
  return uit;
}
