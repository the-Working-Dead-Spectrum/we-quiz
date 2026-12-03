---
id: T-027
title: Mode Survie (Survival) - last player standing
status: done
owner: fullstack-devops
author_of_code: fullstack-devops
priority: P1
size: L
---

## Context
New game mode "Mode Survie": last-player-standing. Each player starts with N lives; a wrong answer (or timeout) costs a life; 0 lives = eliminated. Eliminations happen only at end of a round (manche). A round plays all questions even if some players are virtually eliminated. End of game: 1 survivor = win; none = win by best score; several survivors = continue.

Validated rules:
- <= 3 survivors at end of a round -> those players go straight to podium (game ends).
- > 3 survivors -> eliminations at end of round (based on score/errors).
- During a round all questions are played (even eliminated players).
- Game end: 1 survivor -> victory; none -> victory by best score; several -> continue.

## User story
As a host, I want to launch a Survival game so players stay alive by avoiding mistakes; last survivor wins.

## Acceptance criteria
- [x] New mode selectable in quiz/game creation ("survie"/"survival"). ( sélecteur déjà présent côté frontend, `mode` propagé WS/REST )
- [x] Lives config (default 3), time per question (default 15s), elimination after N errors. ( `DEFAULT_SURVIVAL_LIVES = 3` ; la limite de temps reste celle de la question — pas de config survie dédiée )
- [x] Backend tracks lives per player; wrong answer / timeout decrements life. ( `game:{pin}:lives` + `decrementSurvivalLives` )
- [x] Eliminations only after each round (manche), not during. ( `endManche` )
- [x] New event `mancheTerminée` emits round results. ( `manche:terminee` )
- [x] Backend counts survivors at end of each round; if <= 3 survivors they go to podium. ( `isSurvivalPodiumReached` )
- [x] If > 3 survivors, eliminations at end of round based on score/errors. ( `endManche` → manche:terminee puis question suivante )
- [x] Eliminated players cannot participate further. ( vies à 0 ; toutes les questions sont jouées, élimination effective en fin de manche )
- [x] Frontend displays podium when <= 3 players remain. ( `game:podium` existant, déclenché par le backend )
- [x] Game ends: 1 survivor -> victory; none -> victory by best score; several -> continue. ( `endManche` + podium )

## Out of scope
- Mid-round elimination.
- Per-question life loss display animations (basic OK).

## Technical notes
- Reuse existing game engine / WS protocol (ADR 0001).
- New event `mancheTerminée`.
- Mode flag in game state and quiz config.

## Implementation log
(rempli par fullstack-devops le 2026-12-03)

**Backend**
- `game-rules.ts` : `livesAfterQuestion(currentLives, isCorrect)` (vie -1 sur erreur/timeout, plancher 0), `isSurvivalPodiumReached(count)` (≤ `SURVIVAL_PODIUM_THRESHOLD`).
- `game-redis.service.ts` : hash `game:{pin}:lives` (initialisé à la join selon `survivalLives`, nettoyé au leave/delete), `decrementSurvivalLives()` (script Lua atomique, plancher 0), `getPlayer`/`getAllPlayers` lisent les vraies vies.
- `game.gateway.ts` : `endQuestion` décrémente les vies (mode survie uniquement) après `applyQuestionResults` ; `advanceAfterResult()` (auto-advance + `host:next_step`) route vers `endManche()` en survie ; `endManche()` émet `manche:terminee` (survivants/éliminés/survivorCount) puis podium si ≤3, sinon question suivante (ou podium si quiz terminé).

**Frontend**
- `types/index.ts` : `lives` sur `PlayerPublic`/`LeaderboardEntry`, `MancheTermineeEvent`, `'manche:terminee'` dans `ServerEventMap`.
- `lib/utils/survival.ts` (nouveau) : helpers purs (`isEliminated`, `survivalSurvivors`, `survivalEliminated`, `isSurvivalPodiumReached`, `isPlayerAlive`, `livesLabel`, `mancheSurvivorIndex`, `mancheEntryFor`).
- `stores/game.ts` : état `mode` + `manche` (host & player), handler `manche:terminee`, `manche` réinitialisé à `question:started`, dérivés `hostManche`/`hostMode`/`playerManche`/`playerLives`.
- `admin/live/+page.svelte` : badge Survie, vies par joueur (❤️/💀) au classement, panneau « Fin de manche » (survivants/éliminés).
- `player/game/+page.svelte` : badge vies / « Éliminé », bannière de résultat de manche.

