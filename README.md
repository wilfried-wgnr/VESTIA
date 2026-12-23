# 🏃 VESTIA — Réseau professionnel du sport

Plateforme de mise en relation entre athlètes, coachs, recruteurs, clubs et marques/sponsors.

> Projet en cours de développement : à ne pas mettre en ligne en l'état (voir [Avant une mise en ligne](#avant-une-mise-en-ligne)).

## Fonctionnalités

- Fil d'actualité trié par sport, proximité et performance
- Import d'activités GPX et Strava, avec carte et statistiques
- Départ et arrivée des parcours masqués aux autres membres
- Messagerie privée, clubs et recherche de bénévoles
- Connexion par email, Google ou Apple
- Export des données et suppression complète du compte
- Espace d'administration

## Installation

Il faut [Node.js](https://nodejs.org) 20 ou plus récent. Le projet n'a aucune dépendance : pas besoin de `npm install`.

```bash
git clone https://github.com/wilfried-wgnr/VESTIA.git
cd VESTIA
cp .env.example .env
node server.mjs
```

Ouvre ensuite <http://localhost:3000>.

**Sans ordinateur :** sur GitHub, clique sur **Code**, **Codespaces**, puis **Create codespace on main**. Lance `node server.mjs` et ouvre le port 3000 depuis l'onglet **Ports**.

### Compte administrateur

L'identifiant est `admin@vestia.local`. Le mot de passe est celui de `ADMIN_PASSWORD`. Si cette variable est vide, il est généré et affiché **une seule fois** dans le terminal, au premier lancement.

## Variables `.env`

Toutes sont facultatives pour un essai local. Écris les valeurs sans guillemets, et ne publie jamais ce fichier.

| Variable | Rôle |
|---|---|
| `PORT` | Port du serveur (`3000` par défaut) |
| `SESSION_SECRET` | Signe les sessions, 32 caractères minimum. Sans elle, tout le monde est déconnecté à chaque redémarrage |
| `ADMIN_PASSWORD` | Mot de passe admin initial, 8 caractères minimum |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Connexion Google |
| `GOOGLE_REDIRECT_URI` | Adresse de retour déclarée chez Google |
| `APPLE_CLIENT_ID` | Connexion Apple |
| `APPLE_REDIRECT_URI` | Adresse de retour déclarée chez Apple, en HTTPS (`localhost` refusé) |
| `STRAVA_CLIENT_ID`, `STRAVA_CLIENT_SECRET` | Import Strava |
| `STRAVA_REDIRECT_URI` | Adresse de retour Strava |

Pour générer `SESSION_SECRET` :

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

<!--
## Captures d'écran

Ajouter les images dans docs/captures/, puis retirer les deux lignes de commentaire autour de cette section.

| Fil d'actualité | Profil | Messagerie |
|---|---|---|
| ![Fil d'actualité](docs/captures/fil.png) | ![Profil](docs/captures/profil.png) | ![Messagerie](docs/captures/messages.png) |
-->

## Organisation du code

```text
server.mjs            Démarrage du serveur
src/
  config.mjs          Variables .env et constantes
  db.mjs              Lecture, sauvegarde et mise à niveau de la base
  seed.mjs            Données de démonstration
  models.mjs          Valeurs par défaut des comptes et publications
  crypto.mjs          Mots de passe, chiffrement, jetons
  http.mjs            Cookies, sessions, lecture des requêtes, réponses
  privacy.mjs         Masquage du départ et de l'arrivée
  views.mjs           Données envoyées au navigateur
  router.mjs          Association des adresses aux fonctions
  static.mjs          Fichiers du dossier public
  routes/
    auth.mjs          Inscription et connexion
    account.mjs       Mon compte, export, suppression
    posts.mjs         Fil, publications, réactions, import GPX
    messages.mjs      Messagerie
    clubs.mjs         Clubs et besoins
    strava.mjs        Connexion et import Strava
    users.mjs         Profils et administration
public/               Interface et pages légales
test/                 Tests automatiques
```

Les données sont stockées dans `vestia-db.json` et la clé de chiffrement dans `vestia-secret.key`. Ces deux fichiers sont créés au premier lancement et ignorés par Git : sauvegarde-les ensemble.

## Tests

```bash
npm test
```

Les tests utilisent une copie temporaire du projet et ne touchent pas à ta base.

## Avant une mise en ligne

- [ ] Supprimer les comptes de démonstration, dont les mots de passe sont publics
- [ ] Limiter les tentatives de connexion
- [ ] Passer en HTTPS et ajouter l'attribut `Secure` aux cookies
- [ ] Compléter les champs « À COMPLÉTER » des pages légales et les faire relire
- [ ] Remplacer le fichier JSON par une vraie base de données
