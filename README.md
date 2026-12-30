# SpaceBot

Site public de partage (style réseau social) : **tout le monde peut voir, aimer, commenter et partager, sans compte**.
Seul l'**administrateur** publie (texte, photo, vidéo, lien/bouton APK). Les visiteurs ne voient jamais le formulaire de publication.

- **Backend** : Cloudflare Workers (`src/`) + base D1 (SQLite)
- **Stockage photos / vidéos** : bot Telegram (canal privé), le Worker les relit et les diffuse
- **Front** : HTML/CSS/JS pur (`public/`), mode clair calqué sur Instagram (flux, feuille de commentaires, feuille de partage, double-tap pour aimer), icônes SVG, mobile d'abord. L'icône est celle de One Space.
- Pas de dépendance à installer en production (Worker en ES modules)

## Essayer tout de suite (sans compte)

```bash
npm run preview      # http://localhost:8787  (mot de passe admin : demo)
npm test             # 67 vérifications du backend
```

## Mise en ligne (une seule fois)

1. **Telegram** : créer un bot avec @BotFather (récupérer `BOT_TOKEN`). Créer un **canal privé**, y ajouter le bot comme administrateur. Récupérer l'id du canal (forme `-100...`) = `STORAGE_CHAT_ID`.
2. **Ton id Telegram** : envoyer `/start` au bot après l'étape 5 ; il répond avec ton id = `ADMIN_TELEGRAM_ID`.
3. **D1** : `npx wrangler d1 create spacebot-db`, copier le `database_id` dans `wrangler.jsonc`.
4. Remplir dans `wrangler.jsonc` : `STORAGE_CHAT_ID`, `ADMIN_TELEGRAM_ID`, et si voulu `CONTACT_WHATSAPP` (numéro ou lien wa.me) et `CONTACT_TELEGRAM` (pseudo ou lien t.me) : icônes de contact en haut du site.
5. **Secrets** (jamais dans le code) :
   ```bash
   npx wrangler secret put BOT_TOKEN
   npx wrangler secret put ADMIN_PASSWORD      # mot de passe de l'espace admin
   npx wrangler secret put SESSION_SECRET      # longue chaîne aléatoire
   npx wrangler secret put WEBHOOK_SECRET      # longue chaîne aléatoire
   ```
6. `npm run db:init` puis `npm run deploy`.
7. **Webhook Telegram** (pour publier depuis le bot) :
   `BOT_TOKEN=... WEBHOOK_SECRET=... SITE_URL=https://spacebot.TON-COMPTE.workers.dev npm run webhook`

### Depuis Termux / GitHub (sans PC)
Pousser le dossier sur GitHub, ajouter les secrets du dépôt `CLOUDFLARE_API_TOKEN` et `CLOUDFLARE_ACCOUNT_ID` :
`.github/workflows/deploy.yml` applique les migrations D1 et déploie à chaque push sur `main`.
(Les secrets du Worker de l'étape 5 se créent une fois, via le tableau de bord Cloudflare : Workers > spacebot > Settings > Variables and Secrets.)

## Publier (admin)

- **Sur le site** : ouvrir `/#admin` (aucun lien visible pour les visiteurs), mot de passe. La barre de navigation apparaît **uniquement pour l'admin** (Accueil, Photos, Vidéos, APK, Créer, déconnexion). « Créer » ouvre la fenêtre de nouvelle publication : photo/vidéo, légende, bouton lien, APK, épingler. Menu `...` d'une publication : supprimer, épingler. Les commentaires se suppriment un par un.
- **Depuis Telegram** : envoyer au bot une photo/vidéo avec une légende. Dernière ligne `lien: https://... | Texte du bouton` = bouton cliquable. `#apk` dans la légende = catégorie APK, `#tuto` = « Vidéo tuto ». Ligne facultative `app: Nom` (ou `titre: Nom`) = nom de l'application : les publications APK du même nom sont regroupées comme mises à jour. Seul `ADMIN_TELEGRAM_ID` est écouté.

## Règles et limites

- Visiteurs : seulement une barre flottante à deux boutons (**Vidéo tuto** et **Application**), pas de menu d'administration, aucune notification, aucune messagerie. Pour écrire à l'admin : icônes WhatsApp / Telegram (liens externes). Commentaires avec pseudo (liens interdits, 5/min, 60/jour par IP), J'aime (un par appareil), partage (WhatsApp, Telegram, Facebook, copier). Anti-spam : champ piège + limites de débit.
- Liens `https://` dans la description des publications : cliquables (`nofollow`).
- **Telegram limite la relecture des fichiers à 20 Mo** : vidéos jusqu'à 20 Mo, photos jusqu'à 10 Mo. Au-delà : compresser ou publier le lien.
- Le cache des médias (Cache API) ne fonctionne que sur un **domaine personnalisé**, pas sur `workers.dev` ; ça marche quand même, simplement sans cache.
- Pages de partage `/p/ID` : aperçu (Open Graph) correct sur WhatsApp / Facebook. Plan gratuit Cloudflare : fichiers statiques illimités, le Worker ne tourne que pour l'API et les médias.

## Structure

```
src/        Worker (index, auth, telegram, util)
public/     site (index.html, style.css, app.js, icônes, og-default.png)
migrations/ schéma D1
tests/      e2e backend + serveur d'aperçu (preview)
scripts/    set-webhook.mjs
```


## Notifications push (OneSignal, gratuit)

Chaque **nouvelle** publication (site ou bot Telegram) envoie une notification à tous les abonnés. Rien n'est envoyé tant que les deux variables ci-dessous ne sont pas définies.

1. Créer un compte gratuit sur onesignal.com, puis une app **Web** (type *Custom Code*) avec l'adresse du site (`https://spacebot.<compte>.workers.dev`). Dans les réglages avancés du service worker : dossier `push/onesignal/`, fichier `OneSignalSDKWorker.js`, scope `/push/onesignal/` (le fichier est déjà dans `public/push/onesignal/`).
2. Récupérer dans *Settings > Keys & IDs* : l'**App ID** et la **REST API Key**.
3. Dans Cloudflare (Workers > spacebot > Settings > Variables and Secrets) : `ONESIGNAL_APP_ID` (type Texte) et `ONESIGNAL_API_KEY` (type **Secret**). Ne jamais publier cette clé dans le dépôt.
4. Les visiteurs activent les notifications avec la cloche en haut ou l'invitation qui apparaît après quelques secondes. Sur iPhone : installer d'abord l'application sur l'écran d'accueil.
