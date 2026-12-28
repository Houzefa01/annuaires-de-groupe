# À lancer en root sur le serveur, depuis le dossier du projet copié. Ne touche jamais aux fiches (/var/lib/annuaire-groupe).
set -e
ici=$(cd "$(dirname "$0")" && pwd)
id annuaire-groupe >/dev/null 2>&1 || useradd --system --no-create-home --shell /usr/sbin/nologin annuaire-groupe
# conversion des documents de live : un compte à part, qui ne voit ni l'annuaire ni le réseau. « bash installer.sh conversion » n'installe que cela, sans aucune coupure.
if [ -d "$ici/conversion" ]; then
  id annuaire-conv >/dev/null 2>&1 || useradd --system --no-create-home --home-dir /nonexistent --shell /usr/sbin/nologin annuaire-conv
  install -d -m 755 /opt/annuaire-groupe/conversion; install -m 755 "$ici/conversion/convertir.sh" /opt/annuaire-groupe/conversion/
  install -d -m 755 /var/lib/annuaire-conversion; for d in depot attente fait; do install -d -o annuaire-groupe -g annuaire-conv -m 2770 /var/lib/annuaire-conversion/$d; done
  install -m 644 "$ici"/conversion/annuaire-conversion.{path,service} /etc/systemd/system/; systemctl daemon-reload; systemctl enable --quiet --now annuaire-conversion.path
fi
[ "$1" = conversion ] && { systemctl is-active annuaire-conversion.path; exit; }
[ -d /opt/annuaire-groupe ] && { rm -rf /opt/annuaire-groupe.avant; cp -a /opt/annuaire-groupe /opt/annuaire-groupe.avant; }
install -d -m 755 /opt/annuaire-groupe /opt/annuaire-groupe/public
install -m 644 "$ici/serveur.js" "$ici/live.js" "$ici/documents.js" "$ici/sondages.js" "$ici/rapport.js" /opt/annuaire-groupe/
install -m 644 "$ici"/public/* /opt/annuaire-groupe/public/
install -m 644 "$ici/annuaire-groupe.service" /etc/systemd/system/
change=; if [ -d "$ici/relais" ]; then install -d -m 755 /opt/annuaire-groupe/relais; for f in relais.js replique.js; do cmp -s "$ici/relais/$f" /opt/annuaire-groupe/relais/$f || change=oui; done; install -m 644 "$ici"/relais/relais.js "$ici"/relais/replique.js /opt/annuaire-groupe/relais/; install -m 644 "$ici/relais/annuaire-relais-principal.service" /etc/systemd/system/annuaire-relais.service; install -m 644 "$ici/relais/annuaire-connecteur-seul.service" /etc/systemd/system/; fi
systemctl daemon-reload; systemctl enable --quiet annuaire-groupe; systemctl restart annuaire-groupe
# le relais repart avec son nouveau code sans passer la main au secours (3 s, il ne prend le relais qu’après 10 s de silence)
[ -n "$change" ] && systemctl is-active --quiet annuaire-relais && systemctl kill -s SIGKILL annuaire-relais
for i in $(seq 15); do sleep 1; curl -s -m 3 http://localhost:80/sante | grep -q ok && { echo "en service après $i s"; exit 0; }; done
echo ECHEC; journalctl -u annuaire-groupe -n 20 --no-pager; exit 1
