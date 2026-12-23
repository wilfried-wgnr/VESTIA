# 🏃 VESTIA — Réseau professionnel du sport

Plateforme de mise en relation entre athlètes, coachs, recruteurs, clubs et marques/sponsors.

- Fil d'actualité trié selon le sport, la proximité et la performance
- Import d'activités GPX et Strava, avec statistiques et carte OpenStreetMap
- Départ et arrivée masqués pour les autres utilisateurs
- Messagerie privée, clubs et recherche de bénévoles
- Signalement et suppression des publications
- Export des données et suppression du compte

> Projet en développement, pas encore prêt pour une mise en ligne publique.

## Installation

Il faut [Node.js](https://nodejs.org) 18 ou plus récent. Aucune dépendance à installer.

```bash
git clone https://github.com/wilfried-wgnr/VESTIA.git
cd VESTIA
cp .env.example .env
node server.mjs
```

Le site est disponible sur http://localhost:3000.

**Sans ordinateur :** sur GitHub, clique sur **Code**, **Codespaces**, puis **Create codespace on main**. Lance `node server.mjs` et ouvre le port 3000 depuis l'onglet **Ports**. Garde ce port en **Private**.

### Compte admin

L'identifiant est `admin@vestia.local`. Le mot de passe est celui de `ADMIN_PASSWORD` ou, à défaut, un mot de passe affiché une seule fois au premier lancement.

Des comptes de démonstration sont aussi créés. Leurs mots de passe sont publics (voir `src/seed.mjs`) : supprime ces comptes avant toute mise en ligne.

## Variables `.env`

Toutes sont facultatives pour un essai local.

| Variable | Rôle | Valeur par défaut |
|---|---|---|
| `PORT` | Port du serveur | `3000` |
| `SESSION_SECRET` | Signe les sessions, 32 caractères minimum | Secret temporaire : tout le monde est déconnecté au redémarrage |
| `ADMIN_PASSWORD` | Mot de passe admin, 8 caractères minimum | Généré au premier lancement |
| `LEGAL_NAME`, `LEGAL_ADDRESS`, `LEGAL_EMAIL`, `LEGAL_PHONE` | Éditeur affiché dans les pages légales, à remplir avant la mise en ligne | « non renseigné » |
| `LEGAL_HOST` | Nom, adresse et téléphone de l'hébergeur | « non renseigné » |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Connexion Google | Désactivée |
| `GOOGLE_REDIRECT_URI` | Adresse de retour Google | `http://localhost:3000/api/auth/google/callback` |
| `APPLE_CLIENT_ID` | Connexion Apple | Désactivée |
| `APPLE_REDIRECT_URI` | Adresse de retour Apple, en HTTPS et hors `localhost` | `http://localhost:3000/api/auth/apple/callback` |
| `STRAVA_CLIENT_ID`, `STRAVA_CLIENT_SECRET` | Import Strava | Désactivé |
| `STRAVA_REDIRECT_URI` | Adresse de retour Strava | `http://localhost:3000/api/strava/oauth/callback` |

`ADMIN_PASSWORD` ne sert qu'à définir le premier mot de passe : le modifier ensuite ne change pas celui du compte.

Pour générer un `SESSION_SECRET` :

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

## Captures d'écran

À venir : fil d'actualité, profil, carte d'une activité.

## Organisation du code

```text
server.mjs            Démarrage, fichiers statiques, aiguillage des requêtes
src/
  config.mjs          Variables .env et constantes
  db.mjs              Chargement et sauvegarde des données
  seed.mjs            Données de démonstration
  models.mjs          Forme des objets enregistrés
  security.mjs        Mots de passe, chiffrement, sessions
  privacy.mjs         Masquage du départ et de l'arrivée
  geo.mjs             Position des villes (geo.api.gouv.fr, communes françaises)
  legal.mjs           Informations des pages légales
  strava.mjs          Échanges avec Strava
  shape.mjs           Données envoyées au navigateur
  http.mjs            Requêtes, réponses, cookies
  utils.mjs           Fonctions communes
  routes/             Une page d'API par thème : auth, account, posts,
                      messages, users, clubs, strava, admin
public/
  app.js              Interface principale
  privacy.js          Zone de confidentialité et suppression du compte
  map.js, map.css     Import GPX et cartes
  community.js        Publications, clubs, signalements, Strava
  *.html              Page d'accueil et pages légales
```

## Données

Tout est enregistré dans `vestia-db.json`. Les jetons Strava sont chiffrés avec `vestia-secret.key`. Ces deux fichiers et `.env` sont ignorés par Git : ne les publie pas, et sauvegarde les deux premiers ensemble.
