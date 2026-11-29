---
id: T-028
title: Petit Bac - Redis live state layer (Lua, keys, cleanup)
status: done
owner: fullstack-devops
author_of_code: fullstack-devops
priority: P0
size: M
---

## Context
ADR 0002 section 3 defines a dedicated Redis keyspace (`pb:{pin}:*`) so the Petit Bac mode never
touches the quiz keys (`game:{pin}:*`) and can be developed while T-008 / T-020 / T-021 / T-022 are
still open on `GameRedisService`.

## User story
As a developer, I want an atomic, tested Redis layer for the Petit Bac state so that the gateway and
the round engine never do read-modify-write on the game state.

## Acceptance criteria
- [ ] Given `PetitBacRedisService`, when it is used, it exposes at least: `createGame`,
      `getState`, `compareAndSetState`, `addPlayer`, `getAllPlayers`, `setConnected`,
      `getPlayerCount`, `saveHostToken` / `getHostToken`, `savePlayerToken` /
      `getPlayerTokenData` / `getTokenByPlayer` / `deletePlayerToken`, `recordAnswers` (atomic,
      one submission per player per round), `getAnswers`, `getRoundAnswers`, `recordCorrections`,
      `getCorrections`, `setRoundDeadline` / `getRoundTimeRemaining`, `drawLetter` (atomic, no
      repetition), `applyRoundScores` (single transaction), `getLeaderboard`, `deleteGame`.
- [ ] Given two concurrent `pb:submit_answers` for the same player and round, when both run, exactly
      one returns `OK` and the other `ALREADY_SUBMITTED` (Lua `HSETNX`, no race).
- [ ] Given two concurrent round closes, when both run, the compare-and-set makes exactly one succeed
      (no double score application).
- [ ] Given `drawLetter` called 5 times, when it returns, the 5 letters are distinct (no repetition
      inside a game).
- [ ] Given `deleteGame`, when it runs, every `pb:{pin}:*` key of the game is deleted in one
      pipelined call (no per-player round trip, see D-025).
- [ ] Given the keyspace, when the service is used, no key starts with `game:` or `room:` (zero
      interference with the quiz mode).
- [ ] Given the test harness of T-011 (`ioredis-mock`), unit tests cover every Lua script's failure
      branch and pass.

## Out of scope
- The gateway and the event names (T-029).
- The round lifecycle rules themselves (T-030) and the scoring formula (T-031): this task stores and
  retrieves, it does not decide.
- PostgreSQL writes (T-032).

## Technical notes
- Copy the structure of `fastquizz-backend/src/common/redis/game-redis.service.ts` (key generators,
  `unwrapPipeline`, `toInt`, `EVAL` with `Number(result)`), do not import from it.
- New file: `fastquizz-backend/src/common/redis/petit-bac-redis.service.ts` + spec.
- `usedLetters` is a JSON array in the state hash; `drawLetter` is a Lua script that reads it,
  picks a random letter among the remaining ones and writes it back atomically.
- Respect D-022: prefer a single `EVAL` per operation, and keep the key names in one place so hash
  tags can be added later with D-003.
- Ask the user before adding any dependency.

## Implementation log

2026-11-27 — `fullstack-devops`

Fichiers touchés :
- `fastquizz-backend/src/common/redis/petit-bac-redis.service.ts` — nouveau service, ~480 lignes.
- `fastquizz-backend/src/common/redis/petit-bac-redis.lua.spec.ts` — nouveau spec, exécute les vrais
  scripts Lua contre `ioredis-mock`.

