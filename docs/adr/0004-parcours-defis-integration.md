# 0004 — Parcours des défis (board game) integration (v1)
Status: accepted
Date: 2026-12-04

## Context

FastQuiz adds a fourth mode, **Parcours des défis** (docs/parcours-defis.md): a 2D board game (40 cells,
2-4 players, turn-based, dice + events). It reuses the quiz question bank and the Action ou Vérité
challenge bank.

Constraints (identical to ADR 0001 / 0002 / 0003):

- Not an independent app: same backend, same room/player mechanisms, same WS transport, same
  host/player token model.
- The server is the sole authority: dice, moves, cell effects, next player, scores, duels, victory.
- Redis holds live state; PostgreSQL holds durable results.
- Reconnection must work; the quiz / Petit Bac / Action-Vérité modes must not regress.

The spec (docs/parcours-defis.md) is a GDD, not a transport contract. This ADR freezes the integration
decisions the GDD leaves open. Neither implementer edits this file; ambiguities are escalated to
`tech-lead-po`, who issues a new version.

## Options considered

**Player identity**

1. Reuse the spec's `userId` (accounts) — rejected: the three live modes are anonymous (pseudo + tokens),
   there is no account for a board player. Would force an auth dependency the MVP does not have.
2. **Pseudo + `hostToken` / `playerToken` (Redis-only), exactly like ADR 0002 / 0003** — chosen.

**Transport / naming**

1. Keep the GDD's `board:*` events and `{ gameId, turnId, commandId, payload }` envelope — rejected: breaks
   the `{ event, data }` envelope and the global `ValidationPipe` (`forbidNonWhitelisted`), and `board:*`
   clashes with the `pb:` / `td:` convention.
2. **Own gateway on `path: '/parcours'`, `{ event, data }` envelope, `pc:*` events** — chosen. The GDD's
   `board:x` maps 1:1 to `pc:x` (table below).

**Persistence**

1. Add the four `ChallengePath*` Prisma models now — rejected for the MVP: a migration on the remote dev DB
   (D-024) and a durable history the success criteria do not require to *play*.
2. **Redis-only live state (TTL 24 h), no Prisma migration** — chosen (same as ADR 0003). Durable results /
   history deferred (D-035).

**Host leaving**

1. Elect a new host mid-game — rejected for V1: the host token is bound at creation; reassigning it needs a
   new protocol.
2. **The game continues; host controls are simply disabled while the host is away** — chosen. A host who
   reconnects (same `hostToken`) regains control. No reassignment in V1.

## Decision

Options 2 / 2 / 2 / 2. The protocol below is normative.

---

## 1. Transport and identifiers

- Server: `@nestjs/platform-ws` `WsAdapter`, gateway option `path: '/parcours'`. No namespace.
- Every frame is one UTF-8 JSON text message: `{ "event": string, "data": object }`.
- `pin`: `^[A-Z0-9]{6,8}$` from `GameIdentifierService`, unique per game (Redis).
- `hostToken` / `playerToken`: UUID v4, Redis-only, never in a URL, never logged. Client stores them in
  `localStorage` (`pc_host_token_<pin>`, `pc_player_token`, `pc_player_pin`, `pc_player_nickname`).
- `hostToken` is returned **once**, in `pc:created` only.
- Origin check and `VALIDATION_ERROR` behaviour are identical to ADR 0001 section 1.

## 2. Live state (Redis, TTL 24 h)

```
pc:{pin}:state     HASH status, turnIndex, currentPlayerId, turnPhase, deadline,
                        settings(json), boardConfig(json), order(json), winnerId
pc:{pin}:players   HASH playerId -> profile json { id, nickname, joinedAt, position, score, powers(json), jokerUsed }
pc:{pin}:connected HASH playerId -> '1' | '0'
pc:{pin}:nicknames HASH nicknameKey -> playerId
pc:{pin}:host_token        STRING
pc:{pin}:player_token:{id} STRING token
pc:token:{token}           STRING { pin, playerId }      // player inverse index
pc:token:{hostToken}       STRING { pin, playerId }      // host inverse index
pc:{pin}:used:q            SET question ids already asked
pc:{pin}:used:d            SET challenge ids already used
pc:{pin}:cmds:{turn}       SET processed commandIds (idempotence), TTL = turn
pc:{pin}:duel:{turn}       HASH playerId -> { answer, at }  // duel answers + timestamps
```

Status: `WAITING`, `STARTING`, `IN_PROGRESS`, `FINISHED`, `CANCELLED`.
Turn phase: `TURN_START`, `POWER_SELECTION`, `DICE_ROLL`, `MOVING`, `RESOLVING`, `WAITING_FOR_ANSWER`,
`WAITING_FOR_CHALLENGE`, `WAITING_FOR_DUEL`, `TURN_END`.

