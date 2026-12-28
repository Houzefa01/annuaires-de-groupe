# À lancer en root sur le serveur, depuis le dossier du projet copié. Ne touche jamais aux fiches (/var/lib/annuaire-groupe).
set -e
ici=$(cd "$(dirname "$0")" && pwd)
id annuaire-groupe >/dev/null 2>&1 || useradd --system --no-create-home --shell /usr/sbin/nologin annuaire-groupe
[ -d /opt/annuaire-groupe ] && { rm -rf /opt/annuaire-groupe.avant; cp -a /opt/annuaire-groupe /opt/annuaire-groupe.avant; }
install -d -m 755 /opt/annuaire-groupe /opt/annuaire-groupe/public
install -m 644 "$ici/serveur.js" /opt/annuaire-groupe/
install -m 644 "$ici"/public/* /opt/annuaire-groupe/public/
install -m 644 "$ici/annuaire-groupe.service" /etc/systemd/system/
systemctl daemon-reload; systemctl enable --quiet annuaire-groupe; systemctl restart annuaire-groupe
for i in $(seq 15); do sleep 1; curl -s -m 3 http://localhost:80/sante | grep -q ok && { echo "en service après $i s"; exit 0; }; done
echo ECHEC; journalctl -u annuaire-groupe -n 20 --no-pager; exit 1