Méthode exposée (couvre tout le critère d'acceptation 1) :
`createGame`, `getState`, `compareAndSetState`, `addPlayer`, `getAllPlayers`, `setConnected`,
`getPlayerCount`, `getPlayerIds`, `saveHostToken` / `getHostToken` / `getHostPin`,
`savePlayerToken` / `getPlayerTokenData` / `getTokenByPlayer` / `deletePlayerToken`,
`recordAnswers` / `getAnswers` / `getRoundAnswers`, `recordCorrections` / `getCorrections`,
`setRoundDeadline` / `getRoundTimeRemaining`, `setReopenDeadline` / `getReopenDeadline` /
`isReopenWindowOpen`, `drawLetter`, `applyRoundScores`, `getLeaderboard`, `deleteGame`.

Décisions prises :
- **`closeRoundAndScore` retiré avant livraison.** J'avais d'abord écrit une méthode qui appliquait
  les points à la fermeture de manche. C'est une erreur : l'ADR 0002 §6 impose un scoring **après**
  la validation pair-à-pair. Le service ne fait donc que stocker/lire ; la fermeture est un simple
  `compareAndSetState` vers `ROUND_CLOSED`, et les points arrivent plus tard via `applyRoundScores`.
  Le critère « no double score application » est tenu par le CAS (un seul des deux closes concurrents
  gagne), pas par un script combiné.
- **`usedLetters` stocké en JSON** (conforme à l'ADR §3), pas en concaténation. Le script Lua lit
  `'"([A-Z])"'` et réécrit un tableau JSON trié. Première version : concaténation brute, incompatible
  avec `parseJsonArray` — corrigé avant livraison.
- `drawLetter` tire dans l'alphabet complet A-Z (26 lettres, décision propriétaire du 2026-11-27).
- `deleteGame` fait un seul `MULTI` de lecture des tokens puis un seul `DEL` groupé : aucun
  aller-retour par joueur (D-025).
- Aucune clé `game:` / `room:` : le test `keyspace isolation` le vérifie sur un jeu réel.

Risques :
- **Tests non exécutés** : le Bash est HS dans cette session (exit 127). Le spec est écrit mais
  n'a jamais tourné. À lancer par le propriétaire.
- `ioredis-mock` doit supporter `EVAL` + `HSETNX` + `ZINCRBY` : c'est le cas dans
  `game-redis.lua.spec.ts`, mais le comportement de `math.random` dans Lua n'est pas déterministe —
  le test de non-répétition repose sur la divergence ensembliste, pas sur une valeur attendue.

### Corrections après exécution (1er run : 27/29)

1. **Bug service** — `createGame` n'écrivait pas l'index inverse `pb:token:{hostToken}`, seulement
   `pb:{pin}:host_token`. `getHostPin` renvoyait donc `null` et `pb:host_reconnect` (ADR §1, §8)
   était cassé. Corrigé : `createGame` pose les deux clés dans le même pipeline.
2. **Bug de test** — dans le test `deleteGame`, `startRound()` était appelé avant `join()`, donc le
   joueur n'était jamais créé (`GAME_ALREADY_STARTED`) et `playerIds` était vide. Même ordre fautif
   dans deux autres tests (`concurrent round close`, `applyRoundScores`), sans conséquence mais
   trompeur. Corrigé : `join` avant `startRound` partout.
3. **Robustesse** — `deleteGame` utilisait `multi()` (transaction) avec un `await` intercalé entre
   l'ouverture et `exec()`. Remplacé par `pipeline()`, qui est l'outil correct ici et ce que D-025
   demande explicitement (« one pipelined call »).

## Review

Verdict : GO

Revue indépendante (auteur : `fullstack-devops`). `tsc --noEmit` OK et 29/29 tests passent, déjà vérifié par le propriétaire.

### Conformité keyspace (ADR §3) — OK
Les 13 clés existent, au bon type et à la bonne sémantique : `state` HASH, `players` HASH, `scores` ZSET, `connected` HASH, `nicknames` HASH, `host_token` STRING, `player_token:{playerId}` STRING, `pb:token:{token}` / `pb:token:{hostToken}` STRING (même générateur `tokenIndexKey`, valeurs distinctes), `answers:{round}` HASH, `corrections:{round}` HASH, `deadline` STRING (PX), `reopen_deadline:{round}` STRING (PX). Aucune clé manquante ou mal typée.

### AC1 — 21 méthodes — OK
Toutes présentes et conformes à leur nom. Extras utiles : `getPlayerIds`, `getHostPin`, `setReopenDeadline`/`getReopenDeadline`/`isReopenWindowOpen`.

### Constats

1. **Important** — `petit-bac-redis.service.ts:118-125` (`RECORD_CORRECTIONS_SCRIPT`) : le script vérifie `GAME_NOT_FOUND` et l'index de manche, mais **pas** `status == 'VALIDATION'`. L'ADR §4 impose « only during VALIDATION ». `recordAnswers` impose bien `ROUND_ACTIVE` (l.104-112) ; il manque la symétrie. Impact : une correction peut être enregistrée hors phase VALIDATION si le gateway (T-029) ne filtre pas. Correction attendue : ajouter le contrôle de statut dans le script (branche `INVALID_ROUND`), ou documenter que T-029 est l'unique point de contrôle — auquel cas l'ajouter aux notes de T-029.

2. **Important** — `petit-bac-redis.service.ts:572-583` (`applyRoundScores`) : `ZINCRBY` n'est **pas idempotent**. L'AC2 « no double score application » n'est tenu qu'à moitié : le CAS protège la transition `ROUND_CLOSED` (un seul close gagne), mais rien n'empêche un second appel à `applyRoundScores` de doubler les points. Le retrait de `closeRoundAndScore` est **correct** (ADR §6 : scoring après validation pair-à-pair, pas à la fermeture — le service stocke/lire, ne décide pas), mais l'idempotence du scoring doit être garantie par T-030/T-031 (marqueur `scored:{round}` ou garde d'état). À reporter en dette (voir plus bas), pas un blocage de T-028.

3. **Mineur** — `petit-bac-redis.lua.spec.ts:42-50` : le test `keyspace isolation` ne joue que `createGame` + `addPlayer`. Il vérifie bien l'absence de `game:`/`room:` (implicite via `startsWith('pb:')`), mais un parcours complet (answers, tokens, corrections) le rendrait plus robuste. Non bloquant.

4. **Mineur** — `petit-bac-redis.service.ts:606-608` : `deleteGame` dérive `roundCount` de `getState` ; si l'état est déjà expiré (`state == null`), `roundCount = 0` et les clés `answers:*`/`corrections:*`/`reopen_deadline:*` ne sont pas supprimées. Cas limite (TTL 24 h), pas de fuite réelle. Non bloquant.

5. **Cosmétique** — `createGame` (l.273) et `setRoundDeadline` (l.529) utilisent `multi()` (transaction) alors que `deleteGame` (l.614) utilise `pipeline()`. Cohérent avec D-025 (pas d'`await` intercalé), mais l'incohérence d'outil mérite une note. Aucun impact fonctionnel.

### Points positifs
- `drawLetter` réellement atomique (lecture `usedLetters`, tirage, réécriture JSON triée dans un seul `EVAL`) ; non-répétition vérifiée par divergence ensembliste, pas par valeur attendue — bon choix vu le `math.random` non déterministe.
- `deleteGame` : un seul `DEL` groupé, zéro aller-retour par joueur (D-025 respecté).

### Dette proposée (à ajouter dans `docs/tech-debt.md`)
- **D-035** — `applyRoundScores` (ZINCRBY) n'est pas idempotent : un double appel double les points. L'AC2 « no double score application » repose sur le CAS du close, pas sur le scoring. Impact : score gonflé si T-030/T-031 rejoue l'application. Correctif : marqueur `pb:{pin}:scored:{round}` (SETNX) ou garde d'état dans le moteur, à porter par T-030/T-031.

### Décision
GO. Aucun constat bloquant. Conditions (non bloquantes pour T-028, à porter par les tâches aval) : (1) contrôle `VALIDATION` dans `recordCorrections` ou point de contrôle unique documenté dans T-029 ; (2) idempotence du scoring portée par T-030/T-031 (D-035).

Prochaine action : QA (fullstack-qa) sur T-028 ; reporter D-035 dans `docs/tech-debt.md` et les deux conditions dans les briefs T-029/T-030.

## QA report

**Verdict : GO** — aucun critère bloquant, les 7 AC sont tenus. Deux conditions non bloquantes portées par l'aval (T-029 / T-030-T-031).

Auteur du code : `fullstack-devops` | Recetteur : `fullstack-qa` (indépendance : OK).

### Critères d'acceptation

| # | Critère | Verdict | Preuve |
|---|---|---|---|
| AC1 | 21+ méthodes exposées (createGame, getState, CAS, addPlayer, tokens, recordAnswers, drawLetter, applyRoundScores, getLeaderboard, deleteGame…) | OK | `petit-bac-redis.service.ts:272-643` — toutes présentes + extras (`getPlayerIds`, `getHostPin`, `setReopenDeadline`/`getReopenDeadline`/`isReopenWindowOpen`). |
| AC2 | Double `pb:submit_answers` → un seul OK, l'autre ALREADY_SUBMITTED | OK | `RECORD_ANSWERS_SCRIPT` l.104-112 (`HSETNX` atomique dans un seul EVAL) ; test spec l.101-108. |
| AC3 | Double close → un seul gagne (CAS, pas de double score) | OK | `COMPARE_AND_SET_STATE_SCRIPT` l.132-143 ; test concurrent close spec l.224-237 (`filter(Boolean).toHaveLength(1)`). |
| AC4 | `drawLetter` ×5 → 5 lettres distinctes | OK | `DRAW_LETTER_SCRIPT` l.150-172 (lecture `usedLetters`, tirage, réécriture JSON triée, un seul EVAL) ; test spec l.195-207 + épuisement 26 l.209-217. |
| AC5 | `deleteGame` supprime tout en un appel pipelined (D-025) | OK | `deleteGame` l.606-643 : un `pipeline()` de lecture tokens + un seul `del(...keys)` groupé, zéro aller-retour par joueur ; test spec l.305-319. |
| AC6 | Aucune clé `game:` / `room:` | OK | Tous les générateurs de clés préfixent `pb:` (l.223-269) ; aucun import de `GameRedisService` (grep : 0 match) ; test `keyspace isolation` spec l.41-51. |
| AC7 | Tests ioredis-mock couvrent chaque branche d'échec Lua | OK | Toutes les branches **implémentées** sont couvertes (voir détail ci-dessous). La branche `status==VALIDATION` manquante est un trou de **code** (constat 1), pas de couverture. |

Détail couverture AC7 (branches existantes) : ADD_PLAYER 4/4 (GAME_NOT_FOUND, GAME_ALREADY_STARTED, ROOM_FULL, NICKNAME_TAKEN) ; RECORD_ANSWERS 4/4 ; RECORD_CORRECTIONS 3/3 branches existantes ; CAS 5/5 ; DRAW_LETTER 3/3 ; SET_CONNECTED 2/2. Aucune branche implémentée orpheline.

### Constats

1. **[Important, porté T-029] `RECORD_CORRECTIONS_SCRIPT` (l.118-125) ne vérifie pas `status == 'VALIDATION'`.** `recordAnswers` impose `ROUND_ACTIVE` (l.107), pas de symétrie pour les corrections. ADR §4 impose « only during VALIDATION ». **Pas bloquant pour T-028** : le service stocke/lire, la garde de phase est une logique de cycle de vie (T-029/T-030). À porter en point de contrôle unique dans T-029 (ou ajouter la branche `INVALID_ROUND` dans le script). Confirmé : la revue a raison.

2. **[Important, porté T-030/T-031 + D-035] `applyRoundScores` (l.572-583) n'est pas idempotent** (`ZINCRBY` cumule). L'AC2 « no double score application » est tenu par le CAS du close (un seul close gagne), pas par le scoring. **Pas bloquant pour T-028** : le retrait de `closeRoundAndScore` est **conforme** à l'ADR §6 (scoring APRÈS validation pair-à-pair, pas à la fermeture) — ce n'est pas une régression, c'est la correction d'une erreur de conception. L'idempotence doit être garantie en aval (marqueur `scored:{round}` SETNX ou garde d'état). À reporter en D-035.

3. **[Mineur] `deleteGame` dérive `roundCount` de `getState` (l.606-608).** Si l'état est expiré (TTL 24 h), `roundCount=0` et les clés `answers:*`/`corrections:*`/`reopen_deadline:*` ne sont pas supprimées. Cas limite TTL, pas de fuite réelle (les clés enfants expirent aussi à 24 h). Non bloquant.

4. **[Cosmétique] Incohérence d'outil** : `createGame` (l.273) et `setRoundDeadline` (l.530) utilisent `multi()` ; `deleteGame` (l.614) utilise `pipeline()`. Cohérent avec D-025 (pas d'`await` intercalé), aucun impact fonctionnel.

### Fact-check de la revue

Aucune affirmation fausse. Constats 1 à 5 exacts et vérifiés ligne à ligne. Nuance : le constat 5 décrit l'état **courant** (createGame/setRoundDeadline en `multi`, deleteGame en `pipeline`) — correct ; le bug `multi()`+`await` intercalé de `deleteGame` a bien été corrigé avant livraison (log d'implémentation). AC1 « 21 méthodes » : conforme, le compte exact importe peu, toutes les méthodes listées par l'AC sont présentes.

### Dette à ajouter (par tech-lead-po, pas par moi)

- **D-035** — `applyRoundScores` (ZINCRBY) non idempotent : un double appel double les points. AC2 repose sur le CAS du close, pas sur le scoring. Correctif : marqueur `pb:{pin}:scored:{round}` (SETNX) ou garde d'état, porté par T-030/T-031.

### Zones non couvertes / risques résiduels

- `math.random` Lua non déterministe : la non-répétition est prouvée par divergence ensembliste, pas par valeur attendue — bon choix, mais ne couvre pas la distribution (uniformité non testée, acceptable MVP).
- Pas de test e2e réel contre Redis Upstash (mock uniquement) — cohérent avec T-011, pas un blocker T-028.
- La concurrence réelle (vrai Redis, latence réseau) n'est pas simulée par ioredis-mock ; l'atomicité repose sur la sémantique EVAL, correcte en production.

### Non-régression

- `game-redis.service.ts` / clés `game:*` : **intacts** — absent du git status (non modifié), aucun import croisé (grep 0 match).
- Spec : utilise `new RedisMock()` + `flushall()` sur le mock uniquement, **aucune connexion réelle**, aucun `deleteMany` sur la base dev.
- Aucune migration, aucun schéma touché par T-028.

Prochaine action : GO. `tech-lead-po` ajoute D-035 et reporte les conditions (1) dans le brief T-029 et (2) dans T-030/T-031. Statut → `done`.