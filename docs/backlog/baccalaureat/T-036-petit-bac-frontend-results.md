---
id: T-036
title: Petit Bac frontend - round results, podium and final ranking
status: todo
owner: fullstack-devops
author_of_code:
priority: P1
size: M
---

## Context
`play-context.md` sections 4.8 and 9 require a results screen with the final ranking, the total and
per-round scores, the answers and their status (accepted / rejected / duplicated), and ex-aequo
handling. The data comes from `pb:round_result` and `pb:game_finished` (ADR 0002 section 5), or from
`GET /api/petit-bac/:pin/results` (T-032) when the game is over.

## User story
As a player, I want to see the ranking, my points per round and which of my answers were accepted,
duplicated or rejected, so that I understand the score and want to play again.

## Acceptance criteria
- [ ] Given `pb:round_result`, when it is received, the screen shows the round letter, the
      leaderboard and, for each player, the per-category answers with their status (correct,
      duplicate, incorrect, empty, non corrigé) and the points earned.
- [ ] Given the auto-advance countdown, when `ROUND_RESULT` is displayed, an 8 s countdown is shown
      and the next round starts without a click.
- [ ] Given `pb:game_finished`, when it is received, the podium (top 3) and the full ranking are
      displayed, with ex-aequo players shown as tied on the same rank.
- [ ] Given a game that is already finished, when the player opens `/petit-bac/[pin]`, the results
      are fetched from `GET /api/petit-bac/:pin/results` and rendered identically.
- [ ] Given a tie on points, when the ranking is rendered, both players appear with the same rank
      and the next rank is not reused.
- [ ] Given the results screen, when the player reloads, the screen is rebuilt from the server
      payload (no local-only state).
- [ ] Given a 320 px viewport, when the results are displayed, the answer table is readable without
      horizontal scroll (cards, not a wide table).

## Out of scope
- Statistics, personal records, sharing a result card.
- A "rejouer" button that creates a new game with the same settings (post-MVP).
- The arbitration of a disputed answer (debt D-027).

## Technical notes
- The "non corrigé" status comes from `isCorrect: null` in the payload; it must not be rendered as
  "incorrect".
- `isDuplicate` is computed server-side (ADR 0002 section 6); the client only displays it.
- The per-round points are aggregated from the answers by the server; the client never recomputes a
  score.
- Reuse the Tailwind tokens of T-025; no new dependency.

## Implementation log
(filled by fullstack-devops)

## Review
(filled by tech-lead-po)

## QA report
(filled by fullstack-qa)