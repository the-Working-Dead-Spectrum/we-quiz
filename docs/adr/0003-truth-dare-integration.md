# 0003 — Truth or Dare (Action ou Vérité) integration (v1)
Status: accepted
Date: 2026-12-04

## Context

FastQuiz adds a third mode, **Action ou Vérité** (docs/truth-dare.md). Turn-based, 2-8 players, mobile
first, on the existing stack (NestJS + Prisma + PostgreSQL + Redis Upstash + native `ws`; SvelteKit +
Tailwind).

Constraints (identical to ADR 0001 / 0002):

- Not an independent app: same backend, same room/player mechanisms, same WS transport, same
  host/player token model.
- The server is the sole authority: it designates the active player, draws the challenges, owns the turn
  chronometer and advances the turn. The browser never draws, never picks the next player, never sees the
  upcoming deck.
- Redis holds live state; PostgreSQL holds durable results.
- Reconnection must work (mobile network loss is the common case).
- The quiz and Petit Bac modes must not regress.

Owner decisions (docs/truth-dare.md, not up for debate):

- Content is a **predefined, moderated bank in code** — no AI generation at play time (section 4).
- The draw is **server-side only**, without repetition inside a game until the bank is exhausted, avoiding
  (as much as possible) consecutive same-category challenges (section 5).
- Each player has **jokers** (configurable count) to pass a challenge, once per joker (section 8).
- A turn is validated once; the server checks the active player and the turn state (section 7).

## Options considered

**Persistence**

1. Reuse `Room`/`GameSession` with a `mode` column — rejected: nullable ripples through code still in QA
   (same rationale as ADR 0002).
2. **Dedicated Redis-only live state for the MVP, no Prisma migration** — chosen. A turn has no durable
   result the success criteria require (no score, no classement); the 24 h Redis TTL is enough to play and
   reconnect. Avoids touching the remote dev DB (D-024). Durable persistence is deferred (D-034).

**Transport**

1. Reuse `/game` with a `td:` namespace — rejected: `game.gateway.ts` is large and owned by open tasks.
2. **A second gateway `TruthDareGateway` on `path: '/truth-dare'`** — chosen (same as Petit Bac): the modes
   cannot break each other, independent timers.

**Turn end**

1. Client-side "next" — rejected: the server must be the authority.
2. **Server-side turn chronometer + explicit `td:complete` / `td:pass`** — chosen. The turn auto-completes
   when its chronometer expires (a disconnected / idle active player never blocks the game), or the active
   player closes it with `td:complete` (done) or `td:pass` (joker).

## Decision

Options 2 / 2 / 2. The protocol below is normative. Neither implementer edits this file; ambiguities are
escalated to `tech-lead-po`, who issues a new version.

---

## 1. Transport and identifiers

- Server: `@nestjs/platform-ws` `WsAdapter`, gateway option `path: '/truth-dare'`. No namespace.
- Every frame is one UTF-8 JSON text message: `{ "event": string, "data": object }`.
- `pin`: `^[A-Z0-9]{6,8}$` from the existing `GameIdentifierService`, unique per `TruthDareGame` (Redis).
- `hostToken` / `playerToken`: UUID v4, server-generated, stored in Redis only, never in a URL, never
  logged. Client stores them in `localStorage` (`td_host_token_<pin>`, `td_player_token`).
- `hostToken` is returned **once**, in `td:created` only.
- Units: `turnDurationSec` in seconds, every other duration in ms, timestamps are server epoch ms.
- Origin check and `VALIDATION_ERROR` behaviour are identical to ADR 0001 section 1.

## 2. Live state (Redis, TTL 24 h)

