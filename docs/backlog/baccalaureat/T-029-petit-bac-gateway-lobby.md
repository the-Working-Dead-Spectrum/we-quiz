---
id: T-029
title: Petit Bac - WS gateway skeleton, tokens and lobby (protocol v2)
status: done
owner: fullstack-devops
author_of_code: fullstack-devops
priority: P0
size: M
---

## Context
ADR 0002 section 1 and 4-5 define a second WS endpoint `path: '/petit-bac'` reusing the ADR 0001
envelope, `WsAdapter`, origin check and exception filter. This task lands the module skeleton, the
strict DTO validation, the host/player token model and the whole LOBBY phase (create, join,
reconnect, start gating, leave). The round itself is T-030.

## User story
As a player, I want to create or join a Petit Bac room with a code and see the lobby in real time,
so that the group can gather before the first round.

## Acceptance criteria
- [ ] Given the backend, when it boots, a `PetitBacGateway` is registered on `path: '/petit-bac'`
      with the same `{ event, data }` JSON envelope, the same `Origin` check (close `1008` on
      mismatch) and the same exception filter as the quiz gateway.
- [ ] Given `pb:create` with a valid payload, when it is handled, a `PetitBacGame` row is created in
      `LOBBY` with a unique `pin` (reusing `GameIdentifierService`), a `hostToken` is generated and
      stored in Redis (with its inverse index `pb:token:{hostToken}`), and the host is added as a
      player; the socket is bound as host.
- [ ] Given any `pb:state` or `pb:lobby` snapshot, when it is sent, it never contains `hostToken`:
      the token is returned only once, by `pb:created` (ADR 0002 sections 1 and 5).
- [ ] Given `pb:create` with `roundCount` outside 1..26, `roundDurationSec` outside 60..90,
      `maxPlayers` outside 2..8, an unknown category id, or a nickname outside 1..20 chars, when it
      is handled, the event is not processed and `error { code: 'VALIDATION_ERROR' }` is returned.
- [ ] Given `pb:join` on a `LOBBY` game, when the nickname is taken (case/accent-insensitive) or the
      room is full or the game already started, the matching error code is returned and no player is
      created.
- [ ] Given a new player joins, when it is accepted, the game receives `pb:lobby` with the full
      player list in arrival order, and the joining socket receives `pb:joined` with its
      `playerToken` and `pb:state`.
- [ ] Given `pb:start` without a valid `hostToken`, when it is handled, `HOST_UNAUTHORIZED` is
      returned and the host token is not disclosed; with a valid token and fewer than 2 players,
      `NOT_ENOUGH_PLAYERS` is returned.
- [ ] Given `pb:reconnect` with an unknown or expired token, when it is handled, `INVALID_TOKEN` is
      returned and no player is created.
- [ ] Given a socket that sends an unknown event or a payload with an extra field, when it is
      handled, `VALIDATION_ERROR` is returned and nothing is written.
- [ ] Given the error codes of ADR 0002 section 9, when the code is compiled, the list is a single
      `as const` array (same pattern as `game-errors.ts`) and the filter forwards `{ code, message }`
      without a stack trace.

## Out of scope
- The round lifecycle, letter draw, chronometer and STOP (T-030).
- Validation and scoring (T-031).
- The frontend (T-033).
- Any change to `game.gateway.ts`, `game-redis.service.ts` or the `/game` path.

## Technical notes
- New folder `fastquizz-backend/src/modules/petit-bac/` (`petit-bac.module.ts`, `petit-bac.gateway.ts`,
  `dto/petit-bac-events.dto.ts`, `petit-bac-errors.ts`) wired in `app.module.ts`.
- Reuse `safe-equal.ts` for the `hostToken` comparison and `GameIdentifierService` for the PIN.
- The gateway must stay under 400 modified lines: if it grows past that, move the snapshot builders
  into `petit-bac.snapshot.ts` in the same task rather than splitting the task.
