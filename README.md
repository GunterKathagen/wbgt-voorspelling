# WBGT-voorspelling voor de hittetool

Dit project berekent automatisch de voorspelde WBGT (Wet Bulb Globe Temperature) voor België en publiceert die samen met de hittetool als website op GitHub Pages. Het doel is niet-commercieel: het algemeen belang en de bescherming van de gezondheid van werknemers bij hitte. De site heeft geen reclame en geen abonnement.

## Wat er gebeurt

- Vier keer per uur kijkt een geplande taak (GitHub Actions) of het ECMWF een nieuwe run heeft. GitHub laat geplande runs bij drukte soms vallen; door vaker te kijken valt dat weg. Die controle gebeurt via de metadata van Open-Meteo en telt niet mee voor de limieten.
- Bij een nieuwe run van IFS HRES (9 km) wordt `wbgt_voorspelling.json` opnieuw berekend: uurwaarden van vandaag tot dag 7, voor 479 punten op een rooster van ongeveer 9 km over België.
- Bij de ensembleruns van 00 en 12 UTC wordt `wbgt_ensemble.json` opnieuw berekend: per cel van 0,25 graden (86 cellen), per dag en per uur (0 tot 23 uur) het 50e, 60e, 75e en 90e percentiel over de 51 leden, in de zon en in de schaduw (formaat `wbgt-ens-2`). De tool toont daarmee per dag de uren waarin het gekozen percentiel boven elke actiewaarde ligt. Het ensemble heeft een stap van 3 uur; Open-Meteo levert uurwaarden, dus de uren zijn bij benadering.
- De WBGT wordt berekend volgens Liljegren et al. (2008), met dezelfde code als in de tool (`scripts/wbgt.mjs`).
- De tool (`site/index.html`) en de twee bestanden worden samen gepubliceerd. Een testversie (`site/test.html`, op de site `test.html`) staat ernaast zolang ze in de repository zit; ze gebruikt dezelfde bestanden. Bezoekers lezen alleen die bestanden en spreken Open-Meteo zelf niet aan. Het verbruik hangt dus niet af van het aantal bezoekers.
- Na elke nieuwe HRES-run bewaart de taak een deel van de voorspelling als archief: per uur de meest recente waarden voor alle punten (WBGT en alle weergegevens), en voor de runs van 00 en 12 UTC alle daguren tot dag 7, de hoogste WBGT per dag en het ensemblebestand zoals het gepubliceerd werd. Een logboek per maand zegt welke taak en welke versie van de code elk bestand maakte, en wat er overgeslagen of misliep. De bestanden komen als bijlagen bij een release per maand (Archief JJJJ-MM), en in het nieuwe jaar maakt de taak één zip van het vorige jaar (Archief JJJJ). Releasebestanden staan buiten de git-geschiedenis, zodat de repository zelf niet groeit. GitHub legt per bestand een grens van 2 GiB en per release 1000 bestanden op (een maand telt er met ALARO ongeveer 560), en geen grens op de totale grootte. Verwacht naar schatting 550 tot 650 MB per jaar voor ECMWF (met het ensemble) en ongeveer 650 MB voor ALARO; de jaarzip wordt dus ongeveer 1,2 tot 1,3 GB, onder de grens van 2 GiB. Uitleg in `archief/LEESMIJ.md`.
- Elke keer kijkt de taak ook of het KMI een nieuwe run van ALARO heeft (runs van 00, 06, 12 en 18 UTC, tot 60 uur vooruit). Die runs komen alleen in het archief, voor dezelfde 479 punten en met dezelfde WBGT-berekening, om ALARO en ECMWF later te kunnen vergelijken (`analyse/vergelijk.py`, ook met de metingen van de KMI-stations). De site en de tool gebruiken ALARO niet. Het KMI houdt alleen de laatste runs bij (ongeveer een dag); de taak bewaart wat nog niet in de maandrelease staat.
- Mislukt een stap, dan blijft het vorige bestand online. Lukt er niets, dan wordt de run als mislukt gemeld en krijgt de eigenaar van de repository een e-mail van GitHub.

## Verbruik bij Open-Meteo

Ongeveer 480 aanvragen per HRES-run (4 runs per dag) en ongeveer 2 200 per ensemblerun (2 per dag): samen ongeveer 6 300 per dag. De gratis limieten zijn 10 000 per dag, 5 000 per uur en 600 per minuut. Daarom wordt het ensemble in 6 delen opgehaald, met telkens een minuut pauze (ongeveer 7 minuten per run).

## Eenmalig opzetten

