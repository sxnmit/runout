# 0015: Results export (games list, standings, summary) made on the director's device

- **id:** 0015
- **date:** 2026-12-16
- **role:** Engineer
- **type:** decision
- **size:** medium (button name and summary wording); the rest small
- **status:** proposed

## Context

Issue #257 (journey J8 in the Dec 16 journeys plan) asks for a Results panel: a games list and the standings as CSV files, and a plain-text summary to paste in a group chat. Directors want results out of the app for Fargo reporting and for their players. The brief: no server change, no migration, no new dependency.

## Decision

- **Button name, medium (assumption carried from the issue):** the button says "Download games list (CSV)", not "for Fargo". FargoRate's own upload format has not been checked against its public help pages. To check: read FargoRate's reporting help and compare its columns with this file's; rename the button only if they match.
- **Summary wording, medium:** finished: "Friday 9-Ball Lives, Dec 18: 1st Alex, 2nd Sam, 18 players." Running: "Friday 9-Ball Lives, Dec 18: round 3 under way, 6 of 18 players still in." Players read it, so it is for Sunny to review (`sunny-review`). Added Dec 17, after the merge rehearsal: ended early: "Friday 9-Ball Lives, Dec 18: play stopped early, prize split between Alex, Sam and Kim, 18 players." (nobody is called 1st, since everyone still in shares first place); cancelled: "Friday 9-Ball Lives, Dec 18: cancelled, 18 players."; a finish with a named result reads like a played-out one. A test runs every ending over 25 events and checks that "1st" only ever names a sole first place in the standings.
- **Made on the device, small:** files are built in the browser from the director's own copy (the same data the Payouts tab shows) and saved through a temporary link. Nothing new is sent or stored. Fargo IDs come from the sign-up list the director's key already loads (the Sign-ups tab's loader), read once when the panel opens; only the ID is kept from each sign-up.
- **What is in the files, small:** games: date, round, table, player A, player B, winner, and each player's Fargo ID (blank when the player was added by hand or gave none). Standings: place, name, lives left, rating. Never phone, email, who paid, money amounts, the seed or the key.
- **"Order played", small:** the event does not record when each result came in, so rows go by round and, within a round, in the order matches were called to tables (the order they are stored in). Two matches of one round that finished out of order stay in calling order.
- **Spreadsheet safety, small:** RFC 4180 quoting (a cell with a comma, double quote or line break is quoted, inner quotes doubled), CRLF line ends, and a UTF-8 byte order mark so Excel keeps accents. A text cell that starts with `=`, `+`, `-` or `@` (and tab or carriage return, from OWASP's CSV injection list) gets a single quote in front so it shows as text and never runs.
- **Where it shows, small:** on the Payouts tab once the event has started, and on the Round tab once it is finished. Not before the start: there is nothing to export.
- **Where the code lives, small:** the pure helpers are in `apps/events/components/results-export.ts`, not `packages/domain`, so this needs no change to the domain package's exports in its `package.json` (a manifest change, which the process gate treats as touching every screen and server call). They can move to `packages/domain` when the phone app needs them.

## Alternatives

- Build the files on the server: needs a new route and the director key on another path, for no gain; the director's device already holds everything.
- A spreadsheet library: a new dependency for something 30 lines do, with the escaping tested.
- Record a time on each result for a true finishing order: a change to the event's data, out of scope here.

## Consequences

- Works offline, except the Fargo IDs, which need the sign-up list; when it can't load, the panel says the IDs are blank.
- A name that starts with `-` or `+` shows with a leading quote mark in the file's text, which is how spreadsheets mark text.

## Links

- Issue #257
- Journeys plan, J8 (`/mnt/project-files/runout/journeys/PLAN.md`)