- `GET /api/petit-bac/:pin/results` is T-032, not here.

## Implementation log

2026-11-27 — `fullstack-devops`

Fichiers créés :
- `fastquizz-backend/src/modules/petit-bac/petit-bac-errors.ts` — `PETIT_BAC_ERROR_CODES` (tableau
  `as const` unique, ADR §9), `PetitBacError extends WsException`, `isPetitBacErrorPayload`.
- `fastquizz-backend/src/modules/petit-bac/petit-bac-categories.ts` — liste figée des 8 catégories
  (ADR §2), bornes 6/8.
- `fastquizz-backend/src/modules/petit-bac/petit-bac-text.ts` — `normalizeText` / `nicknameKey`
  (NFD, diacritiques, casse, espaces), partagé avec T-031 pour la règle de doublon.
- `fastquizz-backend/src/modules/petit-bac/dto/petit-bac-events.dto.ts` — DTO stricts des 6 events
  client→serveur du périmètre, `PETIT_BAC_KNOWN_EVENTS`.
- `fastquizz-backend/src/modules/petit-bac/petit-bac-ws-exception.filter.ts` — miroir de
  `GameWsExceptionFilter`, envelope `error` de l'ADR §5.
- `fastquizz-backend/src/modules/petit-bac/petit-bac.snapshot.ts` — builders des payloads ADR §5.
- `fastquizz-backend/src/modules/petit-bac/petit-bac.gateway.ts` — gateway `path: '/petit-bac'`.
- `fastquizz-backend/src/modules/petit-bac/petit-bac.module.ts` — module.

Fichiers existants modifiés (additif, zéro impact quiz) :
- `src/common/redis/redis.module.ts` — `PetitBacRedisService` ajouté aux providers/exports.
- `src/modules/game/game.module.ts` — `GameIdentifierService` ajouté aux exports (1 ligne).
- `src/app.module.ts` — `PetitBacModule` importé et déclaré.

Décisions prises :
- **Le host est un joueur** (AC2). `pb:create` crée la partie, ajoute le host comme joueur, lui
  enregistre un `playerToken`, puis envoie `pb:created` (seule frame avec `hostToken`) **suivi de
  `pb:joined`** (ADR §5 : « joining socket »). Aucun champ hors ADR n'est ajouté à `pb:created`.
- **`pb:host_reconnect` → `HOST_UNAUTHORIZED`** (ADR §4 l.230), pas `INVALID_TOKEN` : c'est le seul
  event dont le jeton inconnu porte ce code. `pb:reconnect` → `INVALID_TOKEN`.
- **Event inconnu** : le WsAdapter route sur `message.event` et enveloppe `handlersMap.get()` dans un
  `try/catch` qui renvoie `EMPTY` (`ws-adapter.js:84-93`) → un event inconnu ne produit **aucune**
  frame. J'ajoute donc un `prependListener('message')` qui répond `VALIDATION_ERROR`. Sans lui, AC9
  n'est pas tenu.
- **PIN** : `GameIdentifierService.allocateRoomCode(1)` en boucle (10 essais) + contrôle
  `pb:{pin}:state` absent. L'alphabet de l'ADR §1 (`ABCDEFGHJKLMNPQRSTUVWXYZ23456789`) satisfait
  `^[A-Z0-9]{6,8}$`. L'unicité Postgres (`PetitBacGame.pin`) est T-032.
- `drawLetter` avant le CAS : une course perdue consomme une lettre (26 lettres / 26 manches),
  le CAS reste l'unique transition atomique.
- Gateway à ~330 lignes, sous les 400 : les builders de snapshots sont dans `petit-bac.snapshot.ts`.

Dette à reporter par `tech-lead-po` : **aucune**. La D-036 que j'avais proposée (double frame
`VALIDATION_ERROR` + `INTERNAL_ERROR` sur event inconnu) est **fausse** : `ws-adapter.js:84-93`
renvoie `EMPTY`, il n'y a pas de seconde frame. Retirée.

