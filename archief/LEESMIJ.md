# Archief van de WBGT-voorspelling

Na elke nieuwe ECMWF-run (IFS HRES, 9 km) bewaart de geplande taak een deel van de voorspelling. De bestanden staan niet in de repository zelf, maar als bijlagen bij releases (GitHub > Releases), zodat de repository zelf niet groeit:

- **Archief JJJJ-MM**: één release per maand, aangevuld na elke run.
- **Archief JJJJ (volledig jaar)**: in het nieuwe jaar maakt de taak één zip met alle maanden van het vorige jaar, per maand in een eigen map. Dat bestand kan in één keer gedownload en bv. in Drive bewaard worden. De maandreleases blijven staan.

De bestanden van een run worden achteraf niet gewijzigd. Alle bestanden zijn CSV met puntkomma als scheidingsteken en een komma als decimaalteken (Belgische Excel; in R: `read.csv2`). De meeste zijn gecomprimeerd (`.csv.gz`); pak ze uit met 7-Zip of een gelijkaardig programma.

## Bestanden

- `cellen.csv`: per rastercel (`cel`) de coördinaten van het midden (`lat`, `lon`, graden). Het rooster is ongeveer 9 km. Daarnaast wat Open-Meteo voor die cel teruggeeft: het midden van de roostercel van het model die gebruikt is (`lat_model`, `lon_model`, graden) en de hoogte waarnaar de temperatuur gecorrigeerd is (`hoogte_model`, m, uit een hoogtemodel van 90 m). Het bestand wordt bij elke run opnieuw geschreven; verandert Open-Meteo iets aan het rooster of de hoogtes, dan is dat in het logboek te zien (`roostercellen` met een andere code).
- `reeks_<run>.csv.gz`: per uur de meest recente voorspelling, voor alle cellen. Elk bestand bevat de uren vanaf het vorige bewaarde uur tot en met 5 uur na het begin van de run, zodat elk uur uit de nieuwste beschikbare run komt (0 tot 5 uur vooruit).
  - `tijd_utc`, `tijd_brussel`: het uur
  - `wbgt_zon`, `wbgt_schaduw`: WBGT in °C, berekend volgens Liljegren et al. (2008)
  - `ta`: luchttemperatuur op 2 m (°C); `rh`: relatieve vochtigheid (%); `dauwpunt`: dauwpunt op 2 m (°C); `wind10`: wind op 10 m (m/s)
  - `straling`: globale straling; `straling_direct`, `straling_diffuus`: de directe en diffuse straling op een horizontaal vlak; alle drie het gemiddelde over het voorgaande uur (W/m²)
  - `druk`: luchtdruk aan het oppervlak (hPa)
  - `bewolking`: totale bewolking op dat moment (%); `t_oppervlak`: temperatuur van het oppervlak (°C), die bij zon ver boven de luchttemperatuur kan liggen
  - De WBGT is berekend uit `ta`, `rh`, `wind10`, `straling` en `druk`, met de zonnestand op het midden van het voorgaande uur. De directe en diffuse straling, het dauwpunt, de bewolking en de oppervlaktetemperatuur worden bewaard voor latere herberekeningen en vergelijkingen; de huidige berekening schat de verdeling direct/diffuus zelf uit de globale straling.
- `vooruit_<run>.csv.gz`: alleen voor de runs van 00 en 12 UTC. Alle daguren (8 tot 18 uur Brussel) vanaf het begin van de run tot dag 7, voor alle cellen, met dezelfde kolommen als `reeks` en daarnaast `dagen_vooruit` (0 = de dag van de run). Hiermee kunnen ook de vooruitzichten later opnieuw berekend worden.
- `maxima_<run>.csv.gz`: alleen voor de runs van 00 en 12 UTC. Per cel en per dag de hoogste WBGT tussen 8 en 18 uur (Brussel), voor vandaag tot dag 7.
  - `run_utc`, `dag`, `dagen_vooruit`, `cel`, `max_zon`, `max_schaduw`
