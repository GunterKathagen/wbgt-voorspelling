"""Eenmalige berekening: hoogte rond elke plaats van de hittetool volgens Copernicus DEM GLO-90.
Schrijft per punt de percentielen van de hoogte binnen een straal, en per vak van het hoogteraster dezelfde percentielen."""
import csv, gzip, json, math, os, subprocess, sys
import numpy as np, rasterio
HIER = os.path.dirname(os.path.abspath(__file__)); BRON = "https://copernicus-dem-90m.s3.eu-central-1.amazonaws.com/"
os.makedirs("dem", exist_ok=True); T = {}
for la in range(49, 52):
    for lo in range(2, 7):
        n = f"Copernicus_DSM_COG_30_N{la:02d}_00_E{lo:03d}_00_DEM"; p = f"dem/{n}.tif"
        r = subprocess.run(["curl", "-sSf", "--retry", "3", "-o", p, BRON + n + "/" + n + ".tif"], capture_output=True, text=True)
        if r.returncode: print("ontbreekt", n, r.stderr.strip()); continue
        with rasterio.open(p) as d: T[(la, lo)] = (d.read(1), d.transform); print(n, d.width, d.height, d.transform.a, d.transform.e)
def punten(la0, la1, lo0, lo1):
    """alle rastercellen met hun midden in het kader: lat, lon, hoogte"""
    A, O, H = [], [], []
    for (a, o), (z, t) in T.items():
        if a > la1 + .01 or a + 1 < la0 - .01 or o > lo1 + .01 or o + 1 < lo0 - .01: continue
        c0, c1 = max(0, math.floor((lo0 - t.c) / t.a - .5)), min(z.shape[1], math.ceil((lo1 - t.c) / t.a + .5))
        r0, r1 = max(0, math.floor((la1 - t.f) / t.e - .5)), min(z.shape[0], math.ceil((la0 - t.f) / t.e + .5))
        if c1 <= c0 or r1 <= r0: continue
        x = t.c + (np.arange(c0, c1) + .5) * t.a; y = t.f + (np.arange(r0, r1) + .5) * t.e
        Y, X = np.meshgrid(y, x, indexing="ij"); k = (Y >= la0) & (Y <= la1) & (X >= lo0) & (X <= lo1)
        A.append(Y[k]); O.append(X[k]); H.append(z[r0:r1, c0:c1][k])
    return (np.concatenate(A), np.concatenate(O), np.concatenate(H)) if A else (np.array([]),) * 3
Q = [0, 5, 10, 25, 50, 75]; ST = [0.3, 0.5, 1.0, 2.0]
def rond(la, lo):
    d = 2.05 / 111.195; e = d / math.cos(math.radians(la)); A, O, H = punten(la - d, la + d, lo - e, lo + e)
    km = np.hypot((A - la) * 111.195, (O - lo) * 111.195 * math.cos(math.radians(la))); u = [float(H[km.argmin()])]
    for s in ST: h = H[km <= s]; u += [float(v) for v in np.percentile(h, Q)] + [float(h.mean())]
    return u
with open(os.path.join(HIER, "punten.csv"), encoding="utf-8") as f: P = list(csv.reader(f, delimiter=";"))[1:]
kop = ["id", "punt"] + [f"{'gem' if q is None else 'p%d' % q}_{int(s * 1000)}" for s in ST for q in Q + [None]]
with open(os.path.join(HIER, "uit_punten.csv"), "w", newline="") as f:
    w = csv.writer(f, delimiter=";"); w.writerow(kop)
    for i, la, lo in P: w.writerow([i] + ["%.1f" % v for v in rond(float(la), float(lo))])
g = json.load(open(os.path.join(HIER, "raster.json"))); R = np.zeros((4, g["ny"], g["nx"]), np.int16)
for r in range(g["ny"]):
    for c in range(g["nx"]):
        la1 = g["lat0"] - r * g["dlat"]; lo0 = g["lon0"] + c * g["dlon"]; _, _, H = punten(la1 - g["dlat"], la1, lo0, lo0 + g["dlon"])
        if len(H): R[:3, r, c] = np.rint(np.percentile(H, [10, 25, 50])); R[3, r, c] = round(float(H.mean()))
with gzip.open(os.path.join(HIER, "uit_raster.i2.gz"), "wb") as f: f.write(R.astype("<i2").tobytes())
print("klaar", len(P), R.shape, R.max())