Condition de passation T-028 (contrôle `status == 'VALIDATION'` de `RECORD_CORRECTIONS_SCRIPT`) :
**non portée ici** — T-029 ne route pas `pb:correction`. À porter par T-031, qui est le point de
contrôle unique de la phase VALIDATION.

Vérification effectuée (2026-11-27, par le propriétaire) :
- `npx tsc --noEmit` : **propre** (2 erreurs intermédiaires corrigées : `WebSocketServer` non importé,
  puis `server.clients` typé `Set<WebSocket>` → cast `PetitBacSocket`).
- `npx jest src/common/redis/petit-bac-redis.lua.spec.ts` : **29/29 PASS** (13,7 s), après la
  modification additive de `petit-bac-redis.service.ts`. Aucune régression de T-028.

Statut `review` (2e passage après corrections R2).

### Corrections après revue (NO-GO → 2e passage)

1. **Bloquant — `broadcast()` sans filtre `pin`.** `petit-bac.gateway.ts` : la diffusion itérait
   `this.server.clients` sans filtre, donc tout socket `/petit-bac` recevait le `pb:lobby` /
   `pb:round_started` de **toutes** les parties (nicknames, réglages, lettre tirée). Fuite
   inter-jeux. Corrigé : `broadcast(pin, event, data)` + `continue` si `client.pin !== pin`, et les
   4 appels mis à jour.
2. **Important — `DEFAULT_ROUND_COUNT`** valait 5 ; l'ADR §4 l.227 impose **26** (une manche par
   lettre). Corrigé.
3. **Important — catégories** : `IsKnownCategoryList` acceptait 6, 7 **ou** 8. L'ADR §4 impose
   « 6 or 8 ». Corrigé (`length !== 6 && length !== 8` → rejet).
4. **Important — nickname non trimé** : `"  Bob  "` et `" "` passaient, `nicknameKey` tronquait à
   `""`. Corrigé par `@Transform(trim)` sur `nickname` dans `PetitBacCreateDto` et `PetitBacJoinDto`
   (ADR §4 « trimmed 1-20 »).
5. **Important — `pb:host_reconnect` ne restaurait pas `playerId`** : le host, aussi joueur (AC2), ne
   pouvait plus `pb:leave` / soumettre après reconnexion, et l'index hôte ne contenait que `{ pin }`.
   Corrigé : `CreatePetitBacInput.hostPlayerId?`, l'index `pb:token:{hostToken}` porte désormais
   `{ pin, playerId }`, nouvelle méthode `getHostTokenData`, et `handleHostReconnect` restaure
   `client.playerId`. `getHostPin` est conservé (API publique + spec T-028).

Conséquence : `petit-bac-redis.service.ts` (T-028, `done`) est modifié de façon **additive** —
`hostPlayerId` optionnel, aucune signature existante changée, les 29 tests T-028 restent valides.

Dette : **aucune** (D-036 retirée, voir plus haut).

### Décision R2 (2026-11-27, propriétaire) — persistance Postgres : option B

La revue QA avait signalé un écart : l'AC2 exige une ligne `PetitBacGame` en `LOBBY`, T-029 ne
persistait que l'état Redis. Analyse comparée avec le mode quiz : `game.service.ts:118`
(`prisma.gameSession.create` à la création), `room.service.ts:26/92/201` (`Room` /
`RoomParticipant`), `game.service.ts:189-201/208-233` (Postgres **et** Redis à chaque transition
dans un `$transaction`), `game-identifier.service.ts:61-67` (`isUsedInDatabase` sur `gameSession`
et `room`). L'architecture établie est donc **Postgres = enregistrement durable, Redis = état temps
réel**, les deux écrits à la création. Option « Redis-only » = second motif divergent + bug latent
sur le PIN (`PetitBacGame.pin` `@unique` non vérifié par `allocatePin`).

