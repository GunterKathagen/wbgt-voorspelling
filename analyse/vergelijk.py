#!/usr/bin/env python3
"""Vergelijkt de gearchiveerde voorspellingen van ECMWF en ALARO met elkaar en, op vraag, met de uurmetingen
van de automatische weerstations van het KMI (opendata.meteo.be, CC BY 4.0).

Gebruik:
  python analyse/vergelijk.py MAP [--uit UITMAP] [--van JJJJ-MM-DD] [--tot JJJJ-MM-DD] [--metingen]

MAP bevat de (uitgepakte of gecomprimeerde) bestanden van een of meer maandreleases: reeks_*, vooruit_*, alaro_*,
cellen.csv en cellen_alaro.csv. --van en --tot beperken de runs die gelezen worden.
Uitvoer in UITMAP (standaard ./vergelijking): CSV-tabellen en samenvatting.md.
Nodig: Python 3.9 of later met pandas en numpy; voor --metingen ook node (WBGT uit de metingen met dezelfde code
als de tool, via scripts/wbgt_csv.mjs) en toegang tot opendata.meteo.be.

Wat het script vergelijkt (ALARO min ECMWF, of model min meting):
  kort      : beide modellen zo dicht mogelijk bij hun run (ALARO 1 tot 6 uur, ECMWF de reeks, 0 tot 5 uur)
  zelfde run: de runs van 00 en 12 UTC van beide modellen, overdag (8 tot 18 uur Brussel), per klasse van uren vooruit
  dagmaxima : hoogste WBGT in de zon tussen 8 en 18 uur, per cel en per dag, uit dezelfde runs
  metingen  : per station (dichtstbijzijnde cel) de modellen tegenover de meting
Een verschil tussen twee modellen zegt niet welk model juist zit; alleen de metingen zeggen iets over juistheid,
en ook die alleen op de plaatsen van de stations.
"""
import argparse, glob, io, os, re, subprocess, sys, tempfile, urllib.parse, urllib.request
from pathlib import Path
import numpy as np
import pandas as pd

VARS = ["ta", "rh", "wind10", "straling", "wbgt_zon", "wbgt_schaduw"]
LEADS = [(1, 6), (7, 24), (25, 48), (49, 60)]
AWS = "https://opendata.meteo.be/service/aws/wfs"
HIER = Path(__file__).resolve().parent


def lees(map_, patroon, van, tot):
    delen = []
    for f in sorted(glob.glob(os.path.join(map_, patroon))):
        m = re.search(r"(\d{4}-\d{2}-\d{2})T(\d{2})Z", os.path.basename(f))
        if not m or (van and m.group(1) < van) or (tot and m.group(1) > tot):
            continue
        d = pd.read_csv(f, sep=";", decimal=",")
        d["run"] = pd.Timestamp(m.group(1) + "T" + m.group(2) + ":00", tz="UTC")
        delen.append(d)
    if not delen:
        return pd.DataFrame()
    d = pd.concat(delen, ignore_index=True)
    d["t"] = pd.to_datetime(d.tijd_utc, utc=True)
    return d


def regio(lat, lon):
    return np.where((lon < 3.2) & (lat > 51.0), "kust", np.where((lat < 50.45) & (lon > 5.0), "Ardennen", "rest"))


KLASSEN = [f"{a} tot {b} u" for a, b in LEADS]


def leadklasse(h):
    out = pd.Series("", index=h.index)
    for (a, b), k in zip(LEADS, KLASSEN):
        out[(h >= a) & (h <= b)] = k
    return pd.Categorical(out, categories=[""] + KLASSEN, ordered=True)


def stat(df, a, b, groep=None, vars_=VARS):
    rijen = []
    for keys, g in (df.groupby(groep, observed=True) if groep else [("alles", df)]):
        r = {"groep": keys if isinstance(keys, str) else " / ".join(map(str, keys if isinstance(keys, tuple) else (keys,))), "n": len(g)}
        for v in vars_:
            if v + a in g and v + b in g:
                x = (g[v + a] - g[v + b]).dropna()
                r[v + " gem.verschil"] = round(x.mean(), 2) if len(x) else np.nan
                r[v + " gem.abs"] = round(x.abs().mean(), 2) if len(x) else np.nan
        rijen.append(r)
    return pd.DataFrame(rijen)


def md(df):
    kol = [str(c) for c in df.columns]
    regels = ["| " + " | ".join(kol) + " |", "|" + "---|" * len(kol)]
    for r in df.itertuples(index=False):
        regels.append("| " + " | ".join("" if (isinstance(x, float) and np.isnan(x)) else str(x).replace("|", "\\|") for x in r) + " |")
    return "\n".join(regels)


