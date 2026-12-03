---
id: T-033
title: Petit Bac frontend - entry point, create/join and lobby
status: todo
owner: fullstack-devops
author_of_code:
priority: P1
size: M
---

## Context
ADR 0002 sections 4-5 define the `pb:*` protocol. The mode needs an entry point from the main page,
a create form (rounds, duration, player count, categories), a join-by-code form and a real-time
lobby. Mobile first: the target audience plays on a phone browser.

## User story
As a player, I want to reach the Petit Bac mode from the home page, create a room with my rules or
join one with a code, and see who is in the lobby, so that we can start together.

## Acceptance criteria
- [ ] Given the home page, when the user opens it, a "Petit Bac" entry point is visible and links to
      `/petit-bac`.
- [ ] Given `/petit-bac`, when it loads, the user can create a game (nickname, number of rounds
      default 26, range 1..26, duration 60..90 s, players 2..8, 6 or 8 categories) or join with a pin, and the rules
      of the mode are accessible before the first game.
- [ ] Given the create form, when the payload is invalid, the form shows a French field-level error
      and does not open the socket.
- [ ] Given a created game, when the host lands on `/petit-bac/[pin]`, the lobby shows the pin (with
      a copy button), the settings, the player list in arrival order and a "Démarrer" button visible
      only to the host.
- [ ] Given a joined game, when the player lands on the same URL, the lobby shows the same settings
      and players, no "Démarrer" button, and the player's own nickname highlighted.
- [ ] Given a new player joins, when `pb:lobby` arrives, the list updates in real time without a
      reload.
- [ ] Given the host clicks "Démarrer" with fewer than 2 players, when the server answers
      `NOT_ENOUGH_PLAYERS`, a French inline message is shown and the button stays enabled.
- [ ] Given a fatal error (`GAME_NOT_FOUND`, `HOST_UNAUTHORIZED`, `INVALID_TOKEN`), when it is
      received, the stored token is cleared and the user is redirected to `/petit-bac` with a
      message.
- [ ] Given a 320 px viewport, when the lobby is displayed, there is no horizontal scroll and every
      touch target is at least 44 px.

## Out of scope
- The round screen (T-034), validation (T-035), results (T-036).
- A public matchmaking or a game list.
- Reconnection UX beyond the token storage handled in T-037.
- Any change to the existing quiz pages or to the `/game` flow.

## Technical notes
- New routes `fastquizz-frontend/src/routes/petit-bac/+page.svelte` and
  `.../petit-bac/[pin]/+page.svelte`; new store `$lib/stores/petit-bac.ts` built on the existing
  `$lib/utils/websocket.ts` manager (same reconnect and clock helpers as `$lib/stores/game.ts`).
- Tokens: `pb_host_token_<pin>` and `pb_player_token` in `localStorage`, never in the URL.
- Reuse the Tailwind tokens of T-025 (`answer-tile`, `btn-icon`, safe-area utilities); no new
  dependency.
- Keep the store under 400 lines: split the snapshot builders into
  `$lib/stores/petit-bac-snapshot.ts` in the same task if needed.

## Implementation log
(filled by fullstack-devops)

## Review
(filled by tech-lead-po)

## QA report
(filled by fullstack-qa)