Corrigé :
- `handleCreate` écrit la ligne `PetitBacGame` (hostId = playerId, status `LOBBY`, `usedLetters: []`).
  **Ordre choisi** : Redis d'abord, base en dernier — si la base échoue, l'état Redis expire via son
  TTL de 24 h alors qu'une ligne orpheline brûlerait le PIN à cause de l'`@unique`.
- `allocatePin` vérifie désormais **les deux autorités** : `pb:{pin}:state` (Redis) **et**
  `petitBacGame.findUnique` (Postgres), en parallèle.
- `PrismaService` injecté dans la gateway (`PrismaModule` est `@Global`).

Périmètre maintenu en T-032 : `PetitBacRound` / `PetitBacAnswer` / `PetitBacCorrection` et
`GET /api/petit-bac/:pin/results` — ces tables n'ont pas de données à écrire avant T-030/T-031.

## Review

Verdict : **GO** (3e passage, ciblé R2). Statut `qa`.

Trace des passes précédentes :
- **1re passe (2026-11-27)** : **NO-GO** — 1 bloquant (`broadcast()` sans filtre `pin`, fuite inter-jeux)
  + 4 `Important` (`DEFAULT_ROUND_COUNT` = 5, catégories 6/7/8, nickname non trimé, `playerId` non
  restauré par `pb:host_reconnect`). Les 5 corrigés et vérifiés (détail en 2e passe).
- **2e passe (2026-11-27)** : **GO** — 5 corrections confirmées, 5 mineurs non bloquants, D-037 tracé.
  QA a ensuite relevé R2 (AC2 : pas de ligne Postgres à `pb:create`).

### 3e passe — décision R2 (option B : persistance Postgres) : VÉRIFIÉE

1. **Écriture conforme au schéma — confirmé.** `petit-bac.gateway.ts:149-160` fournit les 7 champs
   obligatoires sans défaut (`pin`, `roundCount`, `roundDurationSec`, `maxPlayers`, `categories`,
   `usedLetters`) + `hostId`/`status` optionnels. `categories` (`string[]`, DTO `dto:88`) et
   `usedLetters: []` sont des `Json` valides (JSONB, `migration.sql:13-14`). `currentRoundIndex` à -1 =
   défaut explicite du schéma (`schema.prisma:196`), cohérent avec l'état Redis `roundIndex: '-1'`
   (`petit-bac-redis.service.ts:278`). `hostId = playerId` sémantiquement correct (host = joueur, AC2).
   Aucun champ obligatoire manquant, aucun champ hors schéma.
2. **Cohérence motif quiz — confirmée avec un écart assumé.** `game.service.ts:118` crée la ligne
   `GameSession` à la création, `room.service.ts:26/92/201` fait pareil (Room/RoomParticipant),
   `game-identifier.service.ts:61-67` vérifie `gameSession`/`room` en base. T-029 suit le même
   principe « Postgres = durable, Redis = temps réel », **avec un rollback en moins** : le quiz
   (`game.service.ts:127-132`) supprime l'état Redis si la base échoue, T-029 non. Écart mineur,
   choix documenté (l.147-161), acceptable car l'état Redis orphelin expire (TTL 24 h) et le PIN n'est
   pas brûlé (pas de ligne DB). Voir constat mineur ci-dessous.
3. **Ordre Redis→base — le bon.** Si la base échoue, l'état Redis expire via TTL 24 h ; l'inverse
   laisserait une ligne orpheline brûlant le PIN (`PetitBacGame.pin @unique`, `schema.prisma:188`).
   `allocatePin` vérifie bien les deux autorités en parallèle (`gateway.ts:311-315`).
