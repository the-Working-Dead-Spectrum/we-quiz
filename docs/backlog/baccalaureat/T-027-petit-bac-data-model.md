---
id: T-027
title: Petit Bac - Prisma data model and migration
status: done
owner: fullstack-devops
author_of_code: fullstack-devops
priority: P0
size: M
---

## Context
The Petit Bac mode (ADR 0002) needs its own durable tables. The owner decided not to make
`Room.quizId` / `GameSession.quizId` nullable, so the quiz mode in QA (T-008 / T-009) is not
touched. This task only lands the schema: no behaviour change, no endpoint.

## User story
As a developer, I want the Petit Bac tables to exist in the database so that the mode can persist
finished games, rounds, answers and corrections without altering the quiz schema.

## Acceptance criteria
- [ ] Given the Prisma schema, when the task is done, `PetitBacGame`, `PetitBacPlayer`,
      `PetitBacRound`, `PetitBacAnswer`, `PetitBacCorrection` and the `PetitBacStatus` enum exist
      exactly as specified in ADR 0002 section 2 (fields, types, defaults, `@@unique`, `@@index`,
      `onDelete: Cascade`).
- [ ] Given an existing database with quiz data, when the migration is applied, no existing table is
      dropped, renamed or made nullable, and `GameSession` / `Room` / `RoomParticipant` are unchanged.
- [ ] Given the migration, when it is reviewed, it is a plain `CREATE TABLE` / `CREATE TYPE` set with
      no `DROP`, no `ALTER ... DROP COLUMN`, no data backfill.
- [ ] Given `npx prisma validate` and `npx prisma generate`, both succeed and the generated client
      exposes the new models.
- [ ] Given the repo, when the task is done, `prisma/migrations/` contains the new migration and is
      no longer gitignored (only if the user approves the config change; otherwise the SQL is kept in
      the task log and the point is escalated).

## Out of scope
- Any repository/service code reading or writing those tables (T-032).
- Changing `Quiz`, `Question`, `Option`, `GameSession`, `Room`, `RoomParticipant`.
- A `PetitBacScore` table (per-round scores are aggregated from `PetitBacAnswer.points`).
- Seeding categories in the database (categories are a code constant, ADR 0002 section 2).

## Technical notes
- Read ADR 0002 section 2 first; the model block is normative.
- `PetitBacPlayer` has no `playerToken` column on purpose (Redis only, 24 h TTL, GDPR).
- `PetitBacAnswer.text` is `String` (empty string = empty category), `isCorrect` is `Boolean?`
  (`null` = not reviewed after the 20 s timeout).
- The dev PostgreSQL is a hosted alwaysdata instance (D-024): `prisma db push` only, never
  `migrate reset`. Ask the user before anything destructive.
- If the diff risks 400 modified lines, split the migration file from the schema file in the same
  task, do not split the task.

## Implementation log

2026-11-27 — `fullstack-devops`

Fichiers touchés :
- `fastquizz-backend/prisma/schema.prisma` — ajout de l'enum `PetitBacStatus` et des 5 modèles
  `PetitBacGame` / `PetitBacPlayer` / `PetitBacRound` / `PetitBacAnswer` / `PetitBacCorrection`
  en fin de fichier (aucun modèle existant modifié).
- `fastquizz-backend/prisma/migrations/20261127120000_add_petit_bac/migration.sql` — migration
  manuelle, `CREATE TYPE` + `CREATE TABLE` + `CREATE INDEX` uniquement.
- `docs/adr/0002-petit-bac-integration.md` — commentaire de `PetitBacAnswer.isCorrect` corrigé
  (résidu v2 : « null = not reviewed (timeout, or invalidated copy) » → `null` = timeout,
  `false` = copie invalidée).