def metingen(tmin, tmax, uit):
    """uurmetingen van alle KMI-stations; tijdstempel = einde van het uur (UTC)"""
    cache = uit / "metingen_aws.csv"
    if cache.exists():
        m = pd.read_csv(cache)
        m["t"] = pd.to_datetime(m.t, utc=True)
        if m.t.min() <= tmin and m.t.max() >= tmax:
            return m
    flt = f"timestamp >= '{tmin:%Y-%m-%dT%H:%M:%S}' AND timestamp <= '{tmax:%Y-%m-%dT%H:%M:%S}'"
    q = {"service": "WFS", "version": "2.0.0", "request": "GetFeature", "typenames": "aws:aws_1hour", "outputformat": "csv", "count": "500000", "CQL_FILTER": flt}
    with urllib.request.urlopen(AWS + "?" + urllib.parse.urlencode(q), timeout=300) as r:
        m = pd.read_csv(io.BytesIO(r.read()))
    q = {"service": "WFS", "version": "2.0.0", "request": "GetFeature", "typenames": "aws:aws_station", "outputformat": "csv"}
    with urllib.request.urlopen(AWS + "?" + urllib.parse.urlencode(q), timeout=120) as r:
        st = pd.read_csv(io.BytesIO(r.read()))
    xy = st.the_geom.str.extract(r"POINT \(([-\d.]+) ([-\d.]+)\)").astype(float)   # het KMI geeft breedte, dan lengte
    st = st.assign(lat=xy[0], lon=xy[1])[["code", "name", "lat", "lon"]]
    m = m.merge(st, on="code", how="left")
    m["t"] = pd.to_datetime(m.timestamp).dt.tz_localize("UTC")
    ten = m.wind_speed_10m.notna()
    m = pd.DataFrame({"t": m.t, "code": m.code, "station": m.name, "lat": m.lat, "lon": m.lon, "ta": m.temp_dry_shelter_avg,
                      "rh": m.humidity_rel_shelter_avg, "wind": np.where(ten, m.wind_speed_10m, m.wind_speed_avg_30m),
                      "z": np.where(ten, 10, 30), "straling": m.short_wave_from_sky_avg, "druk": m.pressure})
    with tempfile.TemporaryDirectory() as tmp:
        i, o = Path(tmp) / "in.csv", Path(tmp) / "uit.csv"
        m.assign(tijd_utc=m.t.dt.strftime("%Y-%m-%dT%H:%M:%SZ"))[["tijd_utc", "lat", "lon", "ta", "rh", "wind", "z", "straling", "druk"]].to_csv(i, index=False)
        subprocess.run(["node", str(HIER.parent / "scripts" / "wbgt_csv.mjs"), str(i), str(o)], check=True)
        w = pd.read_csv(o)
    m["wbgt_zon"], m["wbgt_schaduw"] = w.wbgt_zon.values, w.wbgt_schaduw.values
    m.to_csv(cache, index=False)
    return m


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("map"); ap.add_argument("--uit", default="vergelijking"); ap.add_argument("--van"); ap.add_argument("--tot")
    ap.add_argument("--metingen", action="store_true")
    a = ap.parse_args()
    uit = Path(a.uit); uit.mkdir(parents=True, exist_ok=True)
    cel = pd.read_csv(os.path.join(a.map, "cellen.csv"), sep=";", decimal=",")
    cel["regio"] = regio(cel.lat.values, cel.lon.values)
    ec = lees(a.map, "reeks_*.csv*", a.van, a.tot)
    vo = lees(a.map, "vooruit_*.csv*", a.van, a.tot)
    al = lees(a.map, "alaro_*.csv*", a.van, a.tot)
    if ec.empty or al.empty:
        sys.exit("geen reeks- of alarobestanden gevonden in " + a.map)
    ec = ec.sort_values(["cel", "t", "run"]).drop_duplicates(["cel", "t"], keep="last")
    al["lead"] = al.stap
    tekst = ["# Vergelijking ECMWF en ALARO", "",
             f"Periode van de runs: {al.run.min():%Y-%m-%d %H} tot {al.run.max():%Y-%m-%d %H} UTC; {al.run.nunique()} ALARO-runs, "
             f"ECMWF-reeks van {ec.t.min():%Y-%m-%d %H} tot {ec.t.max():%Y-%m-%d %H} UTC.",
             "Verschillen zijn ALARO min ECMWF (of model min meting); gem.abs is het gemiddelde absolute verschil. "
             "Eenheden: °C, %, m/s, W/m².", ""]

    # kort: beide zo dicht mogelijk bij hun run
    ak = al[al.lead <= 6].sort_values("lead").drop_duplicates(["cel", "t"], keep="first")
    k = ak.merge(ec[["t", "cel"] + VARS], on=["t", "cel"], suffixes=("_al", "_ec")).merge(cel[["cel", "regio"]], on="cel")
    k.to_csv(uit / "paren_kort.csv", index=False)
    t1 = pd.concat([stat(k, "_al", "_ec"), stat(k, "_al", "_ec", "regio")])
    t1.to_csv(uit / "tabel_kort.csv", index=False)
    tekst += ["## Kort na de run", f"{k.t.nunique()} uren, {len(k)} paren (cel en uur).", "", md(t1), ""]

    # zelfde run (00 en 12 UTC), overdag
    if not vo.empty:
        z = al[al.run.dt.hour.isin([0, 12])].merge(vo[["run", "t", "cel", "dagen_vooruit"] + VARS], on=["run", "t", "cel"], suffixes=("_al", "_ec"))
        z = z.merge(cel[["cel", "regio"]], on="cel")
        z["vooruit"] = leadklasse(z.lead)
        z.to_csv(uit / "paren_zelfde_run.csv", index=False)
        t2 = stat(z, "_al", "_ec", "vooruit")
        t2.to_csv(uit / "tabel_zelfde_run.csv", index=False)
        tekst += ["## Dezelfde run, overdag (8 tot 18 uur)", f"{z.run.nunique()} runs, {len(z)} paren.", "", md(t2), ""]
        # dagmaxima met alle 11 daguren in beide modellen
        z["dag"] = z.tijd_brussel.str[:10]
        g = z.groupby(["run", "dag", "dagen_vooruit", "cel"]).agg(n=("t", "size"), al=("wbgt_zon_al", "max"), ec=("wbgt_zon_ec", "max")).reset_index()
        g = g[g.n == 11]
        g.to_csv(uit / "dagmaxima.csv", index=False)
        if len(g):
            t3 = g.assign(d=g.al - g.ec).groupby("dagen_vooruit").agg(n=("d", "size"), ALARO_mediaan=("al", "median"), ECMWF_mediaan=("ec", "median"),
                                                                     gem_verschil=("d", "mean"), gem_abs=("d", lambda x: x.abs().mean())).round(2).reset_index()
            t3.to_csv(uit / "tabel_dagmaxima.csv", index=False)
            tekst += ["## Dagmaxima van de WBGT in de zon (8 tot 18 uur)", "Alleen dagen met alle 11 daguren in beide modellen.", "", md(t3), ""]

    # metingen
    if a.metingen:
        tmin, tmax = min(ec.t.min(), al.t.min()), max(ec.t.max(), al.t.max())
        m = metingen(tmin, tmax, uit)
        # dichtstbijzijnde cel per station
        st = m.groupby("code").agg(station=("station", "first"), lat=("lat", "first"), lon=("lon", "first"), z=("z", "first")).reset_index()
        dd = ((st.lat.values[:, None] - cel.lat.values[None]) ** 2 + ((st.lon.values[:, None] - cel.lon.values[None]) * np.cos(np.radians(50.6))) ** 2)
        st["cel"] = cel.cel.values[dd.argmin(1)]
        st["afstand_km"] = (np.sqrt(dd.min(1)) * 111.2).round(1)
        st.to_csv(uit / "stations.csv", index=False)
        mm = m.merge(st[["code", "cel"]], on="code").rename(columns={"wind": "wind10"})
        mm.loc[mm.z != 10, "wind10"] = np.nan                 # wind op 30 m niet vergelijken met wind op 10 m
        mv = mm[["t", "code", "station", "cel"] + VARS]
        rij = []
        x = mv.merge(ec[["t", "cel"] + VARS], on=["t", "cel"], suffixes=("_m", "_mod"))
        rij.append(stat(x, "_mod", "_m").assign(groep="ECMWF reeks (0 tot 5 u)"))
        if not vo.empty:
            v2 = vo.copy(); v2["lead"] = ((v2.t - v2.run).dt.total_seconds() / 3600).round().astype(int)
            x = mv.merge(v2[["t", "cel", "lead"] + VARS], on=["t", "cel"], suffixes=("_m", "_mod")); x["vooruit"] = leadklasse(x.lead)
            x = x[x.vooruit != ""]
            rij.append(stat(x, "_mod", "_m", "vooruit").assign(groep=lambda d: "ECMWF " + d.groep))
        x = mv.merge(al[["t", "cel", "lead"] + VARS], on=["t", "cel"], suffixes=("_m", "_mod")); x["vooruit"] = leadklasse(x.lead)
        rij.append(stat(x[x.vooruit != ""], "_mod", "_m", "vooruit").assign(groep=lambda d: "ALARO " + d.groep))
        t4 = pd.concat(rij, ignore_index=True)
        t4.to_csv(uit / "tabel_metingen.csv", index=False)
        tekst += ["## Tegenover de metingen van de KMI-stations",
                  f"{st.shape[0]} stations, elk vergeleken met de dichtstbijzijnde cel (gemiddeld {st.afstand_km.mean():.1f} km). "
                  "Wind alleen voor stations met een meting op 10 m. De WBGT uit de metingen is berekend met dezelfde code als de tool. "
                  "Een station is een punt; een cel is een gemiddelde over enkele km, en de hoogte kan verschillen. "
                  "De recentste metingen zijn nog niet gevalideerd door het KMI.", "", md(t4), ""]
    (uit / "samenvatting.md").write_text("\n".join(tekst), encoding="utf-8")
    print("klaar:", uit / "samenvatting.md")


if __name__ == "__main__":
    main()
