---
id: T-038
title: Petit Bac - automated tests (rules, Redis scripts, WS protocol)
status: todo
owner: fullstack-qa
author_of_code:
priority: P2
size: M
---

## Context
The mode has a server-authority contract (ADR 0002) and a scoring rule that is easy to get wrong.
The backend harness of T-011 (`fastquizz_test` DB + `ioredis-mock`, no Docker) is the right place.
This task is written by QA and reviewed by tech-lead-po; the author of the code is fullstack-qa.
Per the separation rule, the acceptance review (QA report) is filled by **fullstack-devops**, who did not
write the code.

## User story
As a tech lead, I want an automated test suite that proves the round lifecycle, the no-repeat
letter, the freeze after the round and the barème, so that a regression is caught before a human
plays a 26-round game.

## Acceptance criteria
- [ ] Given `petit-bac-rules.ts`, when the unit tests run, they cover: the 26-letter draw without
      repetition, the normalization (accents, case, spaces), the barème (10 / 5 / 0 / 0) and the
      cyclic assignment for N = 2 and N = 8 (nobody gets their own copy).
- [ ] Given the Redis layer (T-028), when the tests run with `ioredis-mock`, every Lua script's
      failure branch is covered: `ALREADY_SUBMITTED`, `INVALID_ROUND`, double round close,
      `GAME_NOT_FOUND`.
- [ ] Given the gateway (T-029, T-030, T-031), when the WS integration tests run, a full 2-round
      game is played end to end: create, join, start, submit, correction, round result, podium (no
      STOP: the round ends on the chronometer only).
- [ ] Given a client that submits twice or submits after the round is closed, when the test runs,
      the second write is rejected and the stored answers are unchanged.
- [ ] Given a client that never corrects, when the 20 s timeout is simulated (fake timers), the
      round result is computed with the copy deemed valid.
- [ ] Given an invalidated copy (submit-then-disconnect past the 60 s window), when the result is
      computed, its answers carry `isCorrect = false`, `points = 0`, `isDuplicate = false` and the
      round line has `invalidated: true` (D1).
- [ ] Given an eligible set with fewer than 2 players at the end of the 60 s window, when the round
      resolves, the round is null: every player scores 0 (including invalidated ones), no
      `pb:validation_assigned` is sent and the game continues (D2).
- [ ] Given the scoring, when two players give the same correct answer, both score 5 and the round
      total is the sum of the per-category points.
- [ ] Given the test suite, when it runs, it does not touch the dev database (dedicated test DB,
      `DATABASE_URL_TEST`) and passes.

## Out of scope
- Playwright E2E on a real browser (would be a separate task, after T-014 lands).
- Load / soak testing.
- Testing the quiz mode (T-012 covers it).

## Technical notes
- Follow the existing specs (`game-rules.spec.ts`, `game-redis.lua.spec.ts`,
  `game.gateway.spec.ts`) for style and helpers.
- Use `jest.useFakeTimers()` for the chronometer and the 20 s validation timeout; never `sleep`.
- The tests must not require a running Redis or PostgreSQL instance.
- If a test reveals a protocol ambiguity, stop and escalate to `tech-lead-po` (ADR 0002 is amended,
  not the test).

## Implementation log
(filled by fullstack-qa)

## Review
(filled by tech-lead-po)

## QA report
(filled by fullstack-devops — author of the code is fullstack-qa)