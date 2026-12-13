---
name: Feature
about: A feature or change, written by the PM with the full user journey (docs/process/workflow.md)
labels: []
---

## Why

<!-- The problem, in the words of the people who have it (a director, a player, Sunny). -->

## User journey

<!-- One section per actor, from docs/process/journey-template.md: player, captain, director, public viewer, venue staff.
     Every verb (create, view, edit, cancel, undo, delete), permissions, states (empty, offline, full/closed/started, error, success),
     edge cases, notifications, and what happens to related data. -->

## Acceptance criteria

<!-- Numbered, each one testable. Include the unhappy paths. -->
1.

## Test plan

<!-- For each criterion: which layer covers it (docs/process/qa-strategy.md), and whether it needs UI QA, Backend QA or both. -->

| Criterion | Unit | PGlite | API/MCP | E2E | Walk-through | Load/race |
|---|---|---|---|---|---|---|
| 1 | | | | | | |

## Out of scope

<!-- What this deliberately doesn't do, each with its follow-up issue (label gap:scheduled). "Nothing" if nothing. -->

## Technical notes

<!-- Migration number if any (from the Coordinator, docs/decisions/0003-migration-numbers.md), packages touched, risks, money or public text (sunny-review). -->

## Issue review

<!-- The Reviewer comments "Issue review: approved" or "Issue review: changes requested" before this gets agent-ready. -->
