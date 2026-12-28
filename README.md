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
- **Infos importantes** : publiées par les gestionnaires seulement, avec les portraits de ceux qui les ont vues.
- **Discussion en direct** : « écrit… », vu par qui, réactions dessinées, photos, fichiers et messages vocaux.
  Chacun ne modifie et n'efface que ses propres messages, même un gestionnaire.
- **Onglet Fichiers** : tout ce qui a été partagé, avec filtres et recherche.
- **Photo de profil**, point vert pour les membres en ligne, barre d'onglets sous le pouce sur téléphone.
- **Export CSV** pour les membres, page d'administration pour le responsable du site.

![Sur téléphone](docs/telephone.webp)

![Liste d'un groupe, vue du gestionnaire](docs/gestionnaire-pc-clair.webp)

## Technique

- **Aucune dépendance** : Node.js 24 (`node:http`, `node:sqlite`), une page en HTML, CSS et JavaScript simples.
- **Sécurité** : mots de passe et codes en empreintes scrypt, essais limités, cookies signés `HttpOnly`, CSP stricte sans
  `unsafe-inline`, Trusted Types, réponses identiques qu'un groupe existe ou non, passage forcé en HTTPS, service systemd isolé.
- **Légèreté** : aucune bibliothèque, photos réduites dans le navigateur avant l'envoi (1440 px, puis 420 px pour l'aperçu).
- **Accessibilité** : clavier, lecteur d'écran, contrastes, thème clair et sombre, animations réduites respectées.

## Relais de secours (facultatif)

Un second serveur peut garder le site ouvert si le premier tombe, sans changer d'adresse. Le dossier `relais/` contient un seul
programme, le même des deux côtés :

- **en veille**, le secours n'est qu'un petit processus (environ 13 Mo) qui reçoit chaque changement en moins d'une seconde ;
- **en cas de panne**, il prend la main seulement si le principal se tait *et* si Cloudflare confirme que le site ne répond plus ;
- **au retour**, le principal récupère ce qui a été écrit pendant la panne, fusionne, puis le secours se rendort ;
- un seul serveur à la fois est relié à l'adresse publique, et une copie de la base est gardée avant chaque fusion.

`node --no-warnings relais/essai-relais.js` simule tout cela sur une seule machine : panne, retour, gel, lien coupé, redémarrages.
Exemple de réglages : `relais/config.exemple.json`.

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