```
td:{pin}:state     HASH status, turnIndex, turnCount, activePlayerId, turnPhase, deadline,
                        minPlayers, maxPlayers, turnDurationSec, maxIntensity, categories(json), jokersPerPlayer
td:{pin}:players   HASH playerId -> profile json { id, nickname, joinedAt }
td:{pin}:connected HASH playerId -> '1' | '0'
td:{pin}:nicknames HASH nicknameKey -> playerId
td:{pin}:jokers    HASH playerId -> remaining jokers
td:{pin}:host_token        STRING
td:{pin}:player_token:{id} STRING token
td:token:{token}           STRING { pin, playerId }        // player inverse index
td:token:{hostToken}       STRING { pin, playerId }        // host inverse index
td:{pin}:deck:ACTION       LIST challenge ids (shuffled)   // server-only
td:{pin}:deck:VERITE       LIST challenge ids (shuffled)
td:{pin}:last_category     STRING
```

Status: `LOBBY`, `PLAYING`, `FINISHED`, `ABANDONED`. Turn phase: `CHOOSING`, `CHALLENGE`
(`COMPLETED` / `PASSED` / `NEXT_TURN` are transient — handled inside one transition).

Every state transition goes through a Lua compare-and-set, so a double `td:start`, double `td:choose` or
double turn advance is impossible. Cleanup deletes every key of the game in one pipelined call.

## 3. Client -> Server events

Strict validation: any extra, missing or wrongly typed field -> `error` `VALIDATION_ERROR`.

| Event | `data` | Rules |
|---|---|---|
| `td:create` | `{ nickname, minPlayers, maxPlayers, turnCount, turnDurationSec, maxIntensity, categories, jokersPerPlayer? }` | `minPlayers`/`maxPlayers` 2..8, `turnCount` 1..50, `turnDurationSec` 30..180, `maxIntensity` 1..3, `categories` 1..6 known ids, `jokersPerPlayer` 0..3 (default 1). Creator is host **and** player. Reply `td:created` is the only frame with `hostToken`. |
| `td:join` | `{ pin, nickname }` | `nickname` trimmed 1-20 chars, unique per game (case/accent-insensitive) else `NICKNAME_TAKEN`; status `LOBBY` else `GAME_ALREADY_STARTED`; count < `maxPlayers` else `ROOM_FULL`. |
| `td:reconnect` | `{ playerToken }` | Any status. Never creates a player. Replies with the full snapshot. |
| `td:host_reconnect` | `{ hostToken }` | Resolves the game through `td:token:{hostToken}`. Replies with the full snapshot. Unknown/expired -> `HOST_UNAUTHORIZED`. |
| `td:start` | `{ pin, hostToken }` | Status `LOBBY` else `INVALID_STATE`. At least `minPlayers` connected else `NOT_ENOUGH_PLAYERS`. Starts turn 0. |
| `td:choose` | `{ pin, turnIndex, choice: 'ACTION' \| 'VERITE' }` | Socket bound to the **active** player, status `PLAYING`, `turnIndex` current, phase `CHOOSING` else `NOT_YOUR_TURN` / `INVALID_STATE` / `ALREADY_ACTED`. Draws a challenge of that type. |
| `td:complete` | `{ pin, turnIndex }` | Active player, current turn. Closes the turn as `COMPLETED`. |
| `td:pass` | `{ pin, turnIndex }` | Active player, current turn. Consumes one joker else `NO_JOKER_LEFT`. Closes the turn as `PASSED`. |
| `td:stop` | `{ pin, hostToken }` | Host only. `PLAYING` or `LOBBY` -> `FINISHED`. |
| `td:leave` | `{ pin }` | Marks the player disconnected; the game continues. |

## 4. Server -> Client events