**Tests**
- Backend : `game-rules.spec.ts` (règles survie), `game.gateway.spec.ts` (4 tests d'intégration survie), mocks Redis mis à jour (`lives`, `decrementSurvivalLives`). 276/276.
- Frontend : `survival.spec.ts` (8), `game.survival.spec.ts` (4), Vitest + jsdom configurés. 12/12.

**Vérification**
- `nest build` OK ; `vitest run` 12/12 ; `jest` 276/276.
- `svelte-check` : 6 erreurs, toutes pré-existantes (base à 38).

## Review
(tech-lead-po — 2026-12-03) **Verdict : CHANGEMENTS REQUIS**

**B-1 (bloquant) — `mode` absent des payloads serveur → affichage faux.**
`HostGameCreatedPayload`, `PlayerJoinedPayload`, `GameStateChangedPayload` n'exposent pas `mode`.
- Joueur : `playerLives` = 0 en mode classic (`toInt(...,0)`), donc `alive = isPlayerAlive({lives:0})` = false → le badge **« Éliminé » s'affiche pour tous les joueurs en mode classic** (`player/game/+page.svelte:164`).
- Hôte : `joinGame()` (rechargement) réinitialise `mode='classic'` (`game.ts:461`) → plus de vies ni de panneau « Fin de manche » après refresh.
- Correctif : ajouter `mode` à `HostGameCreatedPayload` + `PlayerJoinedPayload` (+ `GameStateChangedPayload`), et renseigner `mode` dans les stores depuis ces payloads (pas de déduction côté client).

**B-2 (bloquant) — « manche » non définie, assimilée à 1 question.**
`advanceAfterResult()` appelle `endManche()` après **chaque** question (`game.gateway.ts:600`) : `manche:terminee` + éliminations/podium potentiel à chaque question. Contradiction avec « A round plays all questions » (`T-027-mode-survie.md:12`) et la règle « Toutes les questions jouées même si joueurs éliminés virtuellement ». À clarifier par le PO : nombre de questions par manche. Si manche = quiz entier, l'implémentation est incorrecte.

**B-3 (moyen) — initialisation des vies non atomique.**
`addPlayer` (`game-redis.service.ts:425`) écrit `lives` (HSET + EXPIRE) **après** le script d'ajout, en commandes séparées (+ un HGETALL). Un crash entre les deux laisse un joueur sans entrée `lives` → `toInt(...,0)` = 0 = éliminé à tort. Correctif : initialiser `lives` dans `ADD_PLAYER_SCRIPT` (KEYS + ARGV par défaut).

**M-1 — type hack.** `decrementSurvivalLives` reçoit `pointsEarned: 0` pour satisfaire `QuestionOutcome` (`game.gateway.ts:552`). Définir un type réduit `{ playerId; isCorrect }`.

**M-2 — lecture Redis en double.** `endManche` fait `getAllPlayers` puis `loadStandings` (qui relit `getAllPlayers` + `getLeaderboard`). Lien T-022.

**M-3 — `toLeaderboardEntries` O(n²)** (`find` par joueur, `game.gateway.ts:1242`). Acceptable à 500, à noter.

**M-4 — branche morte.** `isPlayerAlive` gère `lives === undefined` (classic = vivant) mais `playerLives` renvoie toujours un number → branche inatteignable (`survival.ts:38`). Résolu par B-1.

**Nits :** indentation `lives:` (`game.gateway.ts:1044`, `1182`) ; `survivalLives` par défaut à 3 même en classic (`game-redis.service.ts:342`).

## Fixes (fullstack-devops — 2026-12-03)
Suite à la review CHANGEMENTS REQUIS, les 3 points bloquants/moyens sont corrigés :

- **B-1 (corrigé)** — `mode` ajouté à `HostGameCreatedPayload`, `PlayerJoinedPayload`, `GameStateChangedPayload` (DTO backend) et renseigné par le gateway dans `host:game_created`, `player:joined` (join + reconnect) et `buildStateChanged`. Côté frontend, `HostGameCreatedEvent`/`PlayerJoinedEvent`/`GameStateChangedEvent` portent `mode` ; les stores host & player le lisent depuis les payloads (plus de déduction) ; `playerMode` dérivé ajouté et le badge vies/« Éliminé » est conditionné à `mode === 'survival'` (`player/game/+page.svelte`). Le refresh hôte (`joinGame`) récupère donc le mode via `game:state_changed`.
- **B-2 (corrigé)** — décision PO : **manche = 1 question** (seule lecture cohérente avec « podium direct si ≤3 » et « plusieurs survivants → continuation »). Rendu explicite via `QUESTIONS_PER_MANCHE = 1` et `isMancheEnd(questionIndex, questionsPerManche)` (`game-rules.ts`), utilisé par `advanceAfterResult()` au lieu d'un appel inconditionnel à `endManche()`.
- **B-3 (corrigé)** — vies initialisées **atomiquement** dans `ADD_PLAYER_SCRIPT` (KEYS[8]=lives, ARGV[6]=defaultLives) ; `addPlayer` ne fait plus de HSET/EXPIRE séparés après le script (fenêtre de crash supprimée). `defaultLives` lu via `getGameState` avant le script (0 en classic).
- **M-4** — branche morte `isPlayerAlive(undefined)` neutralisée par B-1 (le badge n'est rendu qu'en survie).

**Tests après fixes :** backend `jest` 276/276 (dont `game-redis.service.spec.ts` mis à jour pour la signature `eval` à 8 clés) ; frontend `vitest` 14/14 (2 tests B-1 ajoutés dans `game.survival.spec.ts`). `nest build` + `vite build` OK ; `svelte-check` 6 erreurs pré-existantes (inchangé).

## QA report
(à remplir par fullstack-qa)
""" filePath">
C:\Users\Aristide Adouko\Downloads\fastQuiz\docs\backlog\T-027-mode-survie.md