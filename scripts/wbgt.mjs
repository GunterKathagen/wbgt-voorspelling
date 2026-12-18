// Liljegren et al. (2008): WBGT in de zon en in de schaduw. Zelfde code als in de tool (index.html).
const WBGT = (() => {
  const PI = 3.1415926535897932, TWOPI = 6.2831853071795864, DEG_RAD = 0.017453292519943295, RAD_DEG = 57.295779513082323;
  const SOLAR_CONST = 1367, STEFANB = 5.6696e-8, Cp = 1003.5, M_AIR = 28.97, M_H2O = 18.015;
  const RATIO = Cp * M_AIR / M_H2O, R_AIR = 8314.34 / M_AIR, Pr = Cp / (Cp + 1.25 * R_AIR);
  const EMIS_WICK = 0.95, ALB_WICK = 0.4, D_WICK = 0.007, L_WICK = 0.0254;
  const EMIS_GLOBE = 0.95, ALB_GLOBE = 0.05, D_GLOBE = 0.0508, EMIS_SFC = 0.999, ALB_SFC = 0.45;
  const CZA_MIN = 0.00873, NORMSOLAR_MAX = 0.85, REF_HEIGHT = 2, MIN_SPEED = 0.13, CONV = 0.02, MAX_ITER = 500;
  const frac = x => x - Math.trunc(x);
  function daynum(y, m, d) { const b = [0,0,31,59,90,120,151,181,212,243,273,304,334]; const leap = (y%4===0 && y%100!==0) || y%400===0; return b[m] + d + (leap && m > 2 ? 1 : 0); }
  function solarPosition(year, month, dayFrac, lat, lon) {
    const dn = daynum(year, month, Math.trunc(dayFrac));
    const dy = year - 2000;
    let dd = dy * 365 + Math.trunc(dy / 4) + dn; if (year > 2000) dd += 1;
    let dJ = dd - 1.5; const cJ = dJ / 36525; let ut = frac(dayFrac); dJ += ut; ut *= 24;
    const ma = frac((357.528 + 0.9856003 * dJ) / 360) * TWOPI;
    const ml = frac((280.460 + 0.9856474 * dJ) / 360) * TWOPI;
    const mo = (23.439 - 4e-7 * dJ) * DEG_RAD;
    const ecl = (1.915 * Math.sin(ma) + 0.020 * Math.sin(2 * ma)) * DEG_RAD + ml;
    const dist = 1.00014 - 0.01671 * Math.cos(ma) - 0.00014 * Math.cos(2 * ma);
    let ra = Math.atan2(Math.cos(mo) * Math.sin(ecl), Math.cos(ecl)); if (ra < 0) ra += TWOPI; ra = frac(ra / TWOPI) * 24;
    const dec = Math.asin(Math.sin(mo) * Math.sin(ecl));
    let g = 24110.54841 + cJ * (8640184.812866 + cJ * (0.093104 - cJ * 6.2e-6)); g = frac(g / 3600 / 24) * 24; if (g < 0) g += 24;
    let lmst = g + ut * 1.00273790934 + lon / 15; lmst = frac(lmst / 24) * 24; if (lmst < 0) lmst += 24;
    let lha = lmst - ra; if (lha < -12) lha += 24; else if (lha > 12) lha -= 24;
    const latr = lat * DEG_RAD; lha = lha / 24 * TWOPI;
    const alt = Math.asin(Math.sin(dec) * Math.sin(latr) + Math.cos(dec) * Math.cos(lha) * Math.cos(latr));
    const tanAlt = Math.abs(alt) < 1.57079615 ? Math.tan(alt) : 6e6;
    const a = alt * RAD_DEG; let refr;
    if (a < -1 || tanAlt === 6e6) refr = 0;
    else if (a < 19.225) refr = (0.1594 + a * (0.0196 + 0.00002 * a)) * 1013.25 / ((1 + a * (0.505 + 0.0845 * a)) * 288);
    else refr = 0.00452 * (1013.25 / 288) / tanAlt;
    return { elev: a + refr, dist };
  }
  function solarParams(solar, elev, dist) {
    const cza = Math.cos((90 - elev) * DEG_RAD);
    let toa = SOLAR_CONST * Math.max(0, cza) / (dist * dist); if (cza < CZA_MIN) toa = 0;
    let fdir = 0;
    if (toa > 0) { const n = Math.min(solar / toa, NORMSOLAR_MAX); solar = n * toa; fdir = n > 0 ? Math.max(Math.min(Math.exp(3 - 1.34 * n - 1.65 / n), 0.9), 0) : 0; }
    else solar = solar; // zoals in de C-code: straling blijft ongewijzigd als de zon onder de horizon staat
    return { cza, solar, fdir };
  }
  const esat = tk => 1.004 * 6.1121 * Math.exp(17.502 * (tk - 273.15) / (tk - 32.18));
  const dewPoint = e => { const z = Math.log(e / (6.1121 * 1.004)); return 273.15 + 240.97 * z / (17.502 - z); };
  const visc = T => 2.6693e-6 * Math.sqrt(M_AIR * T) / (3.617 * 3.617 * ((T / 97 - 2.9) / 0.4 * (-0.034) + 1.048));
  const tcond = T => (Cp + 1.25 * R_AIR) * visc(T);
  const diffu = (T, P) => 3.64e-4 * Math.pow(T / Math.sqrt(132 * 647.3), 2.334) * Math.pow(36.4 * 218, 1/3) * Math.pow(132 * 647.3, 5/12) * Math.sqrt(1 / M_AIR + 1 / M_H2O) / (P / 1013.25) * 1e-4;
  const evap = T => (313.15 - T) / 30 * (-71100) + 2.4073e6;
  const emisAtm = (T, rh) => 0.575 * Math.pow(rh * esat(T), 0.143);
  function hSphere(T, P, v) { const d = P * 100 / (R_AIR * T); const Re = Math.max(v, MIN_SPEED) * d * D_GLOBE / visc(T); return (2 + 0.6 * Math.sqrt(Re) * Math.pow(Pr, 0.3333)) * tcond(T) / D_GLOBE; }
  function hCyl(T, P, v) { const d = P * 100 / (R_AIR * T); const Re = Math.max(v, MIN_SPEED) * d * D_WICK / visc(T); return 0.281 * Math.pow(Re, 0.6) * Math.pow(Pr, 0.44) * tcond(T) / D_WICK; }
  function tGlobe(Ta, rh, P, v, S, fdir, cza) {
    let prev = Ta, nw = NaN;
    for (let i = 0; i < MAX_ITER; i++) {
      const Tref = 0.5 * (prev + Ta); const h = hSphere(Tref, P, v);
      nw = Math.pow(0.5 * (emisAtm(Ta, rh) * Ta ** 4 + EMIS_SFC * Ta ** 4) - h / (STEFANB * EMIS_GLOBE) * (prev - Ta)
        + S / (2 * STEFANB * EMIS_GLOBE) * (1 - ALB_GLOBE) * (fdir * (1 / (2 * cza) - 1) + 1 + ALB_SFC), 0.25);
      if (Math.abs(nw - prev) < CONV) return nw - 273.15;
      prev = 0.9 * prev + 0.1 * nw;
    }
    return NaN;
  }
  function tNwb(Ta, rh, P, v, S, fdir, cza) {
    const sza = Math.acos(Math.max(-1, Math.min(1, cza))); const eair = rh * esat(Ta);
    let prev = dewPoint(eair), nw = NaN;
    for (let i = 0; i < MAX_ITER; i++) {
      const Tref = 0.5 * (prev + Ta); const h = hCyl(Tref, P, v);
      const Fatm = STEFANB * EMIS_WICK * (0.5 * (emisAtm(Ta, rh) * Ta ** 4 + EMIS_SFC * Ta ** 4) - prev ** 4)
        + (1 - ALB_WICK) * S * ((1 - fdir) * (1 + 0.25 * D_WICK / L_WICK) + fdir * ((fdir > 0 ? Math.tan(sza) / PI : 0) + 0.25 * D_WICK / L_WICK) + ALB_SFC);
      const ew = esat(prev); const dens = P * 100 / (R_AIR * Tref); const Sc = visc(Tref) / (dens * diffu(Tref, P));
      nw = Ta - evap(Tref) / RATIO * (ew - eair) / (P - ew) * Math.pow(Pr / Sc, 0.56) + Fatm / h;
      if (Math.abs(nw - prev) < CONV) return nw - 273.15;
      prev = 0.9 * prev + 0.1 * nw;
    }
    return NaN;
  }
  function wind2m(v, z, S, cza, urban = false, dT = 0) {
    if (z === REF_HEIGHT) return v;
    const L = [[1,1,2,4,0,5,6,0],[1,2,3,4,0,5,6,0],[2,2,3,4,0,4,4,0],[3,3,4,4,0,0,0,0],[3,4,4,4,0,0,0,0],[0,0,0,0,0,0,0,0]];
    let i, j;
    if (cza > 0) { j = S >= 925 ? 0 : S >= 675 ? 1 : S >= 175 ? 2 : 3; i = v >= 6 ? 4 : v >= 5 ? 3 : v >= 3 ? 2 : v >= 2 ? 1 : 0; }
    else { j = dT >= 0 ? 6 : 5; i = v >= 2.5 ? 2 : v >= 2 ? 1 : 0; }
    const ex = urban ? [0.15,0.15,0.20,0.25,0.30,0.30] : [0.07,0.07,0.10,0.15,0.35,0.55];
    return Math.max(v * Math.pow(REF_HEIGHT / z, ex[L[i][j] - 1]), MIN_SPEED);
  }
  // date: JS Date (tijdstip); taC °C, rhPct %, pHpa hPa, v m/s op hoogte z, S W/m² globale straling
  function calc({ date, lat, lon, taC, rhPct, pHpa = 1013, v, z = 10, S, urban = false }) {
    const y = date.getUTCFullYear(), m = date.getUTCMonth() + 1;
    const dayFrac = date.getUTCDate() + (date.getUTCHours() + date.getUTCMinutes() / 60) / 24;
    const sp = solarPosition(y, m, dayFrac, lat, lon);
    const p = solarParams(S, sp.elev, sp.dist);
    const u2 = wind2m(v, z, p.solar, p.cza, urban);
    const Ta = taC + 273.15, rh = rhPct / 100;
    const tg = tGlobe(Ta, rh, pHpa, u2, p.solar, p.fdir, p.cza);
    const tn = tNwb(Ta, rh, pHpa, u2, p.solar, p.fdir, p.cza);
    return { wbgt: 0.1 * taC + 0.2 * tg + 0.7 * tn, tg, tnwb: tn, u2, cza: p.cza, solar: p.solar, fdir: p.fdir };
  }
  return { calc, solarPosition };
})();
export default WBGT;
