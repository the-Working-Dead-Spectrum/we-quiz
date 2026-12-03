---
id: T-032
title: Petit Bac - persist finished games and expose results (REST)
status: qa
owner: fullstack-devops
author_of_code: fullstack-devops
priority: P1
size: M
---

## Context
ADR 0002 section 10 keeps only one REST endpoint for the mode: a public read of a finished game.
Redis holds the live state; PostgreSQL must keep the durable trace (game, rounds, answers,
corrections, total scores) so that the results screen survives the 24 h Redis TTL.

## User story
As a player, I want to be able to reopen the results of a game I played yesterday, so that the
final ranking and my answers are not lost when the live state expires.

## Acceptance criteria
- [ ] Given a game that reaches `FINISHED`, when the podium is broadcast, the server writes in one
      transaction: the `PetitBacGame` (status, `endedAt`, `usedLetters`), every `PetitBacRound`
      (letter, `startedAt`, `endedAt`, `endReason`), every `PetitBacAnswer` (text,
      `isCorrect`, `points`, `isDuplicate`) and every `PetitBacPlayer.score`.
- [ ] Given a write failure, when it happens, the game is not left half-written (single transaction,
      error logged, `INTERNAL_ERROR` not broadcast to players who already have their results).
- [ ] Given `GET /api/petit-bac/:pin/results` on a running game, when it is called, it answers `404`.
- [ ] Given `GET /api/petit-bac/:pin/results` on a finished game, when it is called, it answers
      `200` with the podium, the final leaderboard (nickname, total score, rank, ex-aequo when tied)
      and, for each round, each player's answers with `isCorrect`, `points` and `isDuplicate`.
- [ ] Given an unknown pin, when it is called, it answers `404` (indistinguishable from a running
      game: no existence leak, ADR 0002 section 10).
- [ ] Given a nickname, when it is returned by the endpoint, it is the one persisted at game time
      (no join with a live table).
- [ ] Given the endpoint, when it is called twice concurrently, it is read-only and idempotent.

## Out of scope
- Statistics, leaderboards, personal history (post-MVP).
- A per-player "my games" list (no account is required to play).
- Deleting or anonymizing a game on request (GDPR retention is debt D-021).
- Any change to the quiz REST endpoints.

## Technical notes
- New `PetitBacResultService` + `PetitBacResultController` in
  `fastquizz-backend/src/modules/petit-bac/`; the DTO is validated by the global `ValidationPipe`.
- The pin format is `^[A-Z0-9]{6,8}$`; the endpoint trims and upper-cases it.
- Write the durable row only once (`status` compare-and-set in the transaction) so a re-delivered
  `pb:game_finished` cannot duplicate rows.
- The results payload must not contain `playerToken` or `hostToken`.

## Implementation log
(fullstack-devops)

### Design decisions
- Durable write is triggered from `PetitBacRoundEngine.showPodium()`, i.e. at the `pb:game_finished` broadcast, after the Redis `ROUND_RESULT -> FINISHED` compare-and-set. The engine hands a snapshot to `PetitBacResultService` through a handler set by the gateway (same wire-as-you-go pattern as `setBroadcaster`/`setPlayerSender`: no circular DI).
- Per-round history (letter, startedAt, endedAt, endReason) and scored answers (verdicts exactly as broadcast in `pb:round_result`) are accumulated in memory round by round (`noteRoundStarted` / `noteRoundEnded` / `noteRoundScoredAnswers`), because Redis only holds the current letter. Round 0 is started in the gateway, so `noteRoundStarted` is public and called from `handleStart` too. The maps are cleared after the handoff. Limitation: on a process restart mid-game, round detail is lost — same single-instance trade-off as the timers (D-003).
- `PetitBacResultService.persistFinishedGame()`: one Prisma transaction — `PetitBacGame` update with `where: { pin, status: { not: 'FINISHED' } }` (compare-and-set; P2025 -> silent no-op, redelivered `pb:game_finished` is idempotent), then `PetitBacPlayer` (id taken from Redis player id, persisted nickname + score), `PetitBacRound` and nested `PetitBacAnswer` rows. Failure is logged only; nothing is broadcast (players already have their results).
- `PetitBacResultController.getResults()`: `GET /api/petit-bac/:pin/results` (global `api` prefix). `PetitBacResultsParamsDto`: pin trimmed + upper-cased then matched against `^[A-Z0-9]{6,8}$` by the global `ValidationPipe`. `findUnique` by pin + `status !== 'FINISHED'` -> null -> 404 for both unknown pin and running game (no existence leak, ADR 0002 §10). Read-only, idempotent. Ranking = standard competition ranking (ex-aequo: 1, 1, 3...); podium = top 3 (`PODIUM_SIZE`). Payload contains no `playerToken`/`hostToken`.
- No change to `src/modules/game/*`, no quiz endpoint touched, no new dependency (PrismaModule is `@Global()`). `docs/tech-debt.md` untouched (debt noted here instead).

