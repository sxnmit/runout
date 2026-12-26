# 0005: Team sign-up requests live in their own table

- **id:** 0005
- **date:** 2026-12-13
- **role:** Engineer
- **type:** decision
- **size:** medium
- **status:** proposed (accepted when #80 merges into `dev`; #80's own Decisions section is the detailed list)

## Context

Team events needed self sign-up (#80, see 0004). The director's device is the source of truth: the event lives as JSON the director's phone saves with revisions. A public form writing into that JSON would race the director's saves and let anonymous input touch the director's data. #80's first version was reviewed and changed (a declined captain was locked out, Decline had no undo, the server accepted teams the director could never add); this record follows #80 as of its head 158556b.

## Decision

- Requests go in their own table, `team_requests` (with `team_signup_settings` for open/closed), added by migration 0009 (renumbered to 0226 on Dec 24, [0039](0039-team-signups-on-dev.md)). Both are closed to anon and authenticated and reachable only through `security definer` functions. Public writes never touch the director's synced event JSON.
- The director adds a request to the event with the existing `addTeam`, so it lands as a team waiting on its deposit. A request must list the full team size, because `addTeam` refuses a short roster.
- A request's status moves only new to added, new to declined, and declined back to new; the same status again is no change, so a double tap or a second device is harmless. Added can't be undone from the request list (the team is withdrawn in the Teams tab instead), so the two lists never disagree.
- Decline asks first, and declined requests can be restored. A restore keeps the request's original place in line.
- A captain phone whose request is waiting or added gets "Already registered" and adds no row. After a decline the same phone can ask again; the new request replaces the declined one at the back of the line.
- A team name or player already taken is refused: the board's teams, other waiting requests, and added requests the director hasn't saved yet all hold their name and players. The server's refusal names the other team ("Ann lee is already on Cue Crew.").
- Names are stored with extra spaces collapsed and compared without case; control characters and text-reordering marks are refused rather than stripped.
- Limits: 200 open (waiting or added) requests per event, 1000 rows in all; declined requests don't count toward the 200.

## Alternatives

- Writing teams straight into the event JSON: conflicts with the director's revisioned saves and exposes private data to a public path.
- Allowing short rosters: needs `addTeam` and the bracket rules to handle missing players; deferred.
- Keeping a declined captain locked out ("Already registered" for good): no way back from a mis-tap; replaced by restore and re-asking.

## Consequences

A team that hasn't found its last player can't register yet. Someone typing a declined captain's phone can replace that declined request (the same property 0002's single-player sign-up has for withdrawn players; real phone ownership is #81/#88). A captain can't withdraw or edit their own request yet (#81, #88), the MCP server has no team sign-up tools (#96), public sign-up has no rate limiting (#107), and the director isn't warned when a size or SL-cap change strands waiting requests (#108).

## Links

- #80, migration `0009_team_signups.sql`, `packages/domain/src/team-signup.ts`, follow-ups #81, #88, #96, #107, #108
