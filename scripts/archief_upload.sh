#!/usr/bin/env bash
# Zet de archiefbestanden van deze run als bijlagen bij de release van de maand (archief-JJJJ-MM)
# en maakt in het nieuwe jaar één zip van het vorige jaar (zie archief_jaar.sh).
# Nodig: gh (GitHub CLI) met GH_TOKEN en het recht contents: write.
set -euo pipefail
DIR=${1:-archief-tmp}
[ -s "$DIR/upload.tsv" ] || { echo "geen archiefbestanden"; exit 0; }
while IFS=$'\t' read -r rel file; do
  [ -n "$rel" ] || continue
  if ! gh release view "$rel" >/dev/null 2>&1; then
    gh release create "$rel" --target main --latest=false --title "Archief ${rel#archief-}" \
      --notes "Archief van de WBGT-voorspelling voor ${rel#archief-}: tijdreeks per uur, daguren tot dag 7, dagmaxima en ensemble (ECMWF), de runs van ALARO (KMI) en een logboek. Uitleg in LEESMIJ.md. Gegevens: ECMWF (CC BY 4.0) via Open-Meteo (CC BY 4.0); ALARO: KMI (CC BY 4.0)."
    echo "release $rel aangemaakt"
  fi
  gh release upload "$rel" "$DIR/$file" --clobber
  echo "bewaard: $rel/$file"
done < "$DIR/upload.tsv"
bash "$(dirname "$0")/archief_jaar.sh" || echo "::warning::jaarbundel niet gemaakt; de volgende run probeert opnieuw"
