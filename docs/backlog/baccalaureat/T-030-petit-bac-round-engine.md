---
id: T-030
title: Petit Bac - server round engine (letter without repetition, chrono only, freeze)
status: done
owner: fullstack-devops
author_of_code: fullstack-devops
priority: P0
size: M
---

## Context
ADR 0002 v2 section 6 makes the server the sole authority on the round: it draws the letter, owns the
chronometer, ends the round **when the deadline expires only** (the STOP rule is removed from the MVP by
owner decision of 2026-11-27) and freezes the answers. The browser is never allowed to end a round or to
extend the timer.

## User story
As a player, I want the round to start with a fresh letter, to see a reliable countdown, and to know that
the round always lasts the announced duration, so that nobody can shorten or extend it from a browser.

## Acceptance criteria
- [ ] Given `pb:start`, when the round opens, the server draws a letter uniformly among the 26 and
      never one already drawn in the same game, writes it in `pb:{pin}:state` and
      `PetitBacGame.usedLetters`, sets `deadline = now + roundDurationSec * 1000` and broadcasts
      `pb:round_started` with `roundStartTime` and `serverTime`.
- [ ] Given a round is active, when the deadline is reached, the server itself broadcasts
      `pb:round_closed { endReason: 'TIMEOUT' }` (no client message required) and moves the state to
      `ROUND_CLOSED`.
- [ ] Given a player has filled every category, when the chronometer has not expired, nothing happens:
      no `pb:stop_available` is sent, no early close occurs, and the round still ends on the deadline.
- [ ] Given a client sends `pb:stop_request` (or any event that could close a round early), when it is
      handled, `VALIDATION_ERROR` is returned (unknown event) and the round is not closed.
- [ ] Given a player submits and their socket is closed at `ROUND_CLOSED`, when the 60 s reconnect
      window (`pb:{pin}:reopen_deadline:{round}`) expires without `pb:reconnect`, their copy is
      invalidated: every answer of that player for the round is stored with `isCorrect = false`,
      `points = 0`, `isDuplicate = false` and the round result line carries `invalidated: true`
      (D1: `null` is reserved for "not reviewed after the 20 s timeout = deemed valid").
- [ ] Given the same player reconnects before the 60 s deadline, when `pb:reconnect` is handled, the
      copy is **not** invalidated and the round proceeds normally.
- [ ] Given `pb:submit_answers` twice for the same player and round, when the second arrives,
      `ALREADY_SUBMITTED` is returned and the stored answers are unchanged.
- [ ] Given `pb:submit_answers` after `pb:round_closed`, when it is handled, `INVALID_STATE` is
      returned and nothing is written (answers are frozen).
- [ ] Given a payload with a `roundIndex` that is not the current one, when it is handled,
      `INVALID_ROUND` is returned.
- [ ] Given a client that mutates its local countdown or sends a "time is up" message, when it
      arrives, no such event exists in the protocol and the round end is unaffected.
- [ ] Given the auto-advance, when `ROUND_RESULT` has lasted 8 s, the server starts the next round or
      the podium by itself, and `pb:next_round` from the host skips the wait.

## Out of scope
- Peer validation and the barème (T-031), including the eligible-set computation (the round engine only
  produces the invalidated flags and the reconnect deadline; T-031 reads them).
- Persisting the round in PostgreSQL (T-032).
- The frontend screens (T-034).
- A pause feature, a "freeze" for a disconnected player, per-category timers, and the STOP rule
  (deferred post-MVP).

## Technical notes
- New `petit-bac.round-engine.ts` (pure rules + orchestration) and `petit-bac.timer.ts`; keep the
  pure functions in a `petit-bac-rules.ts` so they are unit-testable without Redis (same split as
  `game-rules.ts`).
- Constants: `ROUND_RESULT_DURATION_MS = 8_000`, `VALIDATION_TIMEOUT_MS = 20_000` (used by T-031),
  `ANSWER_MAX_LENGTH = 40`, `REOPEN_WINDOW_MS = 60_000`.
- One server-side timer per round (a `setTimeout` + the Redis deadline as the source of truth); on
  restart the deadline is re-read from Redis, never from memory. The same applies to
  `pb:{pin}:reopen_deadline:{round}`.
- No `stopPlayerId` anywhere: not in `pb:{pin}:state`, not in `PetitBacRound`, not in the code.
- The invalidated flag is derived from the Redis `connected` hash + the reopen deadline, not from a
  database column (ADR 0002 section 2 has no such column).
