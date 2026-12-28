# Sur le serveur de secours, en root, depuis le dossier copié. Ne touche ni à nginx, ni à PHP, ni aux sites, ni au pare-feu ; n'ouvre aucun port.
set -e; ici=$(cd "$(dirname "$0")/.." && pwd); O=/opt/annuaire-relais
getent passwd annuaire-relais >/dev/null || useradd --system --no-create-home --home-dir /nonexistent --shell /usr/sbin/nologin annuaire-relais
getent passwd annuaire-lien >/dev/null || useradd --system --no-create-home --home-dir /var/lib/annuaire-lien --shell /usr/sbin/nologin annuaire-lien
install -d -m 755 $O $O/public $O/relais $O/tutoriels; install -d -m 750 -g annuaire-relais /etc/annuaire-relais
prendre() { [ -f "$2" ] && echo "$3  $2" | sha256sum -c --quiet 2>/dev/null && return; t=$(mktemp -d); curl -fsSL -m 300 -o $t/f "$1"; case "$1" in *.tar.xz) tar xJf $t/f -C $t --strip-components=2 --wildcards '*/bin/node'; mv $t/node $t/f;; esac; echo "$3  $t/f" | sha256sum -c --quiet; install -m 755 $t/f "$2"; rm -rf $t; echo "installé : $2"; }
prendre https://nodejs.org/dist/v24.24.0/node-v24.24.0-linux-x64.tar.xz $O/node "$NODE_SHA"
prendre https://github.com/cloudflare/cloudflared/releases/download/2026.12.2/cloudflared-linux-amd64 $O/cloudflared "$CF_SHA"
install -m 644 "$ici/serveur.js" "$ici/live.js" "$ici/documents.js" "$ici/sondages.js" "$ici/rapport.js" $O/; install -m 644 "$ici"/public/* $O/public/; install -m 644 "$ici/relais/relais.js" "$ici/relais/replique.js" $O/relais/; [ -d "$ici/tutoriels" ] && install -m 644 "$ici"/tutoriels/* $O/tutoriels/ || true
install -m 644 "$ici/relais/annuaire-relais-secours.service" /etc/systemd/system/annuaire-relais.service
systemctl daemon-reload; [ -f /etc/annuaire-relais/config.json ] || { echo 'reste à poser la configuration'; exit 0; }
systemctl enable --quiet annuaire-relais; systemctl restart annuaire-relais; sleep 2; systemctl is-active annuaire-relais
