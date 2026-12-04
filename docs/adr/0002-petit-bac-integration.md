# 0002 — Petit Bac mode: integration contract (v3)
Status: accepted
Date: 2026-11-27

## Context

FastQuiz adds a second game mode, *Petit Bac* (see `docs/play-context.md` sections 4-9). The MVP must be
playable by 2-8 players, mobile first, on the existing stack (NestJS + Prisma + PostgreSQL + Redis Upstash +
native `ws`; SvelteKit + Tailwind).

Constraints that shape the design:

- The mode must NOT be an independent application: same backend, same room/player mechanisms, same WS
  transport, same host/player token model (ADR 0001).
- The server is the authority on game state, chronometer and scores. The browser never decides when a
  round ends, never computes its own score, never mutates a submitted answer.
- Redis holds live state (rooms, rounds), PostgreSQL holds durable results.
- Reconnection must work (mobile network loss is the common case in the target audience).
- Owner decisions of 2026-11-27 (not up for debate), **v2**:
  - a round ends **only on the chronometer**; the STOP rule is removed from the MVP and deferred;
  - round end is server-decided, letters are drawn without repetition inside a game;
  - NO server-side answer validation at MVP — peer-to-peer validation of an anonymized copy of another
    player; no AI corrector at MVP either;
  - 20 s correction timeout, unreviewed answers are deemed valid;
  - the host arbitrates disputes; no automated arbitration;
  - a player who submits and then disconnects has a 60 s reconnect window, after which their copy is
    invalidated (0 point for the round);
  - Petit Bac personal data is purged after 90 days.

The existing quiz mode (ADR 0001) is live and still in QA (T-008 / T-009). Any change that risks
regressing it is rejected.

## v4 delta (2026-12-04, owner decision)

Two changes to the validation phase; everything else in this ADR is unchanged.

1. **No correction timeout.** The 20 s peer-validation timeout is removed. `VALIDATION` ends **only**
   when every assigned corrector has submitted their `pb:correction` (`correctedCount >= totalPlayers`),
   or when the round is voided by rule 2. `pb:validation_assigned` keeps its `deadline` field for wire
   compatibility but always sends `0`. The "unreviewed after 20 s = deemed valid" rule no longer exists:
   an unreviewed copy simply keeps waiting. Redis: the assignment map now lives for the game TTL (24 h),
   not 20 s.
2. **Corrector disconnect = Option A (reassignment).** A corrector who disconnects during `VALIDATION`
   is added to the round's invalidated set (their own copy scores 0, as a consequence of leaving) and the
   cyclic assignment is **recomputed on the remaining players**:
   - fewer than 2 players left -> the round is **void** (0 point for everyone, invalidated included) and
     the game continues, exactly like the existing eligible-set < 2 rule;
   - otherwise the phase **restarts cleanly**: stored corrections are cleared, the new assignment is
     persisted and every remaining corrector receives a fresh `pb:validation_assigned`. No timeout is
     armed; the phase waits again for all (new) submissions.

Rationale: "wait for everyone" is only viable without a chronometer if a departed corrector cannot block
the game forever. Reassigning to the connected players keeps the "no free gift" property (every eligible
copy still has exactly one corrector) and closes the "disconnect to stall / gift the win" exploit.

## Options considered

**Persistence**

1. **Reuse `Room` / `GameSession` / `RoomParticipant`, make `quizId` nullable, add a `mode` column** —
   pros: one room table, one lobby concept. Cons: `quizId` is required by the quiz engine, `Room.quizId`
   is required, `RoomParticipant` carries the dead `score` / `correctAnswersCount` columns (D-009), and
   every nullable ripple goes through code that is still in QA. Migration touches a remote dev DB (D-024).
2. **Dedicated `PetitBacGame` / `PetitBacPlayer` / `PetitBacRound` / `PetitBacAnswer` /
   `PetitBacCorrection` tables, reusing the *mechanisms* (PIN generator, `hostToken`, `playerToken`,
   envelope, `WsAdapter`, Redis topology)** — pros: zero regression surface on the quiz mode, no dead
   columns, a schema that matches the domain (a round has a letter and categories, not a question with
   options). Cons: two player tables, ~150 lines of repository code that look similar to the quiz ones.