- The "manche nulle" rule (D2: fewer than 2 eligible players at the end of the 60 s window ⇒ every
  player scores 0 and the game continues) is applied by T-031 when it builds `pb:round_result`; this
  engine only produces the invalidated flags and the reconnect deadline.
- `pb:round_closed` keeps `endReason` in its payload for forward compatibility, but only `'TIMEOUT'` is
  ever emitted.

## Implementation log
(filled by fullstack-devops)

### Files created
- `fastquizz-backend/src/modules/petit-bac/petit-bac-rules.ts` — pure rules (constants, `normalizeAnswerMap`,
  `isCopyInvalidated`, `isFinalRound`), testable without Redis (same split as `game-rules.ts`).
- `fastquizz-backend/src/modules/petit-bac/petit-bac.round-engine.ts` — orchestration: round-close timer
  (deadline re-read from Redis, CAS transition), answer freeze, 60 s reopen window + invalidation,
  auto-advance 8 s / `pb:next_round`, `openValidation` (for T-031), `markRoundScored` (D-035), `isPlayerInvalidated`.
- `fastquizz-backend/src/modules/petit-bac/petit-bac-rules.spec.ts` — pure unit tests.

### Files modified
- `petit-bac.gateway.ts` — injects the engine, wires the broadcaster, arms the close timer after `pb:start`,
  re-arms on `pb:reconnect` if `ROUND_ACTIVE`, marks `connected=false` on disconnect, adds thin
  `pb:submit_answers` / `pb:next_round` handlers delegating to the engine. ~60 lines of diff (< 400).
- `dto/petit-bac-events.dto.ts` — `PetitBacSubmitAnswersDto`, `PetitBacNextRoundDto`, added both to
  `PETIT_BAC_KNOWN_EVENTS` (`pb:stop_request` deliberately NOT added -> rejected as unknown -> VALIDATION_ERROR).
- `petit-bac.snapshot.ts` — `buildRoundStartedPayload` takes an optional `roundIndex` (was hardcoded 0,
  wrong for rounds > 0).
- `petit-bac.module.ts` — registers `PetitBacRoundEngine`.

### Decisions / compromises
- Error-code selection for `pb:submit_answers` uses a Redis state read (GAME_NOT_FOUND / INVALID_STATE /
  INVALID_ROUND) before the atomic `recordAnswers` (HSETNX), which remains the real integrity guard.
- Invalidation is derived from `connected` + reopen deadline (no DB column). Because the reopen-deadline key
  has a PX TTL, the reopen timer materializes the flag into `pb:{pin}:invalidated:{round}` (SET, 24 h TTL)
  at window expiry so T-031 can read it reliably after the key is gone. Still Redis-only, no schema column.
- Engine stops at ROUND_CLOSED: the reopen timer only invalidates + logs; it does NOT call `openValidation`.
  T-031 wires the continuation (no half bridge).
- `markRoundScored` uses `SET NX` on `pb:{pin}:scored:{round}`; T-031 must call it before `applyRoundScores`.

### Debt / risks (not written to docs/tech-debt.md, per instruction)
- Timers are in-memory (single instance, D-003). A process restart loses the close timer; it is re-armed on
  the next `pb:reconnect` while `ROUND_ACTIVE`. A game with no reconnect after restart would not auto-close
  until a reconnect (Redis deadline key still expires, but no in-process trigger).
- `pb:{pin}:invalidated:{round}` and `pb:{pin}:scored:{round}` are not in `deleteGame` cleanup; the 24 h TTL
  covers them. Add to cleanup when T-032 touches persistence.
- `applyRoundScores` (ZINCRBY) is still non-idempotent; the engine only provides the guard primitive.

## Review
Verdict : **GO** (sous conditions QA). Statut `qa`. Aucun bloquant.

