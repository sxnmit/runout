# 0005: Team sign-up requests live in their own table

- **id:** 0005
- **date:** 2026-12-13
- **role:** Engineer
- **type:** decision
- **status:** accepted

## Context

Team events needed self sign-up (#80, see 0004). The director's device is the source of truth: the event lives as JSON the director's phone saves with revisions. A public form writing into that JSON would race the director's saves and let anonymous input touch the director's data.

## Decision

- Requests go in their own table, `team_requests` (with `team_signup_settings` for open/closed), added by migration 0009. Both are closed to anon and authenticated and reachable only through `security definer` functions.
- The director adds a request to the event with the existing `addTeam`, so it lands as a team waiting on its deposit. Public writes never touch the director's synced event JSON.
- A request must list the full team size, because `addTeam` refuses a short roster.
- A captain phone that already asked returns "Already registered" and adds no row, the same rule single-player sign-up uses (never saying how an earlier request went).

## Alternatives

- Writing teams straight into the event JSON: conflicts with the director's revisioned saves and exposes private data to a public path.
- Allowing short rosters: needs `addTeam` and the bracket rules to handle missing players; deferred.

## Consequences

A team that hasn't found its last player can't register yet. A declined captain still sees "Already registered" and must contact the host. The MCP server has no team sign-up tools yet. These are follow-ups, not part of #80.

## Links

- #80, migration `0009_team_signups.sql`, `packages/domain/src/team-signup.ts`
