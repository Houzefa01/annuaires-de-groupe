# Sur le serveur, en root : installe les vidéos de /tutoriels. Le site relit films.json tout seul (20 s au plus), sans redémarrer.
set -e; ici=$(cd "$(dirname "$0")" && pwd); install -d -m 755 /opt/annuaire-groupe/tutoriels
for f in "$ici"/tutoriels/*.mp4 "$ici"/tutoriels/*.webp; do install -m 644 "$f" "/opt/annuaire-groupe/tutoriels/.$(basename "$f")"; mv "/opt/annuaire-groupe/tutoriels/.$(basename "$f")" "/opt/annuaire-groupe/tutoriels/$(basename "$f")"; done
install -m 644 "$ici/tutoriels/films.json" /opt/annuaire-groupe/tutoriels/.f; mv /opt/annuaire-groupe/tutoriels/.f /opt/annuaire-groupe/tutoriels/films.json; ls -la /opt/annuaire-groupe/tutoriels | tail -n +4
