#!/bin/bash
# Change en images de pages les documents déposés dans DOSSIER/attente, un par un, puis s'arrête.   convertir.sh DOSSIER
# Lancé par annuaire-conversion.service : utilisateur à part, sans réseau, sans accès à l'annuaire. Un document qui échoue est signalé, jamais repris en boucle.
set -u; D=${1:?dossier}; umask 007; export HOME=/tmp LC_ALL=C.UTF-8
for f in "$D"/attente/*; do
  [ -f "$f" ] || continue; n=${f##*/}; id=${n%%.*}; ext=${n#*.}; t=$(mktemp -d) || exit 1; mv -- "$f" "$t/entree.$ext" || { rm -rf -- "$t"; continue; }
  if [[ $id =~ ^[0-9a-f]{32}$ && $ext =~ ^(pdf|docx?|odt|rtf|pptx?|odp|xlsx?|ods|html)$ ]]; then
    [ "$ext" = pdf ] || timeout -k 5 100 soffice --headless --norestore --nolockcheck "-env:UserInstallation=file://$t/profil" --convert-to pdf --outdir "$t" "$t/entree.$ext" > /dev/null 2>&1
    mkdir "$t/p" "$t/s"; [ -f "$t/entree.pdf" ] && timeout -k 5 120 pdftoppm -l 80 -scale-to 1600 -jpeg -jpegopt quality=74,optimize=y "$t/entree.pdf" "$t/p/p" > /dev/null 2>&1
    k=0; for p in "$t"/p/*.jpg; do [ -f "$p" ] || continue; k=$((k+1)); mv -- "$p" "$t/s/$k.jpg"; done; echo "$k" > "$t/s/fini"
    r="$D/fait/.$id"; rm -rf -- "${r:?}"; mkdir "$r" && cp -- "$t"/s/* "$r/" && chmod 2770 "$r" && chmod 660 "$r"/* && mv -- "$r" "$D/fait/$id"
  fi
  rm -rf -- "${t:?}"
done