4. **`try/catch` d'`allocatePin` avalant l'erreur Prisma — acceptable.** Même sémantique que
   `GameIdentifierService.allocate` (`game-identifier.service.ts:46-59`) : on retente, et l'échec final
   remonte en `INTERNAL_ERROR` (`gateway.ts:320`). Pas de faux positif (une DB indisponible ne peut
   pas faire accepter un PIN déjà pris en base : au pire on retente 10× puis on échoue proprement).
5. **Sur-ingénierie / code mort — RAS.** `PrismaModule` `@Global` (`prisma.module.ts:4`), injection
   propre (`gateway.ts:89`). `saveHostToken` reste le seul code mort, déjà tracé en **D-037**.

### Constats mineurs (non bloquants, 3e passe)
- **Mineur** — pas de rollback Redis si `petitBacGame.create` échoue (`gateway.ts:149`) : état Redis
  orphelin 24 h (vs rollback du quiz, `game.service.ts:127-132`). Acceptable (TTL + PIN non brûlé),
  à aligner sur le motif quiz si un jour la fiabilité DB redevient un enjeu.
- **Mineur (cosmétique)** — `status: 'LOBBY'` et `usedLetters: []` en littéraux (`gateway.ts:153/158`)
  alors que le quiz importe l'enum (`PrismaGameStatus`, `game.service.ts:3`). Aucun impact runtime
  (la valeur est validée par Prisma), simple cohérence de style.
- **Mineur (rappel D-037)** — `saveHostToken` code mort + 2e source divergente : inchangé.

### Conditions (avant passage `done`)
- Aucune condition bloquante ajoutée par R2. Les conditions de la 2e passe tiennent toujours :
  test service `createGame({hostPlayerId})` → `getHostTokenData` (déjà présent, `spec:305-308`),
  recette QA 2 salles + `pb:host_reconnect`, `tsc` + `jest src/common/redis` (30/30 attendu).

### Points positifs
- R2 implémenté sans toucher au quiz : `PrismaService` déjà `@Global`, aucune signature changée.
- Ordre Redis→base justifié par une contrainte réelle (`@unique` sur `pin`), pas par préférence.

### Non-régression quiz
Inchangée depuis la 2e passe : `redis.module.ts` / `game.module.ts` / `app.module.ts` additifs,
`GameModule` singleton, pas de cycle. Aucune clé `game:` écrite côté petit-bac.

Prochaine action : `fullstack-qa` prend la recette T-029 (statut `qa`) ; R2 est entériné (option B).

## QA report

Verdict : **ACCEPTÉ** — statut `done` (indépendance OK : auteur `fullstack-devops`, recetteur
`fullstack-qa`). Recette finale : les 2 réserves de la 1re recette sont **levées**.

- **R1 (tests non exécutés) — LEVÉE.** Le propriétaire a exécuté `npx tsc --noEmit` (**propre**) et
  `npx jest src/common/redis` (**74/74**, 3 suites), dont **30/30** sur `petit-bac-redis.lua.spec.ts`.
  Le test ajouté par QA est bien présent et compte dans les 30 : `spec:304-309`
  (`createGame({hostPlayerId})` → `getHostTokenData` renvoie `{pin, playerId}` ; jeton inconnu → `null`).
  QA n'a **pas** exécuté ces commandes (Bash hors service, exit 127) : résultats fournis par le propriétaire.
- **R2 (écart AC2 / persistance Postgres) — LEVÉE (option B).** `handleCreate` écrit désormais
  `prisma.petitBacGame.create(...)` (`gateway.ts:149-160`) et `allocatePin` vérifie les **deux**
  autorités en parallèle (`gateway.ts:311-315` : `redis.getState` + `petitBacGame.findUnique`).
  Choix entériné par `tech-lead-po` (3e passe, GO) et par le propriétaire.

### Critères d'acceptation