### Files created
- `fastquizz-backend/src/modules/petit-bac/dto/petit-bac-results.dto.ts` — params DTO + response/snapshot interfaces
- `fastquizz-backend/src/modules/petit-bac/petit-bac-result.service.ts` — `PetitBacResultService`
- `fastquizz-backend/src/modules/petit-bac/petit-bac-result.controller.ts` — `PetitBacResultController`
- `fastquizz-backend/src/modules/petit-bac/petit-bac-result.service.spec.ts`
- `fastquizz-backend/src/modules/petit-bac/petit-bac-result.controller.spec.ts`
- `fastquizz-backend/src/modules/petit-bac/dto/petit-bac-results.dto.spec.ts`
- `fastquizz-backend/src/modules/petit-bac/petit-bac.round-engine.spec.ts` (new T-032-focused coverage)

### Files modified
- `fastquizz-backend/src/modules/petit-bac/petit-bac.module.ts` — registered `PetitBacResultService` / `PetitBacResultController`
- `fastquizz-backend/src/modules/petit-bac/petit-bac.gateway.ts` — injected `PetitBacResultService`, set finished handler, record round 0 start
- `fastquizz-backend/src/modules/petit-bac/petit-bac.round-engine.ts` — round history tracking, `persistFinishedGame` / `buildFinishedSnapshot`, persistence call in `showPodium`
- `docs/backlog/baccalaureat/T-032-petit-bac-persistence-results.md` — this log, status -> review

### Acceptance criteria
- [x] Game at `FINISHED` -> single Prisma transaction: game (status, `endedAt`, `usedLetters`), rounds (letter, `startedAt`, `endedAt`, `endReason`), answers (text, `isCorrect`, `points`, `isDuplicate`), player scores
- [x] Write failure -> atomic rollback, error logged, no `INTERNAL_ERROR` broadcast
- [x] `GET /api/petit-bac/:pin/results` on running game -> 404
- [x] `GET /api/petit-bac/:pin/results` on finished game -> 200 with podium, leaderboard (nickname, score, rank, ex-aequo) and per-round answers
- [x] Unknown pin -> 404, indistinguishable from running
- [x] Nickname = persisted at game time (PostgreSQL read, no live-table join)
- [x] Concurrent calls -> read-only, idempotent
- [x] Payload without `playerToken` / `hostToken`
- [x] Write only once: status compare-and-set in the transaction

### Tests
- 4 new spec files: service (transaction CAS, P2025 idempotence, failure swallow, ranking/ex-aequo, 404 cases), controller (200 / 404 indistinguishable / 400 malformed pin via `supertest`), DTO (trim + upper-case, pattern rejection), round-engine hook (single handoff, redelivery ignored).
- Not executed yet (no Bash allowed on my side): run `npx tsc --noEmit`, `npx jest` from `fastquizz-backend`, then `npx prisma validate` + `npx prisma db push` (owner only, no `migrate reset`/`migrate dev`).