- `ensemble_<run>.json.gz`: alleen voor de runs van 00 en 12 UTC. Het ensemblebestand zoals de site het voor die run publiceerde (ECMWF IFS-ensemble, 0,25°, 51 leden): per cel van het ensemblerooster en per dag de percentielen 50, 60, 75 en 90 van de WBGT per uur, in de zon en in de schaduw. De uitleg van de opbouw staat in het bestand zelf (`uitleg`). Het is JSON, geen CSV. Open-Meteo bewaart de afzonderlijke leden maar enkele dagen, dus achteraf zijn deze percentielen niet meer te berekenen; de leden zelf worden niet bewaard.
- `logboek_JJJJ-MM.csv`: een regel per gebeurtenis van die maand: een modelrun bewaard, een ALARO-run overgeslagen, een fout bij het ophalen.
  - `tijd_utc`; `taak` (nummer van de taak in GitHub Actions, met de poging als die niet de eerste is); `commit` (versie van de code); `aanleiding` (`schedule`, `workflow_dispatch` of `push`)
  - `bron` (ECMWF HRES, ECMWF-ensemble of ALARO), `modelrun`, `resultaat` (`bewaard`, `overgeslagen` of `fout`), `rijen` (aantal bewaarde rijen), `details`
  - Bij ALARO staan in `details` ook de procescode uit de GRIB-bestanden (die verandert als het KMI een andere modelversie gebruikt), het rooster en wanneer het KMI de bestanden op zijn server zette. Een ALARO-run die nog niet volledig is, komt alleen in het logboek als hij als oudste op de server staat (en dus binnenkort verdwijnt) of als er een onverwachte fout is.
  - Mislukt het bewaren van een bestand, dan komt het logboek van die taak niet in de release; de regels staan dan alleen in het verslag van GitHub Actions.

`<run>` is het begin van de modelrun in UTC, bv. `2026-12-19T00Z`. Het laatst bewaarde uur staat in `archief_status.json` op de gepubliceerde site.

## ALARO (KMI)

Naast ECMWF bewaart de taak ook de runs van ALARO, het model van het KMI, om de twee later te kunnen vergelijken (`analyse/vergelijk.py` in de repository). De site en de tool gebruiken ALARO niet. Het eerste ALARO-bestand is de run van 21 december 2026, 06 UTC.

- `alaro_<run>.csv.gz`: per run (00, 06, 12 en 18 UTC) de uren 1 tot 60 na het begin van de run, voor dezelfde cellen als `cellen.csv`.
  - `tijd_utc`, `tijd_brussel`, `stap` (uren na het begin van de run), `cel`
  - `wbgt_zon`, `wbgt_schaduw`, `ta`, `rh`, `wind10`, `straling`, `druk`: zoals in `reeks`, met dezelfde berekening
  - `straling_kwant`: de afrondingsstap van de straling in dat uur (W/m²), zie hieronder
  - `bewolking`: totale bewolking op dat moment (%)
  - `t950`, `t925`, `t900`, `t850`: temperatuur op 950, 925, 900 en 850 hPa (°C), om achteraf een hoogtecorrectie met het werkelijke temperatuurverloop in de hoogte te kunnen doen
- `alaro_stations_<run>.csv.gz`: dezelfde uren en kolommen op de plaats van de automatische KMI-stations, met `code`, `station`, `hoogte_station` (m) en `hoogte_alaro` (hoogte van het ALARO-rooster op die plaats, m) in plaats van `cel`. Bedoeld om ALARO achteraf met de metingen te vergelijken zonder via het celmidden te gaan; ook dit zijn waarden zonder hoogtecorrectie. Alleen in dit bestand ook:
  - `t_oppervlak`: temperatuur van het oppervlak (°C)
  - `neerslag`: neerslag in het voorgaande uur (mm)
  - `langgolf_netto`: netto langgolvige straling aan het oppervlak, gemiddelde over het voorgaande uur (W/m², negatief = het oppervlak straalt meer uit dan het ontvangt); `langgolf_kwant`: de afrondingsstap daarvan, zoals bij `straling_kwant`
  - `lage_bewolking`: lage bewolking op dat moment (%)
