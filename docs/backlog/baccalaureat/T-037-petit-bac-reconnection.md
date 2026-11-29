---
id: T-037
title: Petit Bac - reconnection and presence hardening
status: todo
owner: fullstack-devops
author_of_code:
priority: P1
size: S
---

## Context
ADR 0002 section 8: a player must be able to lose the network (the common case on a phone) and come
back into the exact same phase, with their answers and their validation assignment. The quiz mode
already has the pattern (`player:reconnect` + `player:state_sync`); the Petit Bac mode must reach
the same level of completeness for every phase.

## User story
As a player, I want to close my browser or lose the network for a minute and come back without
losing my round or being counted as a new player, so that a bad connection does not ruin the game.

## Acceptance criteria
- [ ] Given a player who reloads during `LOBBY`, when `pb:reconnect` is handled, the snapshot
      contains the settings, the player list and the player's own `playerToken`; no duplicate player
      is created and no `NICKNAME_TAKEN` is raised on their own nickname.
- [ ] Given a player who reloads during `ROUND_ACTIVE`, when the snapshot arrives, the screen shows
      the letter, the remaining time computed from the original `deadline`, the categories and their
      already submitted answers in read-only mode.
- [ ] Given a player who reloads during `VALIDATION`, when the snapshot arrives, the assigned copy
      and the remaining validation time are restored; a player who already corrected sees the
      waiting state.
- [ ] Given a player who reloads during `ROUND_RESULT` or after the podium, when the snapshot
      arrives, the result or the final ranking is displayed without a new round being started.
- [ ] Given a socket that closes, when the server notices, `connected` is set to `0` and broadcast
      so the lobby and the results show the presence; the round timers keep running.
- [ ] Given a host who loses the network, when they come back with `pb:host_reconnect { hostToken }`
      (resolved through the Redis index `pb:token:{hostToken}`), the host controls (`pb:next_round`)
      work again on the same socket and the game has not been interrupted.
- [ ] Given a game whose host never comes back, when the game ends, the results are still persisted
      (T-032) and readable.

## Out of scope
- Cross-device resume without a token (the token is in `localStorage`).
- A "reconnect" button that creates a new player.
- The quiz mode reconnection (covered by T-008 / T-009).

## Technical notes
- The snapshot builder is shared with T-029 (`petit-bac.snapshot.ts`): one function per phase, so
  T-037 only adds the missing fields instead of duplicating logic.
- The client keeps `pb_player_token` until a fatal error or the podium (see D-013 for the quiz
  equivalent); clear it on `pb:game_finished` to avoid a useless failed reconnect on the next visit.
- Presence is `connected` in `pb:{pin}:connected` (T-028), never inferred from the socket count.
- The host reconnects with `pb:host_reconnect { hostToken }` (not `pb:reconnect`); the token is
  resolved through `pb:token:{hostToken}` and is only ever returned by `pb:created` (ADR 0002 sections
  1, 5 and 8). Never echo `hostToken` in `pb:state`.

## Implementation log
(filled by fullstack-devops)

## Review
(filled by tech-lead-po)

## QA report
(filled by fullstack-qa)