### Corrections compilation TS (reprise suite à `npx jest`)
- `petit-bac-result.service.ts` : `FinishedGameSnapshot` ré-exporté (importé par le spec depuis le module service) ; `endedAt: game.endedAt!` (assertion non-null, jeu FINISHED => `endedAt` renseigné, corrige R1) ; `PetitBacLeaderboardEntry` ajouté à l'import depuis le DTO ; `readonly` supprimé sur le paramètre `players` de `buildLeaderboard`.
- `dto/petit-bac-results.dto.ts` : `Transform` importé de `class-transformer` (et non `class-validator`) ; paramètre du `@Transform` typé `({ value }: { value: unknown })`.
- `petit-bac.round-engine.ts` : `copy.answers ?? []` avant `.map` (garde si `answers` indéfini).
- `petit-bac-result.service.spec.ts` : `startedAt` remplacé par `started` (variable déclarée à la L.183) aux deux usages (mock + attendu).

### Risks / notes
- Diff exceeds 400 modified lines with tests: all changes serve the single T-032 intent, not split in silence as permitted.
- Per-round detail depends on in-process memory (single-instance). Documented as D-003 class trade-off.
- Prisma client must be regenerated (`prisma generate`) and schema pushed (`prisma db push`) by the owner before the tests can pass against a real DB; unit specs mock Prisma.

## Review (tech-lead-po)
Verdict : GO. (révision initiale)

### Confirmation après corrections TS (2026-11-28)
Verdict : GO. Les 4 défauts de compilation sont corrigés et rien n'a régressé.

#### Vérification des corrections
- `petit-bac-result.service.ts:8` — `FinishedGameSnapshot` ré-exporté (`export type`), importable par le spec ✓
- `petit-bac-result.service.ts:120` — `endedAt: game.endedAt!` (assertion non-null, `strictNullChecks`) ✓
- `petit-bac-result.service.ts:4-6` — `PetitBacLeaderboardEntry` importé depuis le DTO ✓
- `petit-bac-result.service.ts:145` — `readonly` retiré sur le paramètre `players` de `buildLeaderboard` ✓
- `dto/petit-bac-results.dto.ts:2,8` — `Transform` importé de `class-transformer`, `@Transform(({ value }: { value: unknown }))` ✓
- `petit-bac.round-engine.ts:391` — `answersByRound?.get(roundIndex) ?? []` avant usage (garde si `answers` indéfini) ✓
- `petit-bac-result.service.spec.ts:183,200,245` — variable `started` déclarée et utilisée cohéremment (mock + attendu) ✓

#### Pas de régression `src/modules/game/*`
`game.module.ts` lu : module quiz pur (RedisModule, PrismaModule, GameGateway/Service/Controller, RoomService, GameIdentifierService). Aucune référence au petit-bac, aucune clé Redis `game:`.

#### Logique métier inchangée (AC / ADR 0002 §10)
- Transaction unique : `prisma.$transaction` enveloppe l'update CAS du jeu + création des joueurs, rounds et answers imbriqués ; rollback complet en cas d'échec, aucun état partiel.
- Idempotence : `where: { pin, status: { not: 'FINISHED' } }` + P2025 → no-op silencieux ; une redélivrée `pb:game_finished` ne duplique rien.
- Échec d'écriture : loggé seulement, rien n'est diffusé (le podium a déjà été broadcast dans `showPodium` avant la persistance).
- 404 indifférencié : `getResults` retourne `null` pour un pin inconnu et pour un jeu non terminé → `404` les deux cas, pas de fuite d'existence.
- Payload : jamais `playerToken`/`hostToken` ; nickname lu depuis PostgreSQL (pas de jointure avec le live).
- Ex-aequo : classement standard (1, 1, 3…) ; podium = top 3 (`PODIUM_SIZE = 3`).
- Lecture seule et idempotente : `getResults` ne fait que lire PostgreSQL.
- `ValidationPipe` : pin trim + majuscule, `Matches(/^[A-Z0-9]{6,8}$/)`, `400` si mal formé.
- Zéro régression quiz : seuls les fichiers de `modules/petit-bac/` sont touchés ; `PrismaModule` est `@Global()`.