- `cellen_alaro.csv`: per cel (`cel`, zoals in `cellen.csv`) de hoogte van het ALARO-rooster op die plaats (`hoogte_alaro`, m).

Het stationsbestand en de kolommen `bewolking` en `t950` tot `t850` bestaan voor alle ALARO-runs: de eerste runs (vanaf 21 december 2026, 06 UTC) stonden op 22 december nog op de server van het KMI en zijn toen opnieuw verwerkt.

Later toegevoegd, op 22 december 2026: de kolommen `bewolking` en `t_oppervlak` in `reeks` en `vooruit`, de kolommen `lat_model`, `lon_model` en `hoogte_model` in `cellen.csv`, de vijf extra kolommen in `alaro_stations`, en de bestanden `ensemble` en `logboek`. Ze bestaan vanaf de eerste run die na die aanpassing bewaard is; in oudere bestanden ontbreken ze (de kolomkop toont het). Sindsdien staan in `cellen_alaro.csv` alleen nog `cel` en `hoogte_alaro`; de coördinaten staan in `cellen.csv`.

Het KMI levert ALARO op een rooster van ongeveer 4 km (0,053 bij 0,035 graden). De waarden zijn bilineair geïnterpoleerd naar het midden van elke cel, zonder correctie voor de hoogte; Open-Meteo corrigeert de temperatuur van ECMWF wel naar de hoogte van het punt. Een verschil in temperatuur tussen de twee modellen kan dus deels van de hoogte komen, vooral in de Ardennen. Temperatuur, relatieve vochtigheid en wind (uit de twee componenten op 10 m) komen rechtstreeks uit het model. De druk aan het oppervlak is afgeleid uit de druk op zeeniveau en de hoogte van het rooster. De straling is in het model opgeteld sinds het begin van de run; het uurgemiddelde is het verschil tussen twee opeenvolgende uren gedeeld door 3600. Het KMI bewaart die optelling met 8 bits per waarde, zodat het uurgemiddelde op `straling_kwant` afgerond is: in december 1 tot 9 W/m², in de zomer naar schatting enkele tientallen W/m², vooral verder in de run. Negatieve verschillen door die afronding staan op 0.

Het KMI houdt alleen de laatste runs bij (ongeveer een dag). Valt de taak langer uit, dan zijn die runs niet meer te bewaren.

## Bron en beperkingen

Gegevens: ECMWF (CC BY 4.0), via Open-Meteo (CC BY 4.0); ALARO: KMI (opendata.meteo.be, CC BY 4.0). Het zijn de waarden zoals Open-Meteo ze levert (punt op het modelrooster, temperatuur gecorrigeerd voor de hoogte, vochtigheid afgeleid uit het dauwpunt, straling omgezet naar uurgemiddelden), niet de oorspronkelijke modelbestanden van het ECMWF. Na ongeveer 90 uur zijn de modelgegevens 3-uurlijks en na 144 uur 6-uurlijks; Open-Meteo zet ze om naar uurwaarden. De voorspellingen zijn niet gekalibreerd of getoetst aan gemeten WBGT. Valt een run uit of mislukt het bewaren, dan vult de volgende run de ontbrekende uren aan zolang Open-Meteo ze nog levert (de taak vraagt ook de vorige dag op, en nooit meer dan 48 uur terug); de aangevulde uren staan dan in het `reeks`-bestand van die volgende run, met de waarden die Open-Meteo op dat moment voor die uren had, en de bestanden `vooruit` en `maxima` van de uitgevallen run ontbreken. Op 19 en 20 december 2026 ontbreken de uren 18 tot 23 UTC (19 tot 1 u Brusselse tijd): de run van 18 UTC komt pas na middernacht UTC binnen en de taak vroeg toen de vorige dag nog niet op. Uitzonderlijk staat een uur in twee `reeks`-bestanden; neem dan dat van de jongste run.
