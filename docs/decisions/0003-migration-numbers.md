# 0003: Migration numbers 0006 to 0009, Phase 3 from 0010

- **id:** 0003
- **date:** 2026-12-13
- **role:** Coordinator
- **type:** decision
- **size:** small
- **status:** accepted

## Context

Several pull requests add migrations at the same time. `migrationOrder` in `packages/db/src/local.ts` refuses a gap or a repeated number, so two branches choosing their own numbers would break each other, and a branch whose number skips ahead fails CI until the ones before it land.

## Decision

Numbers are handed out by the Coordinator and written in the issue:

| Number | Migration | Pull request |
|---|---|---|
| 0006 | table sessions and tabs | #77 |
| 0007 | save match and game rows | #79 |
| 0008 | tournaments grants (read-only for anon and authenticated) | #76 |
| 0009 | team sign-ups | #80 |

Phase 3 tickets not yet started take 0010 and up, in the order the Coordinator assigns. A branch merges only after every lower number is on `dev`; until then its db, api and mcp tests stop at the migration-order check, which is expected and noted in the pull request.

## Alternatives

- Timestamps instead of numbers: would allow parallel work but changes `migrationOrder` and every existing file name; not worth it mid-phase.
- Letting each branch pick: the cause of the collisions this prevents.

## Consequences

Merges into `dev` follow the number order for migration pull requests. Staging must apply them in the same order.

## Links

- #76, #77, #79, #80; AGENTS.md "Phases keep going on dev"