### Observations (non bloquantes)
- Diff ≈ 850 lignes ajoutées dont ~460 de tests : dépasse le seuil de 400 lignes/tâche. Accepté en one-off car toute à l'intention unique de T-032 ; les prochaines tâches doivent être scindées sous 400 lignes.
- Si l'écriture durable échoue après le CAS Redis `FINISHED`, l'historique en mémoire est déjà vidé par `buildFinishedSnapshot` : trace perdue, pas de retry. Trade-off single-instance documenté (classe D-003), acceptable pour l'MVP.
- Tests unitaires écrits mais non encore exécutés (nécessitent `prisma generate` + `prisma db push` côté propriétaire, puis `tsc --noEmit` et `jest`).

## QA report
Auteur du code : fullstack-devops | Recetteur : fullstack-qa (indépendance : OK)
Verdict : ACCEPTÉ SOUS RÉSERVES (pas de blocage ; passage en `done` après tests verts du propriétaire + validation utilisateur)

### Critères d'acceptation
- [x] AC1 — transaction unique au FINISHED (jeu status/endedAt/usedLetters, rounds letter/startedAt/endedAt/endReason, answers text/isCorrect/points/isDuplicate, player scores) — preuve : petit-bac-result.service.ts:34-76 + petit-bac-result.service.spec.ts
- [x] AC2 — échec d'écriture : rollback automatique, log seulement, rien diffusé, pas d'INTERNAL_ERROR — preuve : service.ts:79-89, petit-bac.round-engine.ts:358-368
- [x] AC3 — GET jeu en cours → 404 — preuve : service.ts:111, petit-bac-result.controller.spec.ts
- [x] AC4 — GET jeu terminé → 200 podium, leaderboard ex-aequo (1,1,3…), réponses par round — preuve : service.ts:113-166, service.spec.ts
- [x] AC5 — pin inconnu → 404 indistinguible d'un jeu en cours (ADR 0002 §10, pas de fuite d'existence) — preuve : service.ts:100-111, controller.spec.ts
- [x] AC6 — nickname = celui persisté en jeu, pas de jointure avec la table live — preuve : service.ts:100-109 (lecture PostgreSQL uniquement)
- [x] AC7 — lecture seule et idempotent (appels concurrents sans effet de bord) — preuve : service.ts:99-139
- [x] Notes techniques — ValidationPipe trim + majuscule + Matches ^[A-Z0-9]{6,8}$ + 400, écriture une seule fois (CAS + P2025 no-op), pas de playerToken/hostToken dans le payload — preuve : dto.ts:7-9, service.ts:80-84, dto.spec.ts, controller.spec.ts

### Tests exécutés
- Automatisés : 4 specs écrits (service, controller, DTO, round-engine hook), 0 exécutés de mon côté (aucune commande Bash autorisée). Prérequis propriétaire : `npx prisma generate` + `npx prisma db push`, puis `npx tsc --noEmit` et `npx jest` dans fastquizz-backend. `tsc` propre annoncé par le propriétaire, non vérifié indépendamment.
- Manuels : revue statique complète du diff T-032 contre les 8 AC et l'ADR 0002 §10.

### Bugs
- Aucun bloquant.

### Zones non couvertes / risques résiduels
- R1 : typage `endedAt: game.endedAt` (`Date | null` → `Date`, service.ts:119) sous `strictNullChecks` à confirmer par `tsc` ; si échec, ajouter l'assertion non-null (un jeu FINISHED a toujours endedAt renseigné par le chemin de persistance).
- R2 : pas de test d'intégration contre une base réelle (dépend de `prisma db push` côté propriétaire).
- R3 (mineure) : spec DTO sans tests de borne (6/8/9 caractères, minuscules) — le pattern les couvre déjà.
- R4 (mineure) : spec controller monté sans le préfixe global `api` ; route effective en prod `/api/petit-bac/:pin/results` (main.ts:16), conforme à l'ADR §10.

### Non-régression
- Zones vérifiées : aucun fichier sous src/modules/game/*, aucun endpoint REST quiz touché (seuls les fichiers modules/petit-bac/ de T-032).

Prochaine action : le propriétaire exécute `prisma generate` + `prisma db push` + `tsc --noEmit` + `jest`, corrige les éventuels échecs (notamment R1), puis relance la recette finale. Après vert, la tâche passe `done` sous réserve de validation utilisateur.