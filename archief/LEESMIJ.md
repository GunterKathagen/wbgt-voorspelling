# Archief van de WBGT-voorspelling

De geplande taak bewaart hier na elke nieuwe ECMWF-run (IFS HRES, 9 km) een deel van de voorspelling. Bestaande bestanden worden nooit overschreven, zodat een doorlopende tijdreeks ontstaat. Alle bestanden zijn CSV met puntkomma als scheidingsteken en een komma als decimaalteken (Belgische Excel; in R: `read.csv2`). Ze zijn gecomprimeerd (`.csv.gz`); pak ze uit met 7-Zip of een gelijkaardig programma.

## Bestanden

- `cellen.csv`: per rastercel (`cel`) de coördinaten van het midden (`lat`, `lon`, graden). Het rooster is ongeveer 9 km.
- `reeks/JJJJ/MM/<run>.csv.gz`: per uur de meest recente voorspelling, voor alle cellen. Elk bestand bevat de uren vanaf het vorige bewaarde uur tot en met 5 uur na het begin van de run, zodat elk uur uit de nieuwste beschikbare run komt (0 tot 5 uur vooruit).
  - `tijd_utc`, `tijd_brussel`: het uur
  - `wbgt_zon`, `wbgt_schaduw`: WBGT in °C, berekend volgens Liljegren et al. (2008)
  - `ta`: luchttemperatuur op 2 m (°C); `rh`: relatieve vochtigheid (%); `dauwpunt`: dauwpunt op 2 m (°C); `wind10`: wind op 10 m (m/s)
  - `straling`: globale straling; `straling_direct`, `straling_diffuus`: de directe en diffuse straling op een horizontaal vlak; alle drie het gemiddelde over het voorgaande uur (W/m²)
  - `druk`: luchtdruk aan het oppervlak (hPa)
  - De WBGT is berekend uit `ta`, `rh`, `wind10`, `straling` en `druk`, met de zonnestand op het midden van het voorgaande uur. De directe en diffuse straling en het dauwpunt worden bewaard voor latere herberekeningen; de huidige berekening schat de verdeling direct/diffuus zelf uit de globale straling.
- `vooruit/JJJJ/MM/<run>.csv.gz`: alleen voor de runs van 00 en 12 UTC. Alle daguren (8 tot 18 uur Brussel) vanaf het begin van de run tot dag 7, voor alle cellen, met dezelfde kolommen als `reeks` en daarnaast `dagen_vooruit` (0 = de dag van de run). Hiermee kunnen ook de vooruitzichten later opnieuw berekend worden.
- `maxima/JJJJ/MM/<run>.csv.gz`: alleen voor de runs van 00 en 12 UTC. Per cel en per dag de hoogste WBGT tussen 8 en 18 uur (Brussel), voor vandaag tot dag 7.
  - `run_utc`, `dag`, `dagen_vooruit` (0 = de dag van de run), `cel`, `max_zon`, `max_schaduw`
- `status.json`: het laatst bewaarde uur en de laatste run (voor de taak zelf).

## Bron en beperkingen

Gegevens: ECMWF (CC BY 4.0), via Open-Meteo (CC BY 4.0). Het zijn de waarden zoals Open-Meteo ze levert (punt op het modelrooster, temperatuur gecorrigeerd voor de hoogte, vochtigheid afgeleid uit het dauwpunt, straling omgezet naar uurgemiddelden), niet de oorspronkelijke modelbestanden van het ECMWF. Na ongeveer 90 uur zijn de modelgegevens 3-uurlijks en na 144 uur 6-uurlijks; Open-Meteo zet ze om naar uurwaarden. De voorspellingen zijn niet gekalibreerd of getoetst aan gemeten WBGT. Valt een run uit, dan vult de volgende run de ontbrekende uren aan zolang ze nog in de voorspelling zitten.