Décisions prises :
- **Pas de `ALTER TABLE ... ADD CONSTRAINT` pour les clés étrangères** : les `FOREIGN KEY` sont
  inline dans le `CREATE TABLE`. La migration est donc strictement un ensemble de
  `CREATE TYPE` / `CREATE TABLE` / `CREATE INDEX` (critère d'acceptation 3), et le schéma obtenu
  est identique à celui que Prisma générerait.
- `PetitBacGame` reçoit deux index additionnels non prévus par l'ADR : `@@index([status])` et
  `@@index([endedAt])`. Justification : `status` sert à filtrer les parties actives (T-032),
  `endedAt` à la purge 90 jours (D-031). Aucun impact sur le contrat de l'ADR (additif).
- `isCorrect` reste `Boolean?` : `null` = non corrigé après 20 s (réputé valide), `false` =
  copie invalidée (0 point). L'ADR a été alignée sur ce point (résidu v2 supprimé).

Risques :
- `npx prisma validate` / `npx prisma generate` / `prisma db push` **non exécutés** : le Bash est
  HS dans cette session (exit 127). À lancer par le propriétaire.
- `prisma db push` sur alwaysdata (D-024) : la migration est purement additive, aucun risque de
  perte, mais `migrate reset` reste interdit.

## Review
Verdict : GO

Revue par `tech-lead-po` le 2026-11-27 (code non écrit par le reviewer).

### Conformité ADR 0002 section 2
- `PetitBacStatus` (7 valeurs), `PetitBacGame`, `PetitBacPlayer`, `PetitBacRound`, `PetitBacAnswer`,
  `PetitBacCorrection` : champs, types, `@default`, `@@unique`, `@@index` et `onDelete: Cascade`
  conformes à l'ADR (schema.prisma:176-269). Aucun écart bloquant.

### Constats

1. **Mineur** — `schema.prisma:204-205` / `migration.sql:84-88` — Deux index additionnels
   (`@@index([status])`, `@@index([endedAt])`) non prévus par l'ADR. Additifs, justifiés dans le log
   (filtre parties actives T-032, purge 90 j D-031). Acceptés. À consigner en dette (voir section Dette).

2. **Cosmétique** — `migration.sql` entier — Vérification faite : la migration inclut bien les `-- CreateIndex`
   pour `@@index([gameId])` / `@@index([roundId])` (`PetitBacPlayer_gameId_idx` à la ligne 91,
   `PetitBacAnswer_roundId_idx` à la ligne 100), et Prisma génère effectivement un index simple à côté
   d'une contrainte unique préfixée (la migration init le prouve : `RoomParticipant_roomId_idx` ligne 178
   et `RoomParticipant_roomId_nickname_key` ligne 184 coexistent dans
   `prisma/migrations/20261121165003_init/migration.sql`). La migration est donc correcte et cohérente
   avec le schéma. Aucun écart. Aucun impact fonctionnel.

3. **Cosmétique** — `schema.prisma:189,231` — `hostId` sans relation `User` (null pour hôte anonyme,
   conforme ADR). Pas de FK vers `User`, voulu. OK.

4. **Cosmétique** — `PetitBacAnswer.isCorrect` (`schema.prisma:246`, `migration.sql:58`) — `BOOLEAN`
   nullable, commentaire aligné sur l'ADR (null = non corrigé après 20 s, false = copie invalidée).
   Conforme.

### Non-régression
- Aucun modèle existant modifié, renommé ou rendu nullable (User/Quiz/Question/Option/PlayerResult/
  GameSession/Room/RoomParticipant/RoomStatus/GameStatus intacts).
- Migration = `CREATE TYPE` + `CREATE TABLE` + `CREATE INDEX` uniquement. Aucun `DROP`, aucun
  `ALTER ... DROP COLUMN`, aucun backfill. FK inline équivalentes au schéma Prisma.
- Client Prisma régénéré : `node_modules/.prisma/client/index.d.ts` expose les 5 modèles + l'enum
  `PetitBacStatus`. `npx prisma validate` OK (rapporté par le propriétaire).

### Dette
À ajouter dans `docs/tech-debt.md` (proposé, non ajouté par le reviewer) :

| ID | Debt | Impact | Origin | Proposed fix |
|---|---|---|---|---|
| D-034 | `PetitBacGame` porte deux index (`status`, `endedAt`) non prévus par l'ADR 0002 section 2, ajoutés par T-027. | Écart additif au contrat normatif ; à répercuter dans l'ADR si l'on veut que le contrat reste la source de vérité. | Review T-027 | Mettre à jour ADR 0002 section 2 (ajouter les deux `@@index`) ou retirer les index si inutilisés après T-032. |

