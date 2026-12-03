# weQuiz — Description de l'application web

> Nom technique du dépôt : `we-quiz` (dossiers/paquets `fastquizz-*` conservés pour compatibilité Render).

## 1. Présentation

**weQuiz** est une plateforme de quiz interactifs en temps réel, jouable sur le web (et installable en PWA).
Un **hôte** crée ou choisit un quiz, lance une partie, et les **joueurs** rejoignent via un **code salon**
(ou un lien) puis répondent aux questions depuis leur téléphone/navigateur. Les scores se calculent à la
vitesse de réponse et un **podium** s'affiche à la fin.

Deux modes de jeu :

- **Classique** : points par bonne réponse (plus c'est rapide, plus ça rapporte), podium à la fin du quiz.
- **Survie** (T-027) : chaque joueur commence avec un nombre de vies choisi par l'hôte (1–10, défaut 3).
  Une mauvaise réponse ou un temps écoulé coûte une vie. Les éliminations se jouent en fin de manche.
  ≤ 3 survivants → podium direct ; sinon la partie continue. Dernier survivant = victoire.

## 2. Périmètre fonctionnel

### Côté hôte (authentifié)
- Tableau de bord (`/admin`) : liste des quiz, création, édition, suppression, partage public.
- Éditeur de quiz (`/admin/quiz-builder`) : questions, options, image, temps limite, multiplicateur de points.
- Import Excel (`/admin/import`) : génération de quiz depuis un fichier `.xlsx`.
- **Modal de lancement** : choix du mode (Classique / Survie) et, en survie, du **nombre de vies**.
- Lobby (`/admin/lobby`) : code salon, lien de rejoindre, compte à rebours de 59 s, démarrage manuel.
- Écran live (`/admin/live`) : question en cours, réponses, classement, vies par joueur (survie),
  panneau « Fin de manche », podium.

### Côté joueur (sans compte)
- Rejoindre (`/player/join`) : saisie du code salon (une case par caractère).
- Écran de jeu (`/player/game`) : question, réponses, minuteur, feedback, score, série, vies (survie),
  bannière de manche, podium. Reconnexion automatique via `playerToken` (localStorage).

### Hôte anonyme / partage
- Page publique (`/public`) : liste des quiz publics, lancement sans compte.
- Page de partage (`/quiz/<token>`) : un lien partageable ouvre le quiz et permet de lancer une partie.

## 3. Architecture

```
┌─────────────────┐     ┌─────────────────┐     ┌─────────────────┐
│   Frontend      │────▶│   NestJS API    │────▶│   PostgreSQL    │
│   (SvelteKit)   │     │   (REST + WS)   │     │  (Persistant)   │
└─────────────────┘     └────────┬────────┘     └─────────────────┘
                                 │
                                 ▼
                        ┌─────────────────┐
                        │     Redis       │
                        │  (État de jeu   │
                        │   + classement) │
                        └─────────────────┘
```

- **Frontend** : SvelteKit (Svelte 4), Tailwind CSS, PWA (manifest + service worker), Vite.
- **Backend** : NestJS 10 (adaptateur Fastify), WebSocket natif (`ws` via `@nestjs/platform-ws`),
  Prisma ORM, ioredis, JWT (Passport), validation class-validator/class-transformer, Swagger.
- **Base de données** : PostgreSQL 15 (données persistantes).
- **État temps réel** : Redis 7 (état de partie, classements, timers, tokens).

## 4. Modèle de données (PostgreSQL / Prisma)

`User`, `Quiz`, `Question`, `Option`, `PlayerResult`, `GameSession`, `Room`, `RoomParticipant`
(+ enums `RoomStatus`, `GameStatus`).

## 5. État de jeu (Redis)

Clés `game:{pin}:*` avec expiration 24 h, mises à jour atomiques (scripts Lua / MULTI) :

- `state` (statut, index question, timestamps, quiz, hôte, capacité, `mode`, `survivalLives`)
- `host_token`, `players`, `leaderboard` (sorted set), `streaks`, `correct`, `connected`, `nicknames`
- `answers:{questionIndex}` (une réponse par joueur via `HSETNX`)
- `lobby_timer` / `question_timer` (deadlines), `lives` (survie), réservation de PIN, tokens de reconnexion.

Scores, séries et compteurs sont appliqués **à la fin** de chaque question.

## 6. Protocole WebSocket (ADR 0001, v1)

- URL : `ws://<host>/game` (WebSocket natif, chemin `/game`, sans préfixe `/api`).
- Trames JSON `{ "event": string, "data": object }`, max 16 Ko.
- **Client → serveur** : `host:create_game`, `host:join_game`, `host:start_game`, `host:next_step`,
  `player:join`, `player:reconnect`, `player:submit_answer`, `player:leave`.
- **Serveur → client** : `host:game_created`, `game:state_changed`, `lobby:player_joined`,
  `lobby:player_left`, `lobby:timer`, `player:joined`, `player:state_sync`, `question:started`,
  `question:answer_count`, `player:answer_accepted`, `question:ended`, `player:feedback`,
  `game:podium`, `manche:terminee`, `error`.
- Le protocole normatif est documenté dans `docs/adr/0001-websocket-game-protocol.md`.

## 7. Déroulé d'une partie

1. L'hôte crée un salon (REST `POST /api/games` ou WS `host:create_game`) → `pin` + `hostToken`.
2. Les joueurs rejoignent (`player:join`) → `playerId` + `playerToken`.
3. L'hôte démarre (`host:start_game`, ≥ 1 joueur) ou auto-start à l'expiration du lobby.
4. Boucle par question : `question:started` → `player:submit_answer` → `question:ended` + `player:feedback`.
5. En survie : décrément des vies en fin de question, `manche:terminee` en fin de manche,
   mise à jour des vies au début de la manche suivante.
6. Après la dernière question (ou ≤ 3 survivants) : `game:podium`, résultats sauvegardés,
   nettoyage 30 s après le podium.

## 8. Authentification & sécurité

- JWT (register/login), `GET /api/auth/me`.
- `hostToken` requis pour les actions hôte, stocké en localStorage (jamais dans une URL).
- Vérification d'`Origin` sur le WebSocket (fermeture `1008` si origine non autorisée).
- Validation stricte des payloads (whitelist + `forbidNonWhitelisted`) → `VALIDATION_ERROR`.

## 9. REST (extraits)

`POST /api/auth/register`, `POST /api/auth/login`, `GET /api/auth/me`,
`POST/GET/PUT/DELETE /api/quizzes...`, `GET /api/quizzes/public`, `GET /api/quizzes/:id/game`,
`POST /api/games`, `GET /api/players/game/:pin`, `GET /api/players/session/:id`.
Documentation Swagger : `http://localhost:3000/api/docs`.

## 10. Stack & lancement

- **Prérequis** : Node.js 20+, PostgreSQL 15+, Redis 7+.
- **Backend** : `npm install`, `npx prisma db push`, `npm run prisma:generate`, `npm run start:dev`.
- **Frontend** : `npm install`, `npm run dev` (proxy `/api` → backend).
- **Docker** : `docker-compose up -d` (postgres + redis + backend).
- **Tests** : backend `npm run test` (jest, Redis mocké), frontend `npm test` (vitest + jsdom),
  `svelte-check` pour le typage.

## 11. Documentation associée

- `docs/adr/0001-websocket-game-protocol.md` — protocole WS normatif.
- `docs/backlog/` — tickets (T-001 … T-027, dont T-027 « Mode Survie »).
- `docs/tech-debt.md`, `docs/runbooks/render-frontend.md` — dette technique et déploiement.
- `fastquizz-backend/README.md` — détail technique backend.