| Event | Target | `data` |
|---|---|---|
| `td:created` | host socket | `{ pin, hostToken, status, settings }` — the only frame with `hostToken` |
| `td:joined` | joining socket | `{ playerId, playerToken, pin, nickname, players }` |
| `td:state` | unicast / broadcast | `{ status, turnIndex, turnCount, activePlayerId, turnPhase, deadline, serverTime, players }` — never a token, never the deck |
| `td:lobby` | broadcast | `{ pin, settings, players }` |
| `td:turn_started` | broadcast | `{ turnIndex, turnCount, activePlayerId, phase, durationSec, turnStartTime, serverTime }` |
| `td:challenge` | broadcast | `{ turnIndex, playerId, type, content, category, intensity }` — the current challenge only |
| `td:turn_completed` | broadcast | `{ turnIndex, playerId, outcome: 'COMPLETED' \| 'PASSED' }` |
| `td:game_finished` | broadcast | `{ turnCount, players }` |
| `error` | requesting socket | `{ code, message }` |

Ordering: on a single socket the server guarantees frame order. Client chronometer:
`remaining = max(0, deadline - (Date.now() + (serverTime - Date.now())))`.

## 5. Turn lifecycle (server state machine)

```
LOBBY --td:start--> PLAYING(CHOOSING) --td:choose--> PLAYING(CHALLENGE)
CHALLENGE --td:complete/td:pass/timeout--> next turn (CHOOSING) | FINISHED
```

- **Active player**: cyclic join order, skipping disconnected players. If none is connected the game
  pauses (no timer) and resumes on a reconnect.
- **Draw**: server-side, from the per-type shuffled deck; when a type is exhausted the deck is rebuilt
  (reuse allowed). Best-effort: avoid the same category as the previous challenge.
- **Chrono**: `deadline = turnStartTime + turnDurationSec * 1000`. On expiry the turn is auto-completed
  and the game advances — a disconnected / idle active player never blocks the game.
- **Validation**: a turn is validated once (compare-and-set on `turnIndex`). The server checks the active
  player and the phase before accepting `td:choose` / `td:complete` / `td:pass`.

## 6. Disconnection

- `playerToken` is stored client-side and sent by `td:reconnect`, which never creates a player and always
  answers with the full snapshot for the current phase.
- The host uses `td:host_reconnect { hostToken }`. A game whose host is gone keeps running.
- A player who disconnects during their active turn has the turn auto-completed (skipped); the game
  continues with the next connected player.

## 7. Error codes

| Code | Emitted for |
|---|---|
| `VALIDATION_ERROR` | any event (incl. unknown event), invalid payload |
| `GAME_NOT_FOUND` | `td:join`, `td:reconnect`, `td:choose`, `td:complete`, `td:pass`, `td:leave` |
| `HOST_UNAUTHORIZED` | `td:start`, `td:stop`, `td:host_reconnect` |
| `INVALID_STATE` | any wrong transition / wrong turn |
| `NOT_ENOUGH_PLAYERS` | `td:start` |
| `ROOM_FULL` / `NICKNAME_TAKEN` / `GAME_ALREADY_STARTED` | `td:join` |
| `INVALID_TOKEN` | `td:reconnect` |
| `PLAYER_NOT_FOUND` | socket not bound |
| `NOT_YOUR_TURN` | `td:choose` / `td:complete` / `td:pass` by a non-active player |
| `ALREADY_ACTED` | `td:choose` in phase `CHALLENGE` |
| `NO_JOKER_LEFT` | `td:pass` without joker |
| `INTERNAL_ERROR` | any |

## 8. REST

None for the MVP: creation, joining and play are WS-only (like the anonymous quiz / Petit Bac flows).

## Consequences

- The quiz and Petit Bac modes are untouched (own module, own gateway path, own Redis keyspace).
- Two WS paths (`/game`, `/petit-bac`, `/truth-dare`) must be allowed by the reverse proxy.
- Redis-only for the MVP: no durable results, no 90-day purge (D-034). The 24 h TTL is not a retention
  policy.
- In-memory timers are a single-instance convenience (D-003).
- The content bank lives in code: adding challenges is a code change, not a data change.

## Revisit when

- Durable results / statistics are required (add Prisma models + migration).
- The 90-day purge is required at launch.
- User-generated challenges are wanted (needs moderation).
- Multi-instance hosting is needed (Redis pub/sub + timers, D-003).