**Transport**

1. **Reuse the single `/game` gateway and add a `pb:` event namespace** — pros: one socket, one origin
   check. Cons: `game.gateway.ts` is already ~1000 lines and owned by T-008/T-018/T-020/T-021/T-022;
   every Petit Bac change would collide with four open tasks.
2. **A second gateway `PetitBacGateway` on `path: '/petit-bac'`, same `{event, data}` envelope, same
   `WsAdapter`, same origin check, same exception filter** — pros: parallel work with the quiz tasks, the
   two modes cannot break each other, independent timers. Cons: two WS endpoints to configure on the
   reverse proxy.

**Round end**

1. Client-side STOP (the first player's browser ends the round) — rejected: the server must be the
   authority.
2. Server-side STOP: the first player who fills every category receives `pb:stop_available` and may send
   `pb:stop_request` — **rejected in v2** (owner decision): it adds a client-triggered transition, a
   second end reason, an eligibility rule and a whole error code for a rule that is not in the client
   document (`play-context.md` 4.5 mentions STOP, but the owner removed it from the MVP).
3. **Chrono only: the server closes the round when the deadline expires** — chosen. One transition, one
   `endReason`, no client authority, no eligibility state.

**Validation**

1. Server-side dictionary validation — rejected by the owner (cost, no dictionary for the target
   audience, and out of MVP scope).
2. Peer validation of one anonymized copy of another player, server applies the barème. Chosen.
3. LLM / "Kilo AI" corrector — rejected for the MVP (owner decision): ~320 calls per game, unbounded
   cost, added latency on a phase that is already wall-clock bound, non-deterministic scoring, and
   Kilo Gateway is not documented as a production REST API. Recorded as D-032.
4. "Pass the phone" local mode — deferred (bonus, local only, not covered in remote play).

## Decision

Options 2 / 2 / 3 / 2. The protocol below is normative, exactly like ADR 0001. Neither implementer edits
this file; ambiguities are escalated to `tech-lead-po`, who issues a new version.

---

## 1. Transport and identifiers

- Server: `@nestjs/platform-ws` `WsAdapter` (already registered in `main.ts`), gateway option
  `path: '/petit-bac'`. No `namespace`.
- Every frame is one UTF-8 JSON text message: `{ "event": string, "data": object }`.
- `pin`: `^[A-Z0-9]{6,8}$`, generated by the existing `GameIdentifierService`, unique per
  `PetitBacGame`. It is the Redis key root and what players type.
- `hostToken` (UUID v4) and `playerToken` (UUID v4) are server-generated, stored in Redis only, never in
  PostgreSQL, never in a URL, never logged. The client stores them in `localStorage`
  (`pb_host_token_<pin>`, `pb_player_token`).
- `hostToken` is returned **once**, in `pb:created` only. It is never echoed by `pb:state`,
  `pb:lobby` or any snapshot (v1 leaked it in `pb:state`).
- Both tokens have an inverse index in Redis (`pb:token:{token}` for players, `pb:token:{hostToken}` for
  the host, section 3) so that a reconnect can be resolved from the token alone, without the client
  having to keep its `localStorage` pin.
- Units: `roundDurationSec` in seconds, every other duration in milliseconds, every timestamp is server
  epoch milliseconds.
- Origin check and `VALIDATION_ERROR` behaviour are identical to ADR 0001 section 1.

## 2. Data model (PostgreSQL, Prisma)

```prisma
enum PetitBacStatus { LOBBY ROUND_ACTIVE ROUND_CLOSED VALIDATION ROUND_RESULT FINISHED ABANDONED }

model PetitBacGame {
  id                String   @id @default(uuid())
  pin               String   @unique @db.VarChar(8)
  hostId            String?  // null for anonymous hosts
  status            PetitBacStatus @default(LOBBY)
  roundCount        Int      // 26 in the MVP (every letter of the alphabet)
  roundDurationSec  Int      // 60..90
  maxPlayers        Int      // 2..8
  categories        Json     // string[] of category ids, 6..8
  usedLetters       Json     // string[] of letters already drawn
  currentRoundIndex Int      @default(-1)
  createdAt         DateTime @default(now())
  startedAt         DateTime?
  endedAt           DateTime?
  players  PetitBacPlayer[]
  rounds   PetitBacRound[]
}

model PetitBacPlayer {
  id         String   @id @default(uuid())
  gameId     String
  nickname   String
  score      Int      @default(0)
  connected  Boolean  @default(true)
  joinedAt   DateTime @default(now())
  leftAt     DateTime?
  game       PetitBacGame @relation(fields: [gameId], references: [id], onDelete: Cascade)
  answers    PetitBacAnswer[]
  @@unique([gameId, nickname]) // decorative: see note below
  @@index([gameId])
}

model PetitBacRound {
  id           String   @id @default(uuid())
  gameId       String
  roundIndex   Int
  letter       String   @db.Char(1)
  startedAt    DateTime
  endedAt      DateTime?
  endReason    String?  // 'TIMEOUT' only in the MVP; the column is kept for a future STOP rule
  game         PetitBacGame @relation(fields: [gameId], references: [id], onDelete: Cascade)
  answers      PetitBacAnswer[]
  corrections  PetitBacCorrection[]
  @@unique([gameId, roundIndex])
}

model PetitBacAnswer {
  id          String  @id @default(uuid())
  roundId     String
  playerId    String
  categoryId  String
  text        String
  isCorrect   Boolean? // null = not reviewed (20 s timeout, deemed valid); false = invalidated copy (never reviewed, 0 point)
  points      Int     @default(0)
  isDuplicate Boolean @default(false)
  round       PetitBacRound @relation(fields: [roundId], references: [id], onDelete: Cascade)
  player      PetitBacPlayer @relation(fields: [playerId], references: [id], onDelete: Cascade)
  @@unique([roundId, playerId, categoryId])
  @@index([roundId])
}

model PetitBacCorrection {
  id                String  @id @default(uuid())
  roundId           String
  correctorPlayerId String
  targetPlayerId    String
  categoryId        String
  isCorrect         Boolean
  createdAt         DateTime @default(now())
  round             PetitBacRound @relation(fields: [roundId], references: [id], onDelete: Cascade)
  @@unique([roundId, correctorPlayerId, categoryId])
}
```

No `PetitBacScore` table: per-round scores are aggregated from `PetitBacAnswer.points`, the total lives in
`PetitBacPlayer.score`. `playerToken` is deliberately absent from PostgreSQL (24 h Redis TTL, GDPR).

`@@unique([gameId, nickname])` is **decorative**: the real uniqueness rule is case- and accent-insensitive
and is enforced in application code (the same `nicknameKey` that feeds `pb:{pin}:nicknames`). The DB
constraint only blocks a byte-identical duplicate; it must never be used as the uniqueness check, and a
`P2002` on it is an application bug, not a user error.

`PetitBacRound` has no `stopPlayerId` column (v1 had one). `endReason` is `'TIMEOUT'` for every MVP round.

Categories are a fixed code list of 8 ids (`firstName`, `country`, `city`, `animal`, `dish`, `job`,
`object`, `brand`); the host picks 6 or 8 at creation. Adding categories later is a code + data change, not
a schema change.

## 3. Redis keyspace (live state, TTL 24 h, same rules as ADR 0001)

```
pb:{pin}:state          HASH  status, roundIndex, letter, usedLetters(json), deadline,
                              roundCount, roundDurationSec, categories(json), maxPlayers
pb:{pin}:players        HASH  playerId -> profile json { id, nickname, joinedAt }
pb:{pin}:scores         ZSET  playerId -> total score
pb:{pin}:connected      HASH  playerId -> '1' | '0'
pb:{pin}:nicknames      HASH  nicknameKey -> playerId
pb:{pin}:host_token     STRING
pb:{pin}:player_token:{playerId}  STRING token
pb:token:{token}        STRING { pin, playerId }        // player inverse index
pb:token:{hostToken}    STRING { pin }                  // host inverse index (v2)
pb:{pin}:answers:{round}          HASH playerId -> { categoryId: text } json
pb:{pin}:corrections:{round}      HASH correctorPlayerId -> { categoryId: boolean } json
pb:{pin}:deadline       STRING round deadline (epoch ms), PX = remaining
pb:{pin}:reopen_deadline:{round}  STRING epoch ms, PX = remaining (v2, 60 s window)
```

Every state transition goes through a Lua compare-and-set (as in `GameRedisService`), so a double
`pb:start`, double round close or double score application is impossible. Cleanup deletes every key of the
game in one pipelined call.

## 4. Client -> Server events

Validation is strict: any extra, missing or wrongly typed field → `error` `VALIDATION_ERROR`, event not
processed.

| Event | `data` | Rules |
|---|---|---|
| `pb:create` | `{ nickname: string, roundCount: number, roundDurationSec: number, maxPlayers: number, categories: string[] }` | Anonymous or authenticated. `roundCount` optional, default 26 (every letter of the alphabet), range 1..26, `roundDurationSec` 60..90, `maxPlayers` 2..8, `categories` 6 or 8 known ids. Creates the game in `LOBBY`; the creator is host and player. The reply `pb:created` is the only frame that carries `hostToken`. |
| `pb:join` | `{ pin: string, nickname: string }` | `nickname` trimmed 1-20 chars, no control chars, unique per game (case/accent-insensitive) else `NICKNAME_TAKEN`. Status `LOBBY` else `GAME_ALREADY_STARTED`. Count < `maxPlayers` else `ROOM_FULL`. |
| `pb:reconnect` | `{ playerToken: string }` | Any status. Never creates a player. Replies with the full snapshot (section 6). |
| `pb:host_reconnect` | `{ hostToken: string }` | **v2.** Resolves the game through `pb:token:{hostToken}`. Never creates a game. Replies with the full snapshot, exactly like `pb:reconnect`; the host controls (`pb:next_round`) work again on the same socket. Unknown or expired token → `HOST_UNAUTHORIZED`. |
| `pb:start` | `{ pin: string, hostToken: string }` | Status `LOBBY` else `INVALID_STATE`. At least 2 players else `NOT_ENOUGH_PLAYERS`. Draws the first letter and starts round 0. |
| `pb:submit_answers` | `{ pin: string, roundIndex: number, answers: Record<string, string> }` | Socket bound to the player. Status `ROUND_ACTIVE` and `roundIndex` current else `INVALID_ROUND`. One submission per player per round, atomic (`HSETNX`) else `ALREADY_SUBMITTED`. Each value trimmed, max 40 chars. Missing categories are accepted as empty. |
| `pb:correction` | `{ pin: string, roundIndex: number, corrections: Array<{ categoryId: string, isCorrect: boolean }> }` | Only during `VALIDATION`, only for the assigned copy, one submission else `ALREADY_SUBMITTED`. Every category of the copy must be present exactly once. |
| `pb:next_round` | `{ pin: string, hostToken: string }` | Status `ROUND_RESULT` else `INVALID_STATE`. Skips the auto-advance. |
| `pb:leave` | `{ pin: string }` | Marks the player disconnected/left; the game continues. |

There is no `pb:stop_request` in v2. A client that sends it gets `VALIDATION_ERROR` (unknown event).

## 5. Server -> Client events

| Event | Target | `data` |
|---|---|---|
| `pb:created` | host socket | `{ pin, hostToken, status, settings }` — the only frame with `hostToken` |
| `pb:joined` | joining socket (also on reconnect) | `{ playerId, playerToken, pin, nickname, players }` |
| `pb:state` | unicast snapshot | `{ status, roundIndex, roundCount, letter, categories, deadline, serverTime, players }` — all fields always present, **no `hostToken`** |
| `pb:lobby` | broadcast | `{ pin, settings, players }` |
| `pb:round_started` | broadcast (and in snapshots) | `{ roundIndex, roundCount, letter, categories, durationSec, roundStartTime, serverTime }` |
| `pb:round_closed` | broadcast | `{ roundIndex, endReason: 'TIMEOUT' }` — answers are frozen from this message |
| `pb:validation_assigned` | each player with an eligible copy | `{ roundIndex, copy: Array<{ categoryId, answer }>, deadline }` — never contains a nickname, never the player's own copy, **not sent to a corrector whose target copy was invalidated** (section 7) |
| `pb:validation_progress` | broadcast | `{ roundIndex, correctedCount, totalPlayers }` |
| `pb:round_result` | broadcast (and in snapshots) | `{ roundIndex, letter, lines: Array<{ playerId, nickname, total, points, invalidated: boolean, answers: Array<{ categoryId, text, isCorrect, points, isDuplicate }> }>, leaderboard }` |
| `pb:game_finished` | broadcast (and in snapshots) | `{ podium, finalLeaderboard }` |
| `error` | requesting socket | `{ code, message }` |

Ordering: on a **single socket** the server guarantees the order of the frames it sends, so
`pb:round_closed` always arrives before `pb:validation_assigned`, and a broadcast always arrives in
emission order. Clients MUST NOT depend on the relative order of frames received on **two different
sockets** (e.g. the host's socket vs the player's socket), nor on receiving `pb:lobby` for themselves.
Handlers are idempotent (upsert by `playerId`). Client chronometer:
`remaining = max(0, deadline - (Date.now() + (serverTime - Date.now())))`.

## 6. Round lifecycle (server state machine)

```
LOBBY --pb:start--> ROUND_ACTIVE --timeout--> ROUND_CLOSED --(answers frozen)--> VALIDATION
VALIDATION --all corrections or 20s timeout--> ROUND_RESULT --8s or pb:next_round--> ROUND_ACTIVE | FINISHED
```

- **Letter draw**: server-side, uniform among the 26 letters, never repeated inside a game
  (`usedLetters` in Redis + `PetitBacGame.usedLetters`). The MVP draws 26 rounds, i.e. every letter of the
  alphabet exactly once; `LETTERS_EXHAUSTED` is the guard for a `roundCount` of 26 reached one round too
  far, and for any future variant that would ask for more.
- **Chrono**: `deadline = roundStartTime + roundDurationSec * 1000`, stored in Redis. The server closes the
  round on its own timer; the client countdown is display only.
- **Round end (v2)**: the only end trigger is the chronometer. When the deadline expires the server
  broadcasts `pb:round_closed { endReason: 'TIMEOUT' }` and moves to `ROUND_CLOSED`. There is no stop
  candidate, no `pb:stop_available`, no early end, and no client message that can close a round. A player
  who fills every category simply waits for the chronometer.
- **Freeze**: after `ROUND_CLOSED` no answer write is accepted (`INVALID_STATE`), which is what guarantees
  "no modification after the end of the round".
- **Submit-then-disconnect (v2)**: a player who submitted and whose socket is closed at `ROUND_CLOSED`
  enters a **60 s** reconnect window (`pb:{pin}:reopen_deadline:{round}`). If they send `pb:reconnect`
  (or `pb:host_reconnect` for the host) before the deadline, nothing changes. If the deadline expires
  first, their copy is **invalidated**: every answer of that player for the round keeps its text with
  `isCorrect = false`, `points = 0`, `isDuplicate = false`, and the round result line carries
  `invalidated: true`. The player scores 0 for the round. A player who never submitted is not concerned by
  this rule (they simply have empty answers).
- **Scoring** (section 4.7 of `play-context.md`), applied once, server-side, in one transaction:
  correct + unique = 10, correct + identical to another player = 5, incorrect = 0, empty = 0.
  Duplicates are computed **after** correction, on the answers whose final verdict is `isCorrect = true`
  only: two players with the same text both marked incorrect score 0 and are **not** duplicates. The
  retained set is then normalized (NFD, diacritics stripped, lower-cased, trimmed, inner whitespace
  collapsed) so that "Abidjan" / "abidjan " / "ABIDJAN" are one answer. `isCorrect = null` (unreviewed
  after timeout) is **valid** and counts as correct for scoring, but is displayed as "non corrigé" on the
  results screen.
- **Auto-advance**: `ROUND_RESULT` lasts 8 s (a visible countdown), then the server starts the next round
  or the podium. The host may skip with `pb:next_round`.

## 7. Peer validation

- With N players, player *i* corrects player *i+1* (cyclic order by `joinedAt`, then `id`). This is a
  derangement for N >= 2, so nobody ever sees their own copy; the MVP requires 2 players minimum.
- The copy sent is anonymized: categories + raw answers only, no nickname, no score, no avatar.
- The validator marks each category correct/incorrect. There is no "I don't know" button: not answering
  within 20 s means every category of the copy is deemed correct (owner decision).
- **Eligible set (v2)**: the cyclic assignment is computed on the players whose copy is *not* invalidated
  (section 6). A corrector whose target was invalidated receives **no** `pb:validation_assigned` and does
  not correct anyone this round; their own copy is still corrected by the previous player of the cycle.
  If the eligible set has fewer than 2 players, no assignment is made at all and the **round is void**:
  every player scores 0 for the round (invalidated players included), no copy is deemed valid, and the game
  continues to the next round. This closes the "disconnect to gift the win" exploit (D-033).
- **Assignment timing (v2)**: if every player is connected at `ROUND_CLOSED`, assignments are sent
  immediately. If at least one player is in the 60 s window, the server waits for that window (or for the
  player to come back) before computing the eligible set and sending the assignments, so that a
  reconnecting player is not invalidated by a race. The 20 s validation timeout starts when the
  assignments are sent, so the two waits are never additive in the common case.
- Disputes: the host is the final arbiter, but the MVP ships no in-app arbitration UI and the server has
  no truth to contradict the peer verdict. In practice the dispute is settled verbally between players and
  the peer verdict stands. Recorded as debt D-027.
- A player who disconnects during `VALIDATION` (after the assignments were sent) keeps their assignment;
  the 20 s timeout resolves it. This is a different case from the submit-then-disconnect window above.

## 8. Reconnection

- `playerToken` is stored client-side and sent by `pb:reconnect`, which never creates a player and always
  answers with the full snapshot for the current phase (`LOBBY`, `ROUND_ACTIVE` with the original
  `deadline`, `VALIDATION` with the assigned copy, `ROUND_RESULT`, `FINISHED`).
- The host uses `pb:host_reconnect { hostToken }`, resolved through `pb:token:{hostToken}`. Losing the
  `localStorage` pin no longer loses the game: the token alone is enough to get the snapshot back. The
  host must keep `hostToken` (it is only ever returned by `pb:created`, so the client persists it and
  never expects it again).
- A player who reloads during `ROUND_ACTIVE` recovers their own submitted answers (so the UI can show
  "submitted" and block re-submission).
- `connected` is broadcast so the lobby and the results screen show presence.
- A game whose host is gone keeps running (timers are server-side); the host recovers with
  `pb:host_reconnect`.

## 9. Error codes

| Code | Emitted for | Client behaviour |
|---|---|---|
| `VALIDATION_ERROR` | any event (incl. unknown event such as `pb:stop_request`) | show message (non-fatal) |
| `GAME_NOT_FOUND` | `pb:join`, `pb:reconnect`, `pb:submit_answers`, `pb:correction`, `pb:leave` | fatal: back to `/petit-bac` |
| `HOST_UNAUTHORIZED` | `pb:start`, `pb:next_round`, `pb:host_reconnect` | fatal for the host: clear `pb_host_token_<pin>` |
| `INVALID_STATE` | any transition | non-fatal |
| `NOT_ENOUGH_PLAYERS` | `pb:start` | non-fatal (2 players minimum) |
| `ROOM_FULL` / `NICKNAME_TAKEN` / `GAME_ALREADY_STARTED` | `pb:join` | fatal for the attempt, keep the pin prefilled |
| `INVALID_TOKEN` / `PLAYER_NOT_FOUND` | `pb:reconnect` | fatal: clear the stored session |
| `ALREADY_SUBMITTED` | `pb:submit_answers`, `pb:correction` | non-fatal: mark as submitted |
| `INVALID_ROUND` | `pb:submit_answers`, `pb:correction` | non-fatal, ignore silently |
| `LETTERS_EXHAUSTED` | `pb:start`, `pb:next_round` | fatal for the game (only reachable if a 26th round is requested after all 26 letters are drawn) |
| `INTERNAL_ERROR` | any | non-fatal generic message |

`STOP_NOT_ELIGIBLE` no longer exists in v2.

## 10. REST

`GET /api/petit-bac/:pin/results` — public read of a finished game (podium, per-round scores, answers with
`isCorrect` / `isDuplicate` / `points`). Returns `404` while the game is running **and** `404` when the pin
is unknown: the two cases are deliberately indistinguishable so the endpoint does not leak the existence
of a game (`410` in v1 was semantically wrong and leaked that state). No other REST endpoint: creation,
joining and play are WS-only, like the anonymous quiz flow.

## Consequences

- The quiz mode is untouched: no nullable column, no shared gateway, no shared Redis key. T-008 / T-009 /
  T-018 / T-020 / T-021 / T-022 can land in parallel with the Petit Bac tasks.
- Two WS paths (`/game`, `/petit-bac`) must be allowed by the reverse proxy and by the PWA service worker
  (cross-origin WS is never cached, as today).
- Peer validation is a deliberate hole: a malicious player can mark everything "incorrect" and there is no
  server-side truth to contradict them. Accepted for the MVP, recorded as D-026.
- No AI corrector at MVP: the ~320 calls per game, the latency and the non-determinism are pushed to
  post-MVP (D-032). The peer pipeline must stay the only source of truth.
- The STOP rule is deferred: `PetitBacRound.endReason` keeps its column for a future `'STOP'`, and the
  "first player to finish decides" rule is post-MVP.
- Submit-then-disconnect invalidation is a new, deliberately harsh rule: a player who loses their network
  right after submitting scores 0 for the round. It closes the "submit and disappear to avoid correction"
  exploit. The 60 s window is a product compromise, not a technical necessity.
- The invalidated copy is encoded as `isCorrect = false` + `points = 0` + `invalidated: true` in the
  payload: no schema column is added. `isCorrect = null` keeps a single meaning (unreviewed after the 20 s
  timeout = deemed valid), so the results screen and the REST reader tell the two cases apart from
  `isCorrect` alone; the `invalidated` flag on WS is a convenience.
- GDPR: the 90-day purge of Petit Bac data (nicknames, games, rounds, answers, corrections) is **deferred**
  after the MVP (D-031): no task implements it and the owner accepted the report explicitly. The 24 h
  Redis TTL is not a retention policy.
- "Pass the phone" is not covered in remote play (D-028).
- The 20 s validation timeout is wall-clock: a game with 8 players adds ~20 s per round in the worst case
  (D-030), plus up to 60 s when a player disconnects at round end.
- Two player tables (`RoomParticipant` / `PetitBacPlayer`) is the price of not touching the quiz mode
  (D-029).

## Revisit when

- A server-side dictionary or an LLM arbitration is affordable (kills D-026 and D-032).
- The STOP rule is wanted back (needs `pb:stop_available` / `pb:stop_request`, `stopPlayerId`,
  `STOP_NOT_ELIGIBLE` and a second `endReason`).
- The 90-day purge is required at launch (D-031).
- "Pass the phone" local mode is requested (needs a shared-device session, not a `playerToken`).
- The two player tables become a maintenance problem (then unify `Room` / `PetitBacGame` behind a `mode`).
- Multi-instance hosting is needed (Redis pub/sub + timers, same as D-003).