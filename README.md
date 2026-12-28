# Annuaires de groupe

Un annuaire privé pour chaque groupe : une classe, une équipe, une association, une famille. Chacun ajoute lui-même
ses numéros et ses e-mails. **En ligne : [duel.enset.work](https://duel.enset.work)**

![Accueil](docs/accueil-pc-clair.webp)

*Les noms et numéros des captures sont fictifs.*

## Ce que fait le site

- **Tout le monde peut créer un groupe** en trois étapes, puis envoyer l'invitation (lien ou WhatsApp).
- **Chacun gère sa fiche** : plusieurs numéros, plusieurs e-mails, un code personnel exigé pour toute modification.
- **Une fiche sert dans plusieurs groupes** : on la reprend avec son code, et une correction peut s'appliquer partout.
- **Plusieurs gestionnaires par groupe** : ils corrigent les fiches, changent le mot de passe et nomment d'autres gestionnaires.
- **Export CSV** pour les membres, page d'administration pour le responsable du site.

![Liste d'un groupe, vue du gestionnaire](docs/gestionnaire-pc-clair.webp)

## Technique

- **Aucune dépendance** : Node.js 24 (`node:http`, `node:sqlite`), une page en HTML, CSS et JavaScript simples.
- **Sécurité** : mots de passe et codes en empreintes scrypt, essais limités, cookies signés `HttpOnly`, CSP stricte sans
  `unsafe-inline`, Trusted Types, réponses identiques qu'un groupe existe ou non, passage forcé en HTTPS, service systemd isolé.
- **Légèreté** : environ 70 Ko au premier chargement. Lighthouse mobile mesuré : 98 à 100 en performance,
  100 en accessibilité et en bonnes pratiques.
- **Accessibilité** : clavier, lecteur d'écran, contrastes, thème clair et sombre, animations réduites respectées.

## Lancer

```sh
ESSAI=1 PORT=8080 node serveur.js          # http://127.0.0.1:8080, données dans ./donnees
echo -n 'mot-de-passe' | node serveur.js admin-site admin    # compte de la page /admin
node --test test/                          # essais automatiques
```

`ESSAI=1` autorise les cookies sans HTTPS : à ne jamais utiliser en ligne. Pour un vrai serveur Debian, voir `installer.sh` et
`annuaire-groupe.service` (le site écoute en local, derrière un tunnel ou un proxy HTTPS qui fournit `X-Forwarded-Proto`).

Projet de Houzefa Savatra, développé avec l'assistance d'une IA.

## Licence

[MIT](LICENSE). Police Google Sans Flex : SIL Open Font License, voir `public/police-LICENCE.txt`.