1. Maak op GitHub een nieuwe repository, bijvoorbeeld `wbgt-voorspelling`. Met een gratis account moet ze publiek zijn om GitHub Pages te kunnen gebruiken.
2. Ga naar **Settings > Pages > Build and deployment** en kies bij **Source**: **GitHub Actions**.
3. Zet de inhoud van deze map in de repository (**Add file > Upload files**): de mappen `scripts`, `site`, `.github` en dit bestand. Laat de map `.github` zich niet uploaden (verborgen map), maak dan via **Add file > Create new file** het bestand `.github/workflows/voorspelling.yml` aan en plak de inhoud erin.
4. Het uploaden start de eerste run vanzelf. Volg ze onder **Actions**. Een volledige eerste run duurt ongeveer 7 minuten. Later kan je een run ook met de hand starten: **Actions > WBGT-voorspelling > Run workflow** (met "Alles opnieuw berekenen" als je niet op een nieuwe run wilt wachten).
5. De site staat daarna op `https://<gebruikersnaam>.github.io/wbgt-voorspelling/`.

## Betalend plan (optioneel)

Neem je een plan bij Open-Meteo, zet de sleutel dan als geheim in de repository: **Settings > Secrets and variables > Actions > New repository secret**, naam `OPEN_METEO_APIKEY`. Zet de sleutel nooit in een bestand. Het script gebruikt dan de servers voor klanten en laat de pauzes weg.

## Aandachtspunten

- De repository en de site zijn publiek, en de naam van het GitHub-account staat in het webadres.
- In een publieke repository schakelt GitHub geplande taken uit na 60 dagen zonder activiteit in de repository. De uurlijkse runs tellen niet als activiteit. Daarom zet de taak op de eerste van elke maand een lege wijziging ("keepalive") in de repository. Valt de taak toch stil, dan verwittigt GitHub vooraf; zet ze dan weer aan onder **Actions**.
- Geplande taken starten bij drukte soms later dan gepland of worden overgeslagen. Met de hand starten kan altijd: **Actions > WBGT-voorspelling > Run workflow**.
- GitHub-servers delen hun IP-adressen met andere gebruikers, en Open-Meteo telt per IP-adres. Een run kan daardoor op een limiet botsen die anderen al gebruikt hebben. Het script probeert dan opnieuw en houdt anders het vorige bestand. Een afspraak met Open-Meteo of een betalend plan lost dat op.
- Gegevens: ECMWF (CC BY 4.0), via Open-Meteo (open-meteo.com, CC BY 4.0). De bronvermelding staat in de tool. Voor het archief ook ALARO en de metingen van de automatische stations: KMI (opendata.meteo.be, CC BY 4.0).
- De voorspelling is niet gekalibreerd of getoetst aan gemeten WBGT. Het vooruitzicht uit het ensemble is experimenteel.

## Lokaal testen

```
OUT_DIR=_site node scripts/bouw.mjs
python3 -m http.server 8000 --directory _site
```

Open daarna `http://localhost:8000`. Een rechtstreeks geopend bestand (`file://`) kan de twee JSON-bestanden niet laden; de tool haalt dan zelf live gegevens op.

## Inhoud

- `site/index.html`: de hittetool
- `site/test.html`: testversie van de hittetool (opbouw in lagen, tab 4 met meerdere werkposten, hoogtecorrectie per plaats, hitte-incident); niet de gewone tool
- `scripts/bouw.mjs`: haalt de gegevens op, berekent de WBGT en schrijft de twee bestanden
- `scripts/wbgt.mjs`: WBGT-berekening volgens Liljegren et al. (2008)
- `scripts/belgie.json`: omtrek van België, om de rasterpunten te kiezen
- `.github/workflows/voorspelling.yml`: de geplande taak en de publicatie op GitHub Pages
- `archief/LEESMIJ.md`: uitleg bij het archief (de bestanden zelf staan bij de releases)
- `scripts/archief_upload.sh`, `scripts/archief_jaar.sh`: zetten het archief bij de releases en maken de jaarzip
- `scripts/alaro.mjs`: bewaart de ALARO-runs van het KMI in het archief, per cel en op de plaats van de KMI-stations
- `scripts/kmi_stations.json`: plaats en hoogte van de automatische KMI-stations (stand 22 december 2026)
- `scripts/grib1.mjs`: leest de GRIB-bestanden van ALARO (editie 1, eenvoudige verpakking)
- `scripts/logboek.mjs`: houdt per maand het logboek van het archief bij (`logboek_JJJJ-MM.csv`)
- `scripts/wbgt_csv.mjs`: WBGT voor een CSV-bestand met uurwaarden (voor de metingen in de vergelijking)
- `analyse/vergelijk.py`: vergelijkt ECMWF, ALARO en de metingen van de KMI-stations; gebruik: `python analyse/vergelijk.py <map met archiefbestanden> --metingen`