Every sensitive transition goes through a Lua compare-and-set (status + turn), so a double roll, double
move or double turn end is impossible. Cleanup deletes every key of the game in one pipelined call.

## 3. Client -> Server events (`pc:*`)

Strict validation: any extra, missing or wrongly typed field -> `error` `VALIDATION_ERROR`. Every command
carries `commandId` (UUID) for idempotence; a repeated `commandId` is acknowledged and ignored.

| Event | `data` | Rules |
|---|---|---|
| `pc:create` | `{ nickname, settings }` | `settings`: maxPlayers 2..4, turnDurationSec, quizSeconds, duelSeconds, challengeSeconds, powersEnabled. Creator is host **and** player. Reply `pc:created` is the only frame with `hostToken`. |
| `pc:join` | `{ pin, nickname }` | `nickname` trimmed 1-20, unique per game (case/accent-insensitive) else `NICKNAME_TAKEN`; status `WAITING` else `GAME_ALREADY_STARTED`; count < `maxPlayers` else `ROOM_FULL`. |
| `pc:reconnect` | `{ playerToken }` | Any status. Never creates a player. Replies with the full snapshot. |
| `pc:host_reconnect` | `{ hostToken }` | Resolves the game via `pc:token:{hostToken}`. Replies with the full snapshot. |
| `pc:start` | `{ pin, hostToken }` | Status `WAITING`, at least 2 players else `NOT_ENOUGH_PLAYERS`. Shuffles the player order, starts turn 0. |
| `pc:roll` | `{ pin, turnIndex, commandId }` | Active player, phase `POWER_SELECTION` or `DICE_ROLL`. Server RNG 1..6. |
| `pc:use_power` | `{ pin, turnIndex, power: 'SHIELD' \| 'REROLL' \| 'TURBO', commandId }` | Active player, before the move, owns the power, none used yet this turn. |
| `pc:answer` | `{ pin, turnIndex, answer, commandId }` | Phase `WAITING_FOR_ANSWER` (Quiz). One answer. |
| `pc:choose_duel` | `{ pin, turnIndex, opponentId, commandId }` | Phase `RESOLVING` on a Duel cell; opponent is another active player. |
| `pc:duel_answer` | `{ pin, turnIndex, answer, commandId }` | Phase `WAITING_FOR_DUEL`; only the two duelists. |
| `pc:complete_challenge` | `{ pin, turnIndex, commandId }` | Phase `WAITING_FOR_CHALLENGE`; active player declares done. |
| `pc:pass_challenge` | `{ pin, turnIndex, commandId }` | Active player uses the joker (once per game). |
| `pc:leave` | `{ pin }` | Marks the player disconnected; the game continues. |

## 4. Server -> Client events (`pc:*`)

| Event | Target | `data` |
|---|---|---|
| `pc:created` | host socket | `{ pin, hostToken, status, settings }` — the only frame with `hostToken` |
| `pc:joined` | joining socket | `{ playerId, playerToken, pin, nickname, players }` |
| `pc:state` | unicast / broadcast | `{ status, turnIndex, currentPlayerId, turnPhase, deadline, serverTime, players, boardConfig }` — never a token, never the deck, never an upcoming question/challenge |
| `pc:lobby` | broadcast | `{ pin, settings, players }` |
| `pc:started` | broadcast | `{ order, players }` |
| `pc:turn_start` | broadcast | `{ turnIndex, currentPlayerId, phase, deadline, serverTime }` |
| `pc:dice_result` | broadcast | `{ turnIndex, playerId, result }` |
| `pc:player_moved` | broadcast | `{ turnIndex, playerId, from, to }` |
| `pc:cell_activated` | broadcast | `{ turnIndex, playerId, cell, type }` |
| `pc:question` | unicast (concerned player) | `{ turnIndex, questionId, prompt, choices }` — never the correct answer |
| `pc:challenge` | unicast (concerned player) | `{ turnIndex, type, content, category, intensity }` |
| `pc:duel_started` | unicast (both duelists) | `{ turnIndex, questionId, prompt, choices }` |
| `pc:duel_result` | broadcast | `{ turnIndex, winnerId \| null, reason }` |
| `pc:power_used` | broadcast | `{ turnIndex, playerId, power }` |
| `pc:score_updated` | broadcast | `{ playerId, score }` |
| `pc:turn_end` | broadcast | `{ turnIndex, playerId }` |
| `pc:game_finished` | broadcast | `{ winnerId, ranking, players }` |
| `error` | requesting socket | `{ code, message }` |