| # | AC | Verdict | Preuve |
|---|----|---------|--------|
| 1 | Gateway `path:'/petit-bac'`, envelope `{event,data}`, Origin 1008, filtre | OK | `petit-bac.gateway.ts:73` (`@WebSocketGateway path`), `:104-107` (close 1008), `:75` (`@UseFilters`) ; filtre `petit-bac-ws-exception.filter.ts` |
| 2 | `pb:create` → partie LOBBY, pin unique, hostToken + index, host joueur, socket hôte | OK (R2 levé) | `gateway.ts:120-170` ; `createGame` `service.ts:274-299` (état LOBBY + `pb:token:{hostToken}` = `{pin,playerId}`) ; **ligne `PetitBacGame` créée en LOBBY** `gateway.ts:149-160` (option B) ; `allocatePin` 2 autorités `gateway.ts:311-315` |
| 3 | Aucun `hostToken` dans `pb:state`/`pb:lobby` ; token 1 seule fois dans `pb:created` | OK | `petit-bac.snapshot.ts` : seul `buildCreatedPayload` porte le jeton ; `gateway.ts:164` |
| 4 | `pb:create` hors bornes / catégorie inconnue / nickname 1-20 → `VALIDATION_ERROR`, non traité | OK | `dto/petit-bac-events.dto.ts` (Min/Max 1-26, 60-90, 2-8, `IsKnownCategoryList`, `@Length(1,20)`) ; `ValidationPipe forbidNonWhitelisted` `gateway.ts:77` |
| 5 | `pb:join` nickname pris (cas/accent) / plein / démarré → code exact, aucun joueur créé | OK | `ADD_PLAYER_SCRIPT` `service.ts` (HSETNX sur `nicknameKey`, HLEN, status) ; tests `spec` (NICKNAME_TAKEN, ROOM_FULL, GAME_ALREADY_STARTED) |
| 6 | Join accepté → `pb:lobby` (ordre arrivée) + `pb:joined`(playerToken) + `pb:state` | OK | `gateway.ts:236-267` ; `getAllPlayers` tri `joinedAt` |
| 7 | `pb:start` sans token valide → `HOST_UNAUTHORIZED` ; token valide + <2 → `NOT_ENOUGH_PLAYERS` | OK | `gateway.ts:192-205` (`assertHost` `safeEqual` puis count<2) ; jeton jamais écho |
| 8 | `pb:reconnect` token inconnu/expiré → `INVALID_TOKEN`, aucun joueur créé | OK | `gateway.ts:269-277` ; `getPlayerTokenData` null `service.ts` |
| 9 | Event inconnu / champ en trop → `VALIDATION_ERROR`, rien écrit | OK | `rejectUnknownEvent` `gateway.ts:368-378` + `ws-adapter.js` (EMPTY, pas de 2e frame) ; `forbidNonWhitelisted` |
| 10 | Codes en un seul `as const` + filtre `{code,message}` sans stack | OK | `petit-bac-errors.ts` (miroir `game-errors.ts`) ; filtre (INTERNAL_ERROR sans stack) |

### Tests exécutés
- Automatisés : **non exécutés par QA** (Bash hors service, exit 127). Résultats **fournis par le
  propriétaire** : `tsc --noEmit` propre ; `jest src/common/redis` **74/74** (3 suites), dont
  **30/30** sur `petit-bac-redis.lua.spec.ts`. Test QA `spec:304-309` présent et compté.
- Manuels : revue statique du diff, du gateway, du schéma Prisma (`PetitBacGame` l.186-206), du
  WsAdapter, des imports croisés et des clés Redis.

### Chasse aux cas limites
- **Deux salles en parallèles** : `broadcast(pin,...)` filtre `client.pin !== pin` (`gateway.ts:354-365`),
  sockets sans `pin` exclus → pas de `pb:lobby` croisé. OK statique.
- **`pb:host_reconnect` token inconnu** (UUID bien formé) → `getHostTokenData` null → `HOST_UNAUTHORIZED`
  (`gateway.ts:177-181`). OK.
