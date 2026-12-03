---
id: T-035
title: Petit Bac frontend - validation screen (anonymized copy)
status: todo
owner: fullstack-devops
author_of_code:
priority: P1
size: M
---

## Context
ADR 0002 section 7: each player corrects one anonymized copy of another player within 20 s. The
screen must make the task obvious in a few seconds, on a phone, without ever revealing who wrote
the copy or showing the player their own answers.

## User story
As a player, I want to correct a copy quickly with a clear "correct / incorrect" toggle per
category, so that the round can move on without slowing the game down.

## Acceptance criteria
- [ ] Given `pb:validation_assigned`, when it is received, the screen shows the categories and the
      raw answers of the copy, with no nickname, no avatar, no score and no indication of the author.
- [ ] Given the assigned copy, when the player has answered nothing for a category, the category is
      displayed as empty (not as an error) and can still be marked.
- [ ] Given the screen, when the player toggles a category, the local state holds
      `{ categoryId, isCorrect }` and "Valider" stays disabled until every category has a value.
- [ ] Given "Valider", when `pb:correction` is sent, the screen switches to a waiting state with the
      remaining time and the buttons are disabled.
- [ ] Given `ALREADY_SUBMITTED` on a reload, when it is received, the screen shows the waiting state
      instead of the form.
- [ ] Given the 20 s deadline, when it expires, the screen shows "Temps écoulé" and waits for
      `pb:round_result` (the server marks the copy as deemed valid).
- [ ] Given the player disconnects and reconnects during the validation, when the snapshot arrives,
      the assigned copy is displayed again with the remaining time (T-037 covers the transport).
- [ ] Given a 320 px viewport, when the screen is displayed, each category row is a full-width
      44 px minimum touch target and there is no horizontal scroll.

## Out of scope
- The round result screen (T-036).
- Any "contester" / appeal button (debt D-027).
- Showing the corrected player who validated their copy.
- The "pass the phone" local mode (debt D-028).

## Technical notes
- The copy is `Array<{ categoryId, answer }>`; the payload is rebuilt in the store in the category
  order of `pb:round_started` so the screen is stable.
- Never store the author's identity: the server does not send it, the client must not try to guess it.
- Reuse the Tailwind tokens of T-025; no new dependency.

## Implementation log
(filled by fullstack-devops)

## Review
(filled by tech-lead-po)

## QA report
(filled by fullstack-qa)