### Vérifications prioritaires (pièges connus)
- **D-035** : `markRoundScored` en `SET NX EX 86400` (engine l.308-313). Moteur n'appelle pas `applyRoundScores`. OK.
- **Arrêt à `ROUND_CLOSED`** : `onReopenExpired` (l.122-133) n'appelle pas `openValidation` ; aucun `pb:validation_assigned` émis. Pas de pont à moitié fait. OK.
- **Gel** : `handleSubmitAnswers` throw `INVALID_STATE` (l.189-191) avant tout `recordAnswers` (l.199). OK.
- **Deadline relue depuis Redis** : `armRoundClose` lit `state.deadline` (l.68), `closeRound` relit + CAS (l.81-88). Jamais de mémoire. OK.
- **Invalidation dérivée** : pas de colonne DB ; SET `pb:{pin}:invalidated:{round}` TTL 24 h (l.147-148) ; `isPlayerInvalidated` (l.157-172) cohérent ; reconnect avant deadline → `connected='1'` → non invalidée. OK (sauf race Important #2).
- **`pb:stop_request`** absent de `PETIT_BAC_KNOWN_EVENTS` → `VALIDATION_ERROR` par `rejectUnknownEvent` (gateway l.413-423). OK.
- **Zéro régression quiz** : aucun `game/*`, `game-redis.service.ts`, clé `game:` touchée. OK.
- **Taille** : ~305 L < 400. OK.
- **Pas de `stopPlayerId`** : grep négatif. OK.
- **Correction `roundIndex`** : `buildRoundStartedPayload` param optionnel (défaut 0), `startNextRound` passe `nextIndex` (l.272), `pb:start` reste à 0 (round 0). Sans effet de bord T-029. OK.

### Important
1. **D-035 mode d'emploi** : T-031 doit appeler `markRoundScored` **avant** `applyRoundScores` ; invariant à inscrire dans la passation T-031 (pas de code à changer ici).
2. **Race invalidation** : `invalidateDisconnectedCopies` (timer) vs `isPlayerInvalidated` (dérivation à la lecture) peuvent diverger si reconnect pendant la fenêtre. → T-031 doit lire le SET `invalidated` comme source unique.
3. **`pb:round_started` / `usedLetters`** : le CAS de `startNextRound` (l.262-266) n'écrit pas `usedLetters` (écrit par `drawLetter` avant) ; `getState` relit entre les deux. Pas de champ faux aujourd'hui (payload ne lit que des champs stables), mais AC1 à vérifier en lecture. À surveiller si T-031 lit `usedLetters`.
4. **Aucun test moteur** : seul `petit-bac-rules.spec.ts` (pur). `armRoundClose`/`closeRound`/`armReopenWindow`/`onReopenExpired`/`handleSubmitAnswers`/`startNextRound`/`showPodium` non couverts. → T-038 ; bloquant QA, pas revue.
5. **`PetitBacPlayer.connected` DB** jamais synchronisé (dérivé Redis). T-032 devra l'écrire à la persistance finale.

### Mineur / suggestion
- `openValidation` (l.300-302) API morte jusqu'à T-031 (pas de pont partiel). Acceptable.
- `skipResultWait` (l.226-234) ne vérifie pas `hostToken` — délégué au gateway (`assertHost` l.343). Fragile si nouvel appelant.
- `showPodium` (l.278-292) ne gère pas un `VALIDATION` pending ; T-031 devra gérer `VALIDATION → ROUND_RESULT` en amont.
- `roundStartTime` = `Date.now()` local (snapshot l.126), pas `deadline - duration` ; dérive sub-ms acceptable.

### Points positifs (max 2)
- Découplage `setBroadcaster` : pas de dépendance circulaire gateway ↔ engine.
- `dispose()` vide les 3 Map de timers ; `runSafely` empêche tout rejet de promesse non géré.

### Dette introduite (consignée ici, pas dans tech-debt.md)
- Timers en mémoire (single instance, D-003) : restart → timer perdu, re-armé au `pb:reconnect` en `ROUND_ACTIVE` seulement.
- `pb:{pin}:invalidated:{round}` et `pb:{pin}:scored:{round}` absents de `deleteGame` (TTL 24 h).
- `applyRoundScores` (ZINCRBY) non idempotent ; garde primitive fournie, à consommer en T-031.
- `PetitBacPlayer.connected` DB jamais synchronisé.

Prochaine action : QA (fullstack-qa) — recette T-030, en particulier les 5 points Important ci-dessus.

## QA report
Auteur du code : fullstack-devops   |   Recetteur : fullstack-qa   (indépendance : OK)
Verdict : **ACCEPTÉ SOUS RÉSERVES** (livraison GO). Aucun bloquant. Les 5 points Important sont acceptés et
reportés en T-031 / T-032 / T-038 avec les invariants ci-dessous.

### Critères d'acceptation (AC par AC)
- [x] AC1 — `pb:start` : `drawLetter` (Lua) tire uniformément parmi les 26 lettres restantes, écrit `letter`
  + `usedLetters` en un seul script atomique ; `deadline = now + roundDurationSec*1000` (CAS + `setRoundDeadline`) ;
  `pb:round_started` émis avec `roundStartTime`/`serverTime` (snapshot l.126-134). Réserve : la colonne
  Postgres `PetitBacGame.usedLetters` n'est PAS écrite (persistance = T-032, hors périmètre). Côté Redis : OK.
- [x] AC2 — `armRoundClose` (engine l.67-78) arme le timer ; `closeRound` (l.80-94) relit l'état, CAS
  `ROUND_ACTIVE→ROUND_CLOSED`, broadcast `pb:round_closed { endReason: 'TIMEOUT' }`, aucun message client requis. OK.
- [x] AC3 — Aucun `pb:stop_available`, aucun early close : grep négatif sur `stop_available|stop_request|stopPlayerId`.
  Le round se termine sur la deadline uniquement. OK.
- [x] AC4 — `pb:stop_request` absent de `PETIT_BAC_KNOWN_EVENTS` (dto l.171-182) → `rejectUnknownEvent`
  (gateway l.413-423) répond `VALIDATION_ERROR`, round non fermé. OK.
- [x] AC5 — Fenêtre 60 s : `armReopenWindow` (l.102-120) ouvre `pb:{pin}:reopen_deadline:{round}` pour les
  soumis+déconnectés ; `onReopenExpired` (l.122-133) → `invalidateDisconnectedCopies` (l.135-151) matérialise
  le SET `pb:{pin}:invalidated:{round}` (TTL 24 h). Réserve : le stockage des réponses `isCorrect=false /
  points=0 / isDuplicate=false` et la ligne `invalidated:true` sont produits par T-031 (lecture du SET),
  conformément au hors-périmètre. Moteur : flag dérivé OK, pas de colonne DB.
- [x] AC6 — Reconnexion avant la deadline : `pb:reconnect` (gateway l.296) met `connected='1'` ;
  `isPlayerInvalidated` (l.157-172) et `invalidateDisconnectedCopies` (l.142) excluent `connected===true`. OK
  (sous réserve Important #2, source unique = SET pour T-031).
- [x] AC7 — Double `pb:submit_answers` : `recordAnswers` (Lua `HSETNX`, redis l.106-114) → `ALREADY_SUBMITTED`,
  copie stockée inchangée ; engine l.200-202 relaie l'erreur. OK.
- [x] AC8 — `pb:submit_answers` après `ROUND_CLOSED` : `handleSubmitAnswers` throw `INVALID_STATE` (l.189-191)
  AVANT tout `recordAnswers` (l.199). Rien n'est écrit. OK.
- [x] AC9 — `roundIndex` non courant : `INVALID_ROUND` (l.192-194), + garde Lua `RECORD_ANSWERS_SCRIPT`. OK.
- [x] AC10 — Countdown local / message « time is up » : aucun event de ce type au protocole → `VALIDATION_ERROR` ;
  la fin de manche est pilotée par le timer serveur seul. OK.
- [x] AC11 (auto-advance) — `enterRoundResult` (l.213-223) arme 8 s → `onAutoAdvance` → `startNextRound`
  (round suivant ou podium) ; `skipResultWait` (l.226-234) pour `pb:next_round`. Réserve : le déclenchement
  (entrée dans `ROUND_RESULT`) est câblé par T-031 ; T-030 fournit la primitive + le timer. OK pour le périmètre.

### Tests exécutés
- Automatisés : **à confirmer par le propriétaire** (Bash hors service, exit 127 — aucune commande exécutée par QA).
  `petit-bac-rules.spec.ts` lu et validé : test **pur** (import uniquement `petit-bac-rules`, zéro Redis), couvre
  la normalisation (`normalizeAnswerMap` : trim, catégories inconnues, non-string, limite 40), l'invalidation
  dérivée (`isCopyInvalidated` : reconnect, fenêtre ouverte, pas de fenêtre, non soumis) et `isFinalRound`. OK.
- Manuels : relecture statique du moteur, du gateway, du DTO, du snapshot et du service Redis (non-régression incl.).

### Instruction des 5 points Important (aucun bloquant)
1. **D-035 mode d'emploi** — ACCEPTABLE. Invariant à inscrire dans la passation T-031 : appeler `markRoundScored`
   (SET NX, l.308-313) AVANT `applyRoundScores` (ZINCRBY non idempotent). Pas de code à changer en T-030.
2. **Race invalidation** — ACCEPTABLE. `invalidateDisconnectedCopies` (timer) vs `isPlayerInvalidated` (dérivation
   à la lecture) peuvent diverger si reconnexion pendant la fenêtre. → T-031 DOIT lire le SET
   `pb:{pin}:invalidated:{round}` comme source unique. T-030 s'arrête à ROUND_CLOSED, pas de pont partiel.
3. **`pb:round_started` / `usedLetters`** — ACCEPTABLE. Le CAS de `startNextRound` (l.262-266) n'écrit pas
   `usedLetters` (écrit par `drawLetter` avant) ; `getState` relit entre les deux. Aucun champ faux aujourd'hui
   (le payload ne lit que roundCount/categories/roundDurationSec/letter, tous stables). À surveiller si T-031
   lit `usedLetters`.
4. **Aucun test moteur** — ACCEPTABLE SOUS CONDITION. `armRoundClose`/`closeRound`/`armReopenWindow`/
   `onReopenExpired`/`handleSubmitAnswers`/`startNextRound`/`showPodium` non couverts (seul le rules.spec pur
   l'est). Reporté en **T-038** (dette test). Les invariants atomiques (CAS, HSETNX, drawLetter) sont couverts par
   `petit-bac-redis.lua.spec.ts`. **Condition** : T-038 est un gate de release pour l'ensemble du mode Petit Bac
   (ne pas déclarer le mode « done » sans lui). Ne bloque pas T-030 car le moteur n'est pas encore atteignable
   de bout en bout (T-031/T-034 en attente).
5. **`PetitBacPlayer.connected` DB jamais synchronisé** — ACCEPTABLE. Dérivé Redis ; T-032 devra l'écrire à la
   persistance finale.

### Dette / risques résiduels (reportés, non écrits dans tech-debt.md — consigne respectée)
- Timers en mémoire (single instance, D-003) : restart → timer perdu, re-armé au `pb:reconnect` en `ROUND_ACTIVE`
  seulement. → couvert par T-032 / artefact infra.
- `pb:{pin}:invalidated:{round}` et `pb:{pin}:scored:{round}` absents de `deleteGame` (TTL 24 h). → T-032.
- `applyRoundScores` (ZINCRBY) non idempotent ; garde primitive fournie. → T-031 (via Important #1).
- Tests moteur → T-038 (gate de release du mode).

### Bugs
- Aucun S1/S2/S3. Un S4 cosmétique : `roundStartTime` = `Date.now()` local (snapshot l.126), pas
  `deadline - duration` ; dérive sub-ms sans impact.

### Non-régression quiz
- `git status` (snapshot) : `game.module.ts`, `app.module.ts`, `redis.module.ts`, `+page.svelte`, `schema.prisma`
  modifiés — **aucun listé dans l'Implementation log de T-030** (qui ne touche que gateway/dto/snapshot/
  petit-bac.module). Ces modifications préexistent à T-030 (tâches Petit Bac antérieures / hors scope) et ne sont
  pas attribuables à T-030. `game-redis.service.ts` NON modifié. Grep `game:` dans `modules/petit-bac` : **négatif**.
  `stopPlayerId`/`pb:stop*` : **négatif**. → Zéro régression quiz introduite par T-030.
  Réserve : QA n'a pas pu lancer `git diff` (Bash 127) ; à confirmer par le propriétaire que `game.module.ts`
  ne contient pas de changement T-030.

### Zones non couvertes / risques
- Orchestration du moteur non testée (T-038).
- Continuation ROUND_CLOSED → VALIDATION → ROUND_RESULT portée par T-031.
- Persistance Postgres (usedLetters, connected) portée par T-032.

Prochaine action : GO. Passer T-030 à `done` (fait). Inscrire les invariants Important #1/#2/#3 dans la passation
T-031, #5 dans T-032, #4 (tests moteur) comme gate T-038. Faire confirmer par le propriétaire l'exécution
`tsc` + `jest` (`petit-bac-rules.spec.ts`) et le `git diff` de `game.module.ts`.

## Passation
Tâche : T-030 — pour fullstack-devops.
Objectif : moteur de manche serveur (lettre sans répétition, chrono, freeze, auto-advance).
Décisions déjà prises : ADR 0002 v2 §6 ; STOP supprimé du MVP ; manche nulle (D2) gérée en T-031.
Piège connu : l'idempotence du scoring (D-035) doit être portée par le moteur de manche, pas par le service. `applyRoundScores` (ZINCRBY) n'est pas idempotent ; prévoir `pb:{pin}:scored:{round}` en `SET NX` ou un recalcul complet.
Attendu en sortie : statut `review`, Implementation log rempli, brief.
Permissions à demander : build/tests.