- **`pb:join` nickname `"   "`** → `@Transform(trim)` → `""` → `@Length(1,20)` échoue → `VALIDATION_ERROR`. OK.
- **Event inconnu** → `VALIDATION_ERROR` + `EMPTY` adapter (aucune écriture Redis). OK.
- **PIN collision Redis+DB** : `allocatePin` exige `state === null && existing === null`, 10 essais puis
  `INTERNAL_ERROR` (`gateway.ts:306-321`). OK.

### Bugs
- Aucun bloquant (S1/S2) détecté.

### Constats mineurs (non bloquants — confirmés)
- **S4 — pas de rollback Redis si `petitBacGame.create` échoue** (`gateway.ts:149`) : état Redis orphelin
  24 h (vs rollback du quiz). **Non bloquant** : TTL 24 h + PIN non brûlé (pas de ligne DB). À aligner
  sur le motif quiz si la fiabilité DB redevient un enjeu.
- **S4 (cosmétique) — `status: 'LOBBY'` / `usedLetters: []` en littéraux** (`gateway.ts:153/158`) alors
  que le quiz importe l'enum. **Non bloquant** : valeur validée par Prisma, simple cohérence de style.
- **D-037 (déjà tracé) — `saveHostToken` code mort** (`service.ts:340`) + 2e source divergente.
  **Non bloquant** : `getHostPin` conservé pour la spec T-028 uniquement.
- Mineurs déjà listés en revue : `UUID_PATTERN` (version non contrainte), `CONTROL_CHARS` (C1 non couvert),
  `handleStart` ne pose pas `playerId` (sans effet aujourd'hui).

### Non-régression quiz
- `game.gateway.ts` et `game-redis.service.ts` **absents** du `git status` (snapshot fourni) → non modifiés.
- `game.module.ts` : `GameIdentifierService` ajouté aux exports (additif).
- `redis.module.ts` : `PetitBacRedisService` ajouté providers/exports (additif, `GameRedisService` intact).
- `app.module.ts` : `PetitBacModule` importé/déclaré (additif).
- Imports croisés (grep) : `game/*` n'importe **rien** de `petit-bac` (0 match) ; `petit-bac` n'importe de
  `game` que `GameIdentifierService`, `OpenSocketGuard` (lecture seule) + `GameModule`. Aucune clé
  `game:` écrite côté petit-bac (0 match). Isolation structurelle OK.

### Écriture Prisma (R2) — non-régression
- `petitBacGame.create` (`gateway.ts:149-160`) fournit les 7 champs obligatoires sans défaut du schéma
  (`pin`, `roundCount`, `roundDurationSec`, `maxPlayers`, `categories`, `usedLetters`) + `hostId`/`status`
  optionnels. `categories` (`string[]`) et `usedLetters: []` sont des `Json` valides (JSONB).
  `currentRoundIndex` à -1 = défaut schéma (`schema.prisma:196`). Aucun champ hors schéma. OK.

Prochaine action : tâche `done`. Le propriétaire valide la livraison finale (DoD §6). T-030 peut démarrer
(round lifecycle) sur cette base.

## Passation
Tâche : T-029 — pour fullstack-qa.
Objectif : recette du gateway Petit Bac (LOBBY, jetons, isolation inter-jeux).
Fichiers / zones : `fastquizz-backend/src/modules/petit-bac/*`, `src/common/redis/petit-bac-redis.service.ts`.
Décisions déjà prises : ADR 0002 §1/§4/§5 ; corrections 1-5 de la 2e passe validées en revue.
Pièges connus : `RECORD_CORRECTIONS_SCRIPT` ne vérifie pas `status == 'VALIDATION'` → à porter par
T-031, pas ici. `saveHostToken` est du code mort (D-037).
Attendu en sortie : rapport QA rempli, statut `qa` → `done` après go/no-go.
Permissions à demander : build/tests (`npx tsc --noEmit`, `npx jest src/common/redis`).