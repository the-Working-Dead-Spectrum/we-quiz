---
id: T-034
title: Petit Bac frontend - round screen (letter, categories, chrono)
status: todo
owner: fullstack-devops
author_of_code:
priority: P1
size: M
---

## Context
The round is the core of the mode (`play-context.md` sections 4.4 and 4.5). The player fills 6 to 8
categories with words starting with the drawn letter, in any order, on a phone, with a chronometer
they cannot tamper with. The server owns the deadline (ADR 0002 section 6).

## User story
As a player, I want to type my answers quickly and comfortably on my phone and see a reliable
countdown, knowing the round always lasts the announced duration and ends only on the server's
chronometer, so that nobody can shorten or extend it from a browser.

## Acceptance criteria
- [ ] Given `pb:round_started`, when it is received, the screen shows the letter, the categories,
      the round counter and a countdown computed from `deadline` and `serverTime` (never from a
      client-side decrement alone).
- [ ] Given the round is active, when the player types, the answers are kept in local state and the
      focus moves to the next empty category; no answer is sent to the server before submission.
- [ ] Given the player submits, when `pb:submit_answers` is accepted, the form is locked
      ("Réponses envoyées") and cannot be edited.
- [ ] Given the player is the first to fill every category, when the chronometer has not expired,
      nothing happens: no STOP button is shown, no early close is triggered and the round still ends
      on the server's deadline (the STOP rule is removed from the MVP, ADR 0002 section 6).
- [ ] Given `ALREADY_SUBMITTED` or `INVALID_STATE` after a reload, when they are received, the form
      is shown as already submitted (answers read-only) instead of an empty form.
- [ ] Given `pb:round_closed`, when it is received, the form freezes immediately and the screen
      shows a "Tour terminé" panel while the validation phase is prepared.
- [ ] Given the countdown reaches 0, when it happens, the client stops the chronometer and waits for
      the server (it never decides the round is over by itself).
- [ ] Given a 320 px viewport, when the round screen is displayed, every category input is full
      width, the text is at least 16 px (no iOS zoom) and there is no horizontal scroll.

## Out of scope
- The validation screen (T-035) and the results (T-036).
- Offline play, draft saving in `localStorage`, or resuming an unsent round.
- A per-category timer or a "pass" button.

## Technical notes
- Reuse the clock helper of `$lib/stores/game.ts` (`createQuestionClock` equivalent) with
  `deadline` + `serverTime` offset.
- The answers payload is `Record<categoryId, string>`; trim and cap at 40 chars client-side, the
  server re-validates.
- No STOP button and no `pb:stop_request`: the round ends only on the server chronometer
  (`pb:round_closed`), never on a client message.
- No new dependency; `svelte-check` must stay at 0 new error.

## Implementation log
(filled by fullstack-devops)

## Review
(filled by tech-lead-po)

## QA report
(filled by fullstack-qa)