### Points positifs
- Isolation stricte du mode quiz : zéro surface de régression.
- Migration manuelle propre, strictement additive, FK inline.

Prochaine action : passage en `qa` (fullstack-qa pour recette du schéma).

## QA report

**Verdict : GO** (sous réserve documentaire : D-034 à ajouter dans `docs/tech-debt.md` — non bloquant).

Auteur du code : `fullstack-devops` | Recetteur : `fullstack-qa` (indépendance : OK — code non écrit
par le recetteur, revue non faite par le recetteur).

### Critères d'acceptation

| # | Critère | Verdict | Preuve |
|---|---|---|---|
| 1 | 5 modèles + enum conformes à ADR 0002 §2 | OK (réserve) | `schema.prisma:176-269` vs `adr/0002:106-181` : types, `@default`, `@@unique`, `@@index`, `onDelete: Cascade` identiques. Écart additif : `@@index([status])` / `@@index([endedAt])` (`schema.prisma:204-205`, `migration.sql:84-88`) non prévus par l'ADR — additifs, justifiés (T-032, D-031), acceptés. |
| 2 | Aucune table existante droppée/renommée/nullable ; `GameSession`/`Room`/`RoomParticipant` intacts | OK | `migration.sql:1-106` : aucun `DROP`, aucun `ALTER`. `schema.prisma:1-171` inchangé (modèles quiz intacts). |
| 3 | Migration = `CREATE TYPE` / `CREATE TABLE` / `CREATE INDEX` secs, sans `DROP` ni backfill | OK | `migration.sql` entier : 1 `CREATE TYPE` (l.2), 5 `CREATE TABLE` (l.5-79), 9 `CREATE INDEX` (l.82-106). FK inline (`ON DELETE CASCADE ON UPDATE CASCADE`), zéro `ALTER`. |
| 4 | `prisma validate` + `prisma generate` OK, client expose les modèles | OK | `validate` rapporté OK par le propriétaire ; client généré `node_modules/.prisma/client/index.d.ts:57-132` (5 types + enum 7 valeurs), délégations `prisma.petitBac*` l.338-385, `MODEL_KEY` l.835-839. |
| 5 | `prisma/migrations/` contient la migration et n'est plus gitignoré | OK | `fastquizz-backend/prisma/migrations/20261127120000_add_petit_bac/migration.sql` présent ; `fastquizz-backend/.gitignore:26-28` versionne explicitement `prisma/migrations/`. |

### Équivalence migration ↔ schéma (vérification ligne à ligne)

Aucun écart trouvé. Détail :
- `PetitBacGame` : `pin VARCHAR(8)` + unique (l.7,82), `status` enum DEFAULT `'LOBBY'` (l.9),
  `currentRoundIndex INTEGER NOT NULL DEFAULT -1` (l.15), `createdAt TIMESTAMP(3) DEFAULT CURRENT_TIMESTAMP` (l.16),
  `categories`/`usedLetters` `JSONB NOT NULL` (l.13-14), `hostId`/`startedAt`/`endedAt` nullables (l.8,17-18).
- `PetitBacPlayer` : `score DEFAULT 0` (l.28), `connected BOOLEAN NOT NULL DEFAULT true` (l.29),
  `joinedAt DEFAULT CURRENT_TIMESTAMP` (l.30), FK `gameId` CASCADE (l.34), `@@index([gameId])` (l.91), unique (l.94).
- `PetitBacRound` : `letter CHAR(1) NOT NULL` (l.42), `startedAt NOT NULL` (l.43), `endReason TEXT` nullable (l.45), unique (l.97).
- `PetitBacAnswer` : `isCorrect BOOLEAN` nullable (l.58), `points DEFAULT 0` (l.59), `isDuplicate DEFAULT false` (l.60), 2 FK CASCADE (l.63-64), index `roundId` (l.100), unique (l.103).
- `PetitBacCorrection` : `isCorrect BOOLEAN NOT NULL` (l.74), `createdAt DEFAULT CURRENT_TIMESTAMP` (l.75), FK CASCADE (l.78), unique (l.106).
- Absence d'`@@index` sur `PetitBacRound.gameId` et `PetitBacCorrection.roundId` : conforme à l'ADR (aucun index déclaré) — pas un écart.

