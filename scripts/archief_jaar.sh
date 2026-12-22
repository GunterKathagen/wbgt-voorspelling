#!/usr/bin/env bash
# Eenmaal per jaar: alle maandreleases van het vorige jaar samen in één zip (release archief-JJJJ),
# om in één keer te downloaden en bv. in Drive te bewaren. De maandreleases blijven staan.
set -euo pipefail
# releases volgen de UTC-datum van de run; pas vanaf 2 januari (UTC), zodat de laatste run van december zeker mee is
JAAR=$(date -u +%Y); VORIG=$((JAAR - 1))
[ "$((10#$(date -u +%j)))" -ge 2 ] || exit 0
if gh release view "archief-$VORIG" >/dev/null 2>&1; then exit 0; fi
maanden=$(gh release list --limit 300 --json tagName -q '.[].tagName' | grep -E "^archief-$VORIG-[0-9]{2}$" | sort || true)
[ -n "$maanden" ] || exit 0
W=$(mktemp -d); Z="$W/archief-$VORIG.zip"
for m in $maanden; do gh release download "$m" -D "$W/data/${m#archief-}"; done
(cd "$W/data" && zip -q -r -0 "$Z" .)
gh release create "archief-$VORIG" "$Z" --target main --latest=false --title "Archief $VORIG (volledig jaar)" \
  --notes "Alle archiefbestanden van $VORIG in één zip, per maand in een eigen map. Uitleg in LEESMIJ.md. Gegevens: ECMWF (CC BY 4.0) via Open-Meteo (CC BY 4.0); ALARO: KMI (CC BY 4.0)."
want=$(stat -c %s "$Z")
got=$(gh release view "archief-$VORIG" --json assets -q '.assets[] | select(.name=="archief-'"$VORIG"'.zip") | .size')
if [ "$got" != "$want" ]; then
  echo "::warning::jaarbundel archief-$VORIG onvolledig ($got van $want bytes); wordt bij de volgende run opnieuw gemaakt"
  gh release delete "archief-$VORIG" -y --cleanup-tag
  exit 1
fi
echo "jaarbundel archief-$VORIG klaar: $want bytes uit $(echo $maanden | wc -w) maanden"
