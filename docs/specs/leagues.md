# Leagues: spec and tickets (Team B, wave 11)

Owner: Team B planner. Migrations 0120-0139. Decisions D-B01 and up (the Merger renumbers them).
Read with /tmp/team/build-scope.md. Architecture rule: UI -> @runout/api client / server routes -> packages/domain (pure rules) -> packages/db (Supabase, row security deny by default).

## What a league is (v1)

A league runs weekly team seasons. A season has divisions; each division has teams; each team has a roster with one or more captains. The schedule is a round robin inside each division, one match night a week. Each match night every team plays one team match, made of individual games. Results feed the division's standings. After the regular season, the top teams of each division play a single-elimination playoff.

Game types in v1: 8-ball and 9-ball. The game type is a label on the season and on each game; the scoring of a team match is format-neutral (games won), so other formats (10-ball, straight pool, singles leagues, handicapped leagues) can be added by new season formats without schema changes.

## Decisions taken here

- D-B01 (ASSUMED medium): v1 format is "team round robin": a team match is a fixed number of individual games (season setting, 1 to 25), each won by one side. Team match points: games won. Standings points: win 2, tie 1, loss 0 (season setting). No handicaps or skill-level caps in v1 (adding them changes game rules, which is major; left for Sunny).
- D-B02 (ASSUMED medium): standings order: points, then games-won difference, then head-to-head points between the tied teams, then games won, then team name. Withdrawn teams sort last and keep their played results.
- D-B03 (small): odd number of teams: one bye each week, chosen by the circle method; a bye is no points for anyone.
- D-B04 (ASSUMED medium): playoffs: top N per division (season setting 0, 2, 4 or 8; 0 means no playoffs), seeded 1 v N, 2 v N-1, single elimination, ties in a playoff match are refused (the captains play a decider game).
- D-B05 (ASSUMED medium): until Accounts lands, a league is managed with an operator key (like an event's director key: shown once, stored as a SHA-256 hash). A team is managed with a captain code, and a player joins a team with a team join code. Every league has a nullable account_id (the account that runs it, later). A roster row links to an account only through its player: accounts' account_players table (player_id), the one account-to-player link (build scope, Dec 17); 0122 closes the roster's own account_id hook (always null, not writable). No second auth system.
- D-B06 (ASSUMED medium): results: either captain enters a result; the other captain confirms it or disputes it. A disputed or unconfirmed result counts in standings only once the operator confirms it or 48 hours pass with no dispute. The operator can correct any result at any time; every change is kept in a result history.
- D-B07 (small): league fees, prize money and paid memberships are out of scope (money is the Memberships rotation, and money rules are Sunny's).
- D-B08 (small): one player can be on one active team per season (any division). They can be on teams in other seasons.

## Roles and journeys

Operator (league director): create a league, edit its name, delete it (only when no season has started; otherwise archive). Create a season (dates, night, game type, games per match, points, roster limits, playoff size), edit it while in draft, open it for teams, start it (locks teams and makes the schedule), cancel it, delete it in draft. Add, rename, delete divisions (delete only when empty). Add a team for a captain, move a team between divisions before the start, withdraw a team after the start. Generate and regenerate the schedule before week 1 is played; postpone a night (whole league or one match) and reschedule it; skip a date (holiday). Confirm or correct results. Seed and run playoffs. Finish the season.

Captain: create a team in an open season (gets a captain code and a join code once), rename it, add or remove players, hand the captain role to a teammate or add a co-captain, rotate the join code, withdraw the team before the start, enter a match result, confirm or dispute the other side's result.

Player: join a team with a join code, see their team, schedule and standings, leave the team (before the start freely; after the start their played games stay, the row is marked left).

Public (no key): a league page with seasons, divisions, standings, the schedule and results. Never a phone, an email, a code or a key.

Privacy: rosters show the name a player gave; phone and email stay private to the operator. Deleting a player's data (Accounts) anonymizes their roster rows (name becomes "Former player"), results stay.

## Data (migration 0120, schema `league`)

- league.leagues: id, name, venue_id (nullable), account_id (nullable), archived_at, created_at.
- league.operator_keys: league_id, key_hash (never in the public read).
- league.seasons: id, league_id, name, game_type ('8-ball' | '9-ball'), format ('team-round-robin'), status ('draft' | 'open' | 'running' | 'playoffs' | 'done' | 'cancelled'), starts_on, weekday, weeks_per_round, rounds, games_per_match, points_win/tie/loss, roster_min, roster_max, playoff_teams, skip_dates, rev, created_at.
- league.divisions: id, season_id, name, sort.
- league.teams: id, season_id, division_id, name, captain_code_hash, join_code_hash, withdrawn_at, created_at.
- league.roster: id, team_id, season_id, player_id (public.players, nullable after anonymizing), display_name, role ('captain' | 'player'), joined_at, left_at. One active row per player per season (unique where left_at is null).
- league.fixtures: id, season_id, division_id, stage ('regular' | 'playoff'), round, week, play_date, home_team_id, away_team_id (null is a bye), status ('scheduled' | 'played' | 'postponed' | 'forfeit' | 'cancelled'), playoff_slot.
- league.results: fixture_id, home_games, away_games, games (jsonb list of per-game winners and player ids), state ('entered' | 'confirmed' | 'disputed'), entered_by ('home' | 'away' | 'operator'), entered_at, confirmed_at, rev.
- league.result_history: id, fixture_id, before, after, by, at.

Every later migration in the block that adds a league table must revoke anon and authenticated on it (Supabase's default grants give new tables to both) and add the "server runs leagues" policy, then add the table to packages/db/tests/server-role.test.ts.

Grants: nothing for anon or authenticated (deny by default). runout_server reads, inserts, updates and deletes through row-security policies for that role only. The rules live in packages/domain/src/league.ts.

## Tickets

Each ticket: its own branch agent/leagues-<ticket> from agent/leagues-spec's schema PR head, local gate at head, draft PR into dev with Decisions / Local gate / Browser proof sections. Touch only the listed files; anything else goes in the PR description as a request.

### L1 Schema and domain rules (planner builds this first; everything depends on it)
Migration 0120. Files: packages/db/supabase/migrations/0120_leagues.sql, packages/db/src/local.ts (allow the reserved blocks 0100-0199 after the last dev number), packages/db/tests/leagues-schema.test.ts, packages/db/tests/server-role.test.ts (expected grants), packages/domain/src/league.ts, packages/domain/tests/league.test.ts, packages/domain/package.json (export).
Acceptance:
- The migration runs twice on a fresh database with no error and the same result.
- anon and authenticated cannot read or write any league table; runout_server can, only through its policies.
- A second active roster row for one player in one season is refused by the database.
- roundRobin gives every pair of teams exactly one match per round, at most one bye per week, and home and away within one of each other for every team.
- standings orders by the D-B02 rules, ignores unconfirmed results that are not yet counted, and keeps withdrawn teams last.
- Season settings out of range (games per match 0, roster max below min, unknown game type) are refused with a plain message.
- playoffSeeds pairs 1 v N in each division and refuses a playoff size larger than the division.

### L2 League API base and operator setup
No migration (it needed none). Files: packages/api/src/server/league/handle.ts, packages/api/src/server/league/setup.ts, packages/db/src/league/store.ts, packages/db/src/league/setup.ts, apps/events/app/api/v1/[...path]/route.ts (send /api/v1/leagues* to handleLeague), packages/api/tests/league-setup.test.ts.
Acceptance:
- POST /api/v1/leagues makes a league and answers its operator key once; the database holds only the hash.
- With the right key the operator edits and archives the league, creates, edits, opens, starts, cancels and deletes seasons and divisions as the status rules allow; a wrong key is refused and counted like a wrong director key.
- A season in draft can be deleted; a running season cannot (cancel instead).
- GET /api/v1/leagues/:id answers the public view with no key, code or contact field.
- League handle.ts exposes a route table each later ticket adds to from its own file (teams.ts, schedule.ts, results.ts, playoffs.ts).

### L3 Teams and rosters (depends on L2)
Migration 0121 (roster leave codes). Files: packages/api/src/server/league/teams.ts, packages/db/src/league/teams.ts, packages/api/tests/league-teams.test.ts.
Acceptance:
- A captain creates a team in an open season and gets a captain code and a join code once.
- A player joins with the join code (name and phone, reusing public.players by phone like sign-up); a second team in the same season is refused with a plain message.
- Roster max is enforced under concurrent joins (race test on Postgres 16).
- Captain removes a player, hands over the captain role, adds a co-captain; the last captain cannot leave without handing over.
- A player leaves: before the start the row goes; after, it is marked left and their games stay.
- Withdraw before the start deletes the team; after the start it marks the team withdrawn and its unplayed fixtures become forfeits.

### L4 Schedule (depends on L2)
Migration 0122 if needed. Files: packages/api/src/server/league/schedule.ts, packages/db/src/league/schedule.ts, packages/api/tests/league-schedule.test.ts.
Acceptance:
- Starting a season writes a round-robin schedule per division on the season's weekday from starts_on, skipping skip_dates.
- Regenerating is allowed until a week-1 result exists, and refused after.
- Postponing a match night (whole season or one fixture) and rescheduling it to a new date works; the schedule shows postponed fixtures.
- Adding a team after the start is refused (teams lock at the start).

### L5 Results and standings (depends on L2)
Migration 0123 if needed. Files: packages/api/src/server/league/results.ts, packages/db/src/league/results.ts, packages/api/tests/league-results.test.ts.
Acceptance:
- A captain enters a result for their own fixture only; games must add up to games_per_match.
- The other captain confirms or disputes; the operator confirms, corrects or records a forfeit; each change writes result_history.
- Standings (GET /api/v1/leagues/:id/seasons/:sid/standings) follow D-B02 and D-B06, public, no contact fields.
- Two captains entering at once: one wins, the other gets a conflict (race test).

### L6 Playoffs and season finish (depends on L5)
Migration 0124 if needed. Files: packages/api/src/server/league/playoffs.ts, packages/db/src/league/playoffs.ts, packages/api/tests/league-playoffs.test.ts.
Acceptance:
- The operator seeds playoffs from final standings (playoff_teams per division); fixtures are stage 'playoff'.
- A playoff result with a tie is refused; the winner moves to the next round; the last winner is the division champion.
- Finishing the season sets status 'done' and freezes results except operator corrections with history.

### L7 Operator screens (depends on L2-L6 API shapes; can start on L2's contract)
No migration. Files: apps/events/app/leagues/(operator)/**, apps/events/lib/leagues/operator-*.ts, apps/events/e2e/leagues-operator.spec.ts.
Acceptance: an operator creates a league, a season with two divisions, opens it, sees teams join, starts it, sees the schedule, postpones one night, confirms and corrects a result, seeds playoffs, finishes, all on a 390 px phone in the one dark theme. Screenshots in the PR.

### L8 Captain, player and public screens (depends on L3-L5 API shapes)
No migration. Files: apps/events/app/leagues/(public)/**, apps/events/app/leagues/team/**, apps/events/lib/leagues/team-*.ts, apps/events/e2e/leagues-team.spec.ts.
Acceptance: a captain creates a team and shares the join link; a player joins and leaves; a captain enters a result and the other confirms; the public page shows standings and schedule with no private field. Dark theme, screenshots.

### L9 Accounts link and privacy (after Team A's Accounts lands)
Migration 0125 if needed. Files: packages/db/src/league/privacy.ts, packages/api/src/server/league/privacy.ts, packages/api/tests/league-privacy.test.ts.
Acceptance: a signed-in account links its roster rows by player record; data export includes league rows; account deletion anonymizes roster rows and keeps results; operator keys can be moved onto an account.
Done (issue 320, first part): `GET /api/v1/leagues/me` (signed in) lists every roster row of the player records linked to the account in `account_players`, read through accounts' `server_account_get` (no new grant, no migration). Still open: data export, deletion, operator keys on an account.

### L10 Leagues near you
Migration 0227 (0227_league_finder.sql: the next free number after 0226; it needs 0190's hall pages, so it can't sit in 0120's block). Files: packages/domain/src/league-near.ts, packages/db/src/league/near.ts, packages/api/src/server/league/near.ts, apps/events/app/leagues/leagues-near.tsx, apps/events/lib/leagues/near.ts.
`GET /api/v1/leagues/near?latitude=&longitude=&radiusKm=&limit=&offset=` (or `?city=`) is public: the leagues with a season open or running, nearest first by their hall (league.venue_id, matched against a hall page's id or the venue account a hall page links to, 0191), or by the hall's city. The place uses the venue finder's rules and limits (radius 1 to 250 km, 25 by default; a location wins over a city); a page holds 1 to 50 (20 by default) from an offset of 0 to 1000, and `nextOffset` is null on the last page. Each caller address gets 120 searches a minute, as on the venue finder. Out: league id and name, distance (null by city), the hall's id, name and public address, and each open or running season's name, game, status, start, weekday, roster sizes and team count. No key, code, phone, email, player or account id. Hidden halls, archived leagues, leagues without a hall and seasons in draft, playoffs, done or cancelled stay out.

`GET /api/v1/leagues/at/:hallId` is public too (0237): the same leagues for one hall page, for that hall's public page on web and phone. A league counts when its hall is the page itself or the venue account linked to it. By league name, at most 50, no distance, the same public fields and the same 120 reads a minute per address. No such hall page, a hidden one and a hall with no such league all answer `{ leagues: [] }`, so the answer says nothing about a hidden page.
The /leagues home has a "Leagues near you" section: "Use my location" (read at once only when the site already has the permission), a radius, a city to fall back on, one card per league, "Show more leagues", and an empty state that points to the venue finder. The phone app can call the same route later.
Open: nothing in the app sets league.venue_id yet (only the staging seeds do), so a league made in the app has no hall and doesn't show until operators can pick their hall. Done in L11.

### L11 A league's hall
Migration 0228 (0228_league_hall.sql, the next free number after 0227). Files: packages/db/src/league/hall.ts, packages/api/src/server/league/hall.ts, apps/events/lib/leagues/hall.ts, apps/events/app/leagues/(operator)/hall-picker.tsx. Decision log 2026-12-24 21:55 UTC.
Who: the league's operator sets the hall, only to a place they own or work at: a hall page they own (with the venue_staff role), a hall page linked to a venue account they are on the staff of, or such a venue account with no hall page yet. A Runout admin may set any hall page or venue account. The operator clears it with the key alone. Without the key, the hall's owner (an owner of the hall page, of the page linked to the venue account, or an owner on that account's staff) or an admin can take a league off a hall it shouldn't be at. Every set and clear goes in the audit log (`league.hall_set`, `league.hall_cleared`, with league, venue, the one before and who: staff, admin, operator or hall-owner). runout_server can no longer update venue_id itself, and inserts a league's name only; only 0228's functions change venue_id.
Routes: `GET /api/v1/leagues/me/halls` (signed in: the picker's list, by name, each with whether it shows in Leagues near you); `GET /api/v1/leagues/:leagueId/hall` (operator key: the hall now, or null); `POST /api/v1/leagues/:leagueId/hall` with `{ venueId }` (operator key in Authorization and a sign-in in `x-runout-sign-in`: 401 without the sign-in, 403 for a place that isn't yours, 404 for an admin's id that is no place, 422 on an archived league) or `{ venueId: null }` (key alone, also with a sign-in that has run out); `DELETE /api/v1/leagues/:leagueId/hall` (signed in, no key: hall owner or admin, else 403). Writes are counted per caller like every league write (120 a minute).
Screens: the new-league screen (after the key) and the manage screen have a Hall card: the hall now with a tag (In Leagues near you, Hall page hidden, No public hall page, Gone from Runout) and one line on what it means, a pick list of the operator's places, "Use this hall", "Clear the hall", a sign-in step when nobody is signed in (sign-in comes back to the league's manage page; on the new-league screen, when the phone couldn't keep the key, the operator first confirms they copied it), and an empty state pointing to Your venues and the venue finder. The hall owner's clear is on the hall's edit page (/venues/manage/[id]), below Memberships: a "Leagues listed at your hall" card, for the hall page's owners only, with each league that names the hall (or the venue account linked to it), and a Remove step that first says what happens (the league stops showing at this hall in Leagues near you; its operator can pick a hall again) and asks to confirm before it sends the DELETE.
`GET /api/v1/leagues/halls/:hallId` (signed in, no migration: the owner check reads 0190's server_venue_profile_get) lists them, by name, up to 100: league id, name, whether it's archived and whether it points at the page or the linked venue account. Only the hall page's owners get the list; anyone else, and a hall id that is no page, gets the same 404. Counted per address like Leagues near you (120 a minute).

### L12 Start next season
No migration. Decision [0048](../decisions/0048-next-season.md). Files: packages/domain/src/league-carry.ts (rules and the picker), packages/db/src/league/carry.ts, packages/api/src/server/league/carry.ts, apps/events/app/leagues/(operator)/next-season.tsx, apps/mobile/app/leagues/run/[leagueId]/next.tsx.
Routes: `GET /api/v1/leagues/:leagueId/seasons/:seasonId/next` (operator key: last season's teams and active players with name, role and whether their record is there; divisions; the settings the next season gets; no contact, code or hash) and `POST` there with `{ name, startsOn, weekday?, skipTeams, skipPlayers }` (operator key: 201 with the new draft season and each team's name and player count, plus a new `captainCode`, shown once, for each team any of whose captains doesn't come back; a same-named season in the league is refused). Only from a running, playoffs or done season of a league that isn't archived (422 otherwise). Copies settings (nights off cleared), divisions by name, team names and captain code hashes (a new one when any of its captains doesn't come back, so the old code can't run the new team), and roster rows of people still on record (same player record, name and role, no leave code); never fixtures, results, standings, join codes or leave codes. A team must keep one of its captains (422 naming it). Nobody is sent anything. `GET .../teams/:teamId` with a captain code also answers `later`: the same team in later seasons, which the same code opens. Taking a captain off (`DELETE .../teams/:teamId/players/:rosterId`, by the operator, a captain code or their own leave code) or stepping one down (`PATCH .../players/:rosterId` to player) gives the team a new captain code and answers it once as `captainCode` to whoever made the change, except a captain leaving with their own leave code, who is answered only `captainCodeChanged: true` (decision 0048 D-N03). `POST .../teams/:teamId/captain-code` (operator key only, not while archived) gives the team a new captain code and answers it once as `captainCode`, for the operator to hand to the captains; the old code and its device keys stop.

Reserved: 0126-0139 for follow-ups. Numbers in a block can't skip (packages/db/src/local.ts), so a ticket that turns out to need no migration hands its number to the next ticket that lands; the Merger renumbers if two land at once.