### Constats

1. **S3 — Revue : Constat 2 factuellement faux (deux affirmations).** `tech-lead-po` affirme (a) que la
   migration n'inclut aucun `-- CreateIndex` pour `@@index([gameId])` / `@@index([roundId])` et (b) que
   « Prisma ne génère pas d'index redondant quand une contrainte unique couvre déjà le préfixe ».
   Les deux sont fausses : `migration.sql:91` (`PetitBacPlayer_gameId_idx`) et `migration.sql:100`
   (`PetitBacAnswer_roundId_idx`) existent bel et bien ; et la migration init du projet prouve le
   comportement réel de Prisma avec `RoomParticipant_roomId_idx` (`20261121165003_init/migration.sql:178`)
   ET `RoomParticipant_roomId_nickname_key` (l.184) qui coexistent. **La conclusion de la revue
   (« migration correcte, aucun écart ») est juste, mais son raisonnement est faux.** Impact : un lecteur
   futur qui se fie à ce constat croira à tort que Prisma déduplique les index. À corriger dans la revue.

2. **S3 — Dette D-034 non consignée.** Les deux index additionnels de `PetitBacGame` (`status`,
   `endedAt`) ne sont pas encore dans `docs/tech-debt.md`. Le reviewer les a proposés (D-034) mais ne les a
   pas ajoutés. À ajouter par `tech-lead-po` / le propriétaire (je ne modifie pas la dette moi-même).

3. **S4 — Dette D-010 obsolète (pré-existant, hors T-027).** `docs/tech-debt.md:31` affirme que
   `prisma/migrations/` est gitignoré ; c'est faux depuis que `fastquizz-backend/.gitignore:26-28`
   versionne explicitement le dossier. D-010 devrait être requalifié en « baseline migration à créer »
   (l'init existe déjà). Aucun impact sur T-027.

4. **S4 — `PetitBacAnswer.isCorrect` : commentaire cohérent partout.** `schema.prisma:246` et
   `migration.sql:58` disent `null` = non corrigé après 20 s, `false` = copie invalidée. Aucun résidu v2
   contradictoire dans l'ADR (vérifié sur toutes les occurrences de `invalidat` / `isCorrect` :
   `adr/0002:161,284-293,379-382` — toutes alignées). Constat 4 de la revue confirmé.

### Fact-check de la revue

- Constat 1 (index additionnels) : **exact**.
- Constat 2 (index redondants) : **faux sur les faits, juste sur la conclusion** — voir constat QA 1.
- Constat 3 (`hostId` sans relation `User`) : **exact** (`schema.prisma:189`, `migration.sql:8`).
- Constat 4 (`isCorrect` nullable + commentaire) : **exact**.
- Non-régression annoncée : **confirmée** (aucun `DROP`/`ALTER`, aucun modèle existant modifié).

### Dette

- **D-034** (proposée par le reviewer, à ajouter) : `PetitBacGame` porte deux index (`status`,
  `endedAt`) non prévus par l'ADR 0002 §2. Impact : écart additif au contrat normatif. Fix proposé :
  répercuter dans l'ADR §2 ou retirer les index après T-032 s'ils s'avèrent inutilisés.
- **D-010** (existant, à mettre à jour) : mention « migrations gitignoré » devenue fausse.

### Zones non couvertes / risques résiduels

- `npx prisma db push` sur l'instance alwaysdata (D-024) **non exécuté** (Bash HS) : la migration est
  purement additive, aucun risque de perte, mais l'application réelle du schéma reste à faire par le
  propriétaire. Non couvert par cette recette.
- Comportement runtime (repository, WS) hors périmètre T-027 (T-032).

### Non-régression

- Zones vérifiées : `User`, `Quiz`, `Question`, `Option`, `PlayerResult`, `GameSession`, `Room`,
  `RoomParticipant`, `RoomStatus`, `GameStatus` — aucun changement dans `schema.prisma:1-171` ni dans la
  migration (aucune instruction `ALTER`/`DROP`).

Prochaine action : GO. Passer le statut à `done` ; `tech-lead-po` ajoute D-034 et corrige le Constat 2 de
sa revue ; le propriétaire applique `prisma db push` puis lance la suite de tests.