Ordering: on a single socket the server guarantees frame order. Client chronometer:
`remaining = max(0, deadline - (Date.now() + (serverTime - Date.now())))`.

## 5. Turn lifecycle (server state machine)

```
WAITING --pc:start--> IN_PROGRESS(TURN_START) --> POWER_SELECTION --> DICE_ROLL --> MOVING
MOVING --> RESOLVING --> (WAITING_FOR_ANSWER | WAITING_FOR_DUEL | WAITING_FOR_CHALLENGE | TURN_END)
WAITING_FOR_* --> TURN_END --> TURN_START (next player) | FINISHED (winner)
```

- **Order**: shuffled once at start, fixed for the game.
- **Dice**: `crypto.randomInt(1, 7)` server-side; the client value is never accepted.
- **Move**: `newPos = min(40, pos + dice)`; only the landing cell triggers an event; crossed cells do not.
- **Victory**: reaching or exceeding 40 ends the game immediately (server), before any other effect.
- **Idempotence**: each `commandId` is applied at most once per turn (`pc:{pin}:cmds:{turn}`).
- **Timers** (server, configurable): roll 10 s, quiz 15 s, duel 15 s, challenge 30 s, duel-choice 10 s, turn
  45 s. On expiry: no answer = wrong, no challenge = passed, turn auto-ends. In-memory timers = single
  instance (D-003).

## 6. Cells and effects (summary)

Quiz (+20 & +1 cell on correct), Bonus (advance/shield/reroll/turbo), Piège (back 2 / -10 / skip / lose
power, shield may cancel), Duel (same question, 15 s, server tiebreak on answer time, +30 & +1 cell),
Défi (Action/Vérité bank, 30 s, joker to pass, +20), Mystère (predefined compatible card), Repos (nothing).
Full rules: docs/parcours-defis.md sections 6-9. The board layout (40 cells, types, x/y) is **data in
code** (`parcours-board.ts`); x/y are display-only, movement is by cell number.

## 7. Content reuse

- **Quiz questions**: drawn server-side from the existing question bank, filtered by the room settings,
  without repetition inside a game (`pc:{pin}:used:q`); the correct answer is never sent before validation.
- **Challenges**: drawn from the Action ou Vérité bank (`truth-dare-content.ts`), filtered by type /
  category / intensity, without repetition (`pc:{pin}:used:d`).
- When a bank is exhausted it is rebuilt (reuse allowed), avoiding the last used items.

## 8. Error codes

`VALIDATION_ERROR`, `GAME_NOT_FOUND`, `HOST_UNAUTHORIZED`, `INVALID_STATE`, `NOT_ENOUGH_PLAYERS`,
`ROOM_FULL`, `NICKNAME_TAKEN`, `GAME_ALREADY_STARTED`, `INVALID_TOKEN`, `PLAYER_NOT_FOUND`,
`NOT_YOUR_TURN`, `ALREADY_ACTED`, `NO_JOKER_LEFT`, `NO_POWER`, `INVALID_COMMAND`, `INTERNAL_ERROR`.

## 9. REST

None for the MVP: creation, joining and play are WS-only (like the other anonymous modes).

## 10. MVP slicing (delivery order)

1. **Phase 1** — room, lobby, start, order, static SVG board, pions, `pc:state` sync.
2. **Phase 2** — dice, move, landing cell, turn validation, timers, victory.
3. **Phase 3** — Quiz, Repos (simplest cells), then Bonus, Piège.
4. **Phase 4** — Mystère, Défi (reuse Action/Vérité).
5. **Phase 5** — Duel (needs answer timestamps).
6. **Phase 6** — Powers (SHIELD/REROLL/TURBO), animations, journal, responsive polish, tests.

Each phase is a vertical slice that must build and pass tests before the next.

## Consequences

- The three existing modes are untouched (own module, own gateway path `/parcours`, own Redis keyspace
  `pc:*`).
- A fourth WS path (`/game`, `/petit-bac`, `/truth-dare`, `/parcours`) must be allowed by the reverse proxy.
- Redis-only for the MVP: no durable history, no 90-day purge (D-035). The 24 h TTL is not a retention
  policy.
- In-memory timers are a single-instance convenience (D-003).
- No host reassignment in V1: the game continues without host controls if the host is away.
- The GDD's `board:*` / `ChallengePath*` names are superseded by `pc:*` / Redis-only for the MVP.

## Revisit when

- Durable history / statistics are required (add Prisma models + migration).
- The 90-day purge is required at launch.
- Multi-instance hosting is needed (Redis pub/sub + timers, D-003).
- Host reassignment or in-game auth is wanted.
- Multiple boards / branches are wanted (V2).