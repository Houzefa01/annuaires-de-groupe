# Test d'intrusion de l'annuaire, sur une copie LOCALE jetable (jamais le vrai site) : python3 test/attaque.py
# Un « attaquant » essaie ce qu'on tente sur un vrai site : lire un autre groupe, deviner un fichier, forger un cookie,
# envoyer depuis un autre site, injecter du SQL ou du HTML, remonter les dossiers, forcer un mot de passe, envoyer trop gros.
# Chaque attaque doit être refusée. Sortie : une ligne par attaque, puis BILAN.
import http.client, json, os, pathlib, secrets, shutil, subprocess, sys, tempfile, time, urllib.parse

ICI = pathlib.Path(__file__).resolve().parents[1]; PORT = '9931'; HOTE = f'127.0.0.1:{PORT}'
d = tempfile.mkdtemp(); srv = subprocess.Popen(['node', '--no-warnings', str(ICI / 'serveur.js')], env={**os.environ, 'STATE_DIRECTORY': d, 'ESSAI': '1', 'PORT': PORT}, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
notes = []
def note(nom, ok, detail=''): notes.append(bool(ok)); print('OK ' if ok else '!! ', nom, detail, flush=True)

class Qui:
    """Un appareil : ses cookies, son adresse internet (cf-connecting-ip sépare les limites par personne)."""
    def __init__(s, ip): s.ip, s.c = ip, {}
    def req(s, m, chemin, corps=None, origine=True, entetes=None, brut=None, cookie=None):
        h = {'cf-connecting-ip': s.ip, 'x-forwarded-proto': 'https'}
        if origine is True: h['Origin'] = f'http://{HOTE}'
        elif origine: h['Origin'] = origine
        if cookie is not None: h['Cookie'] = cookie
        elif s.c: h['Cookie'] = '; '.join(f'{k}={v}' for k, v in s.c.items())
        b = brut
        if corps is not None: b = json.dumps(corps).encode(); h['Content-Type'] = 'application/json'
        h.update(entetes or {})
        x = http.client.HTTPConnection('127.0.0.1', int(PORT), timeout=20); x.request(m, chemin, body=b, headers=h); r = x.getresponse(); t = r.read()
        for v in r.headers.get_all('Set-Cookie') or []:
            k, _, reste = v.partition('='); s.c[k.strip()] = reste.split(';')[0]
        try: j = json.loads(t)
        except Exception: j = None
        return r.status, j, t, r.headers

try:
    for _ in range(60):
        try: http.client.HTTPConnection('127.0.0.1', int(PORT), timeout=2).request('GET', '/'); break
        except Exception: time.sleep(0.2)
    MDP_B, GEST = 'Tortue-Orange-58', 'Jacaranda-2026'
    # ---- la victime : un groupe B avec une fiche, un message et un fichier
    v = Qui('10.1.0.1'); s, j, _, _ = v.req('POST', '/api/groupes', {'nom': 'Victime', 'detail': 'groupe visé', 'motdepasse': MDP_B, 'gestion': GEST}); assert s < 300, (s, j)
    B = (j or {}).get('groupe', {}).get('slug') or 'victime'; U = f'/api/g/{B}'
    s, j, _, _ = v.req('POST', U + '/fiche', {'nom': 'RABE', 'prenom': 'Soa', 'telephones': ['034 00 000 01'], 'emails': ['soa@exemple.mg'], 'nouveauCode': 'baobab-77'}); assert s < 300, (s, j)
    v.req('POST', U + '/messages', {'texte': 'Message privé du groupe Victime'})
    s, j, _, _ = v.req('POST', U + '/pieces?' + urllib.parse.urlencode({'genre': 'fichier', 'nom': 'secret.pdf'}), brut=b'%PDF-1.4 contenu prive', entetes={'Content-Type': 'application/octet-stream'})
    pid = ((j or {}).get('piece') or {}).get('id'); s2, j2, _, _ = v.req('GET', U + '/messages'); assert pid and s2 == 200, (s, j, s2)
    note('préparation : groupe, fiche, message et fichier de la victime', True, f'fichier {pid[:6]}…')

    # ---- 1. sans connexion
    inconnu = Qui('10.2.0.1')
    s, j, _, _ = inconnu.req('GET', U + '/etat'); note('sans connexion : l’état dit seulement « pas d’accès »', s == 200 and j == {'acces': False}, str(j))
    for a in ('/messages', '/pieces', '/export.csv', f'/pieces/{pid}', '/gens', '/infos', '/evenements', '/lives'):
        s, _, t, _ = inconnu.req('GET', U + a); note(f'sans connexion : {a} refusé', s in (401, 403) and b'prive' not in t and b'RABE' not in t, str(s))

    # ---- 2. un membre d'un AUTRE groupe
    att = Qui('10.3.0.1'); s, j, _, _ = att.req('POST', '/api/groupes', {'nom': 'Attaquant', 'detail': 'x', 'motdepasse': 'Riviere-Verte-8', 'gestion': 'Kintana-2026'})
    A = (j or {}).get('groupe', {}).get('slug') or 'attaquant'
    for a in ('/messages', '/pieces', '/export.csv', f'/pieces/{pid}'):
        s, _, t, _ = att.req('GET', U + a); note(f'membre d’un autre groupe : {a} de la victime refusé', s in (401, 403) and b'prive' not in t, str(s))
    s, _, t, _ = att.req('GET', f'/api/g/{A}/pieces/{pid}'); note('fichier de la victime demandé par son numéro dans son propre groupe : introuvable', s == 404 and b'prive' not in t, str(s))
    s, _, t, _ = att.req('POST', U + '/messages', {'texte': 'intrusion'}); note('écrire dans le groupe d’un autre : refusé', s in (401, 403), str(s))
    _, j, _, _ = v.req('GET', U + '/messages'); note('rien n’a été ajouté chez la victime', not any('intrusion' in json.dumps(m) for m in (j or {}).get('messages', [])))

    # ---- 3. cookie forgé, cookie d'un groupe sur l'autre
    for nom, c in (('cookie inventé', f'carnet={secrets.token_hex(24)}'), ('cookie vide', 'carnet='), ('cookie de l’attaquant', '; '.join(f'{k}={x}' for k, x in att.c.items()))):
        s, _, t, _ = Qui('10.4.0.1').req('GET', U + '/messages', cookie=c); note(f'{nom} : aucun accès au groupe de la victime', s in (401, 403) and b'prive' not in t, str(s))
    vrai = v.c.get('carnet', ''); casse = (vrai[:-2] + ('AA' if not vrai.endswith('AA') else 'BB')) if vrai else 'x'
    s, _, _, _ = Qui('10.4.0.2').req('GET', U + '/messages', cookie=f'carnet={casse}'); note('cookie de la victime modifié de deux signes : refusé', s in (401, 403), str(s))

    # ---- 4. envoi depuis un autre site (CSRF), avec le vrai cookie de la victime
    for nom, o in (('Origin d’un autre site', 'https://pirate.exemple'), ('sans Origin', None), ('Origin « null »', 'null')):
        s, _, _, _ = v.req('POST', U + '/messages', {'texte': 'envoyé par un autre site'}, origine=o if o else False); note(f'CSRF, {nom} : refusé', s == 403, str(s))
    _, j, _, _ = v.req('GET', U + '/messages'); note('aucun message envoyé par un autre site', not any('autre site' in json.dumps(m) for m in (j or {}).get('messages', [])))

    # ---- 5. injection SQL
    sql = ["' OR '1'='1", "Victime' --", "x'; DROP TABLE fiches; --", '" OR 1=1 --']
    for i, x in enumerate(sql):
        s, j, _, _ = Qui(f'10.5.0.{i + 1}').req('POST', '/api/entrer', {'groupe': x, 'motdepasse': x}); note(f'injection SQL à la connexion ({x[:16]}) : refusée, sans erreur serveur', s in (401, 403, 404, 422, 429) and s < 500, str(s))
    s, j, _, _ = v.req('GET', U + '/messages'); note('la base est intacte après les injections', s == 200 and any('privé' in json.dumps(m, ensure_ascii=False) for m in (j or {}).get('messages', [])))

    # ---- 6. HTML et script dans un message : rangé comme du texte, page protégée par la CSP
    v.req('POST', U + '/messages', {'texte': '<img src=x onerror=alert(1)><script>alert(2)</script>'})
    _, j, _, h = v.req('GET', U + '/messages'); txt = json.dumps(j, ensure_ascii=False)
    note('le script est gardé comme du texte, jamais transformé en balise exécutée', '<script>' in txt or '&lt;script' in txt or 'onerror' in txt)
    _, _, _, h = v.req('GET', '/'); csp = h.get('Content-Security-Policy', '')
    note('CSP : aucun script en ligne ni venu d’ailleurs', "script-src 'self'" in csp and "'unsafe-inline'" not in csp.split('script-src')[1].split(';')[0] and 'unsafe-eval' not in csp, csp[:70])

    # ---- 7. remonter les dossiers
    for c in ('/../annuaire.db', '/..%2fannuaire.db', '/%2e%2e/%2e%2e/etc/passwd', '/serveur.js', '/.env', '/annuaire.db', '/public/../serveur.js', f'{U}/pieces/..%2f..%2fannuaire.db', f'{U}/pieces/../../annuaire.db'):
        s, _, t, _ = v.req('GET', c); note(f'chemin {c[:34]} : rien du disque', s in (301, 302, 400, 401, 403, 404) and b'SQLite' not in t and b'require(' not in t and b'root:' not in t, str(s))

    # ---- 8. fichiers piégés
    s, _, _, _ = v.req('POST', U + '/pieces?' + urllib.parse.urlencode({'genre': 'fichier', 'nom': 'cours.pdf'}), brut=b'%PDF', entetes={'Content-Type': 'text/html'}); note('envoi avec un mauvais type : refusé', s == 415, str(s))
    for n in ('virus.exe', 'script.bat', 'piege.scr', 'macro.ps1'):
        s, j, _, _ = v.req('POST', U + '/pieces?' + urllib.parse.urlencode({'genre': 'fichier', 'nom': n}), brut=b'MZ\x90\x00 programme', entetes={'Content-Type': 'application/octet-stream'}); note(f'programme {n} : refusé', s in (400, 415, 422), str(s))
    s, _, _, _ = v.req('POST', U + '/messages', brut=b'{"texte":"' + b'a' * 3_000_000 + b'"}', entetes={'Content-Type': 'application/json'}); note('corps de 3 Mo : refusé (413), le site continue', s == 413 and v.req('GET', '/')[0] == 200, str(s))

    # ---- 9. forcer le mot de passe d'un groupe
    brute = Qui('10.9.0.1'); vus = []
    for k in range(40):
        s, _, _, _ = brute.req('POST', '/api/entrer', {'groupe': 'Victime', 'motdepasse': f'essai-{k}'}); vus.append(s)
        if s == 429: break
    note('forçage du mot de passe : bloqué après quelques essais', 429 in vus, f'bloqué au {vus.index(429) + 1 if 429 in vus else "—"}e essai')
    s, _, _, _ = brute.req('POST', '/api/entrer', {'groupe': 'Victime', 'motdepasse': MDP_B}); note('même le bon mot de passe est bloqué pendant la pause', s == 429, str(s))
    s, _, _, _ = Qui('10.9.0.2').req('POST', '/api/entrer', {'groupe': 'Victime', 'motdepasse': MDP_B}); note('la vraie personne, ailleurs, entre toujours', s < 300, str(s))

    # ---- 10. droits dans le groupe : un simple membre
    m = Qui('10.10.0.1'); m.req('POST', '/api/entrer', {'groupe': 'Victime', 'motdepasse': MDP_B})
    s, _, _, _ = m.req('GET', U + '/export.csv'); note('simple membre : export des contacts refusé', s == 403, str(s))
    s, j, _, _ = m.req('PUT', U + '/reglages', {'nom': 'Victime', 'detail': 'pris', 'motdepasse': 'Nouveau-Mot-99'}); note('simple membre : changer le mot de passe du groupe refusé', s in (401, 403), str(s))
    s, j, _, _ = m.req('GET', U + '/etat'); fid = next((f.get('id') for f in (j or {}).get('contacts', []) if f.get('nom') == 'RABE'), None)
    note('le simple membre voit bien la fiche (le test vise la bonne)', fid is not None, f'fiche {fid}')
    s, _, _, _ = m.req('PUT', f'{U}/fiche/{fid}', {'nom': 'PIRATE', 'prenom': 'x', 'telephones': ['034 00 000 09'], 'emails': ['p@exemple.mg'], 'codeActuel': 'mauvais-code'}); note('modifier la fiche d’un autre avec un faux code : refusé', s in (401, 403, 422), str(s))
    s, _, _, _ = m.req('PUT', f'{U}/fiche/{fid}', {'nom': 'PIRATE', 'prenom': 'x', 'telephones': ['034 00 000 09'], 'emails': ['p@exemple.mg']}); note('modifier la fiche d’un autre sans code : refusé', s in (401, 403, 422), str(s))
    s, _, _, _ = m.req('DELETE', f'{U}/fiche/{fid}', {'codeActuel': 'mauvais-code'}); note('effacer la fiche d’un autre avec un faux code : refusé', s in (401, 403, 422), str(s))
    _, j, _, _ = v.req('GET', U + '/etat'); note('la fiche de la victime est intacte, nom compris', any(f.get('nom') == 'RABE' for f in (j or {}).get('contacts', [])) and not any(f.get('nom') == 'PIRATE' for f in (j or {}).get('contacts', [])))

    # ---- 11. administration du site
    s, _, _, _ = Qui('10.11.0.1').req('GET', '/api/admin'); note('page d’administration sans compte : refusée', s in (401, 403), str(s))
    s, _, _, _ = v.req('GET', '/api/admin/export.csv'); note('export de tous les groupes par un gestionnaire ordinaire : refusé', s in (401, 403), str(s))

    # ---- 12. en-têtes sur plusieurs réponses
    for c in ('/', U + '/etat', '/api/accueil', '/style.css'):
        _, _, _, h = v.req('GET', c); manque = [k for k in ('Strict-Transport-Security', 'X-Content-Type-Options', 'X-Frame-Options', 'Referrer-Policy', 'Content-Security-Policy') if not h.get(k)]
        note(f'en-têtes de protection sur {c}', not manque, ('manque ' + ', '.join(manque)) if manque else '')
    _, _, _, h = v.req('GET', '/'); note('aucune version de logiciel affichée', not h.get('X-Powered-By') and 'node' not in (h.get('Server') or '').lower(), h.get('Server') or '')
finally:
    srv.terminate(); srv.wait(); shutil.rmtree(d, ignore_errors=True)
print('BILAN attaque', 'tout bon' if notes and all(notes) else f'{notes.count(False)} à revoir', len(notes), 'attaques')
