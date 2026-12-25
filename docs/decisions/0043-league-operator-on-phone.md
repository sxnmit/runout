# 0043 Running a league from the phone

| Field | Value |
|---|---|
| id | 0043 (records D-P01 to D-P09) |
| date | 2026-12-25 |
| role | Builder (agent/league-phone-operator) |
| type | assumption |
| size | medium (ASSUMED, Sunny informed in the lead's report) |
| status | assumed |

## Context

The phone app shows leagues to players and has team tools for captains, but sends a league operator to a browser. The lead asked for every operator journey the web has, on the phone, with the same server routes and rules, and with operator access coming only from the device keys of decision [0041](0041-get-my-events-back.md). Signed out, or with no key: no operator screen shows and nothing leaks.

## What an operator does on the web (apps/events/app/leagues/(operator))

| # | Journey on the web | Route(s) | On the phone |
|---|---|---|---|
| 1 | Make a league (name) | `POST /leagues` | Yes, signed in only (D-P03) |
| 2 | Run a league whose key this device holds; paste a key; "use a different key" | the key in `Authorization` | Device keys only (D-P01). No paste box; a key that stops working offers Get my events back and Forget (D-P05) |
| 3 | Rename, archive or bring back, delete a league (only if no season started) | `PATCH`, `DELETE /leagues/:id` | Yes |
| 4 | The league's hall: see it, pick one of the places the signed-in person owns or works at, clear it | `GET`, `POST /leagues/:id/hall`, `GET /leagues/me/halls` | Yes, with the sign-in token in `x-runout-sign-in` (D-P06) |
| 5 | Seasons: new season (settings form), pick a season, edit settings while in setup, open for teams, back to setup, start, cancel, delete while in setup | `POST /seasons`, `PATCH`, `POST .../status`, `POST .../start`, `DELETE` | Yes, same buttons by the same rule (`statusChangeRefusal`), same confirm steps |
| 6 | Divisions: add, rename, delete an empty one, in setup or while taking teams | `POST`, `PATCH`, `DELETE .../divisions` | Yes |
| 7 | Teams: list by division with player counts and Withdrawn; add a team for a captain (codes shown once, kept nowhere); move to another division before the start; remove before the start, withdraw after | `POST .../teams`, `PATCH`, `DELETE .../teams/:id` | Yes. No roster (D-P07) |
| 8 | Schedule and results: make the schedule again; move a night or postpone it; per match: confirm a result, enter or correct one, new date, postpone, record a forfeit | `POST .../schedule`, `POST .../nights`, `PATCH .../fixtures/:id`, `POST .../result`, `.../result/confirm`, `.../forfeit` | Yes |
| 9 | Standings | `GET .../standings` | Yes (the phone's own table) |
| 10 | Playoffs: seed, next round, bracket; finish the season | `POST .../playoffs`, `.../playoffs/next`, `.../finish`, `GET .../playoffs` | Yes (the phone's own bracket) |
| 11 | Public page link, copy it | none | The in-app season page instead |

No web operator step calls the database directly: every one already has an `/api/v1` route, and every operator route already takes a device key (`presentedHash` in `packages/api/src/server/league/handle.ts`). So the operator steps add no route and no server rule. Making a league on the phone needs one server step that didn't exist (D-P03): migration 0234 and an optional `device` on `POST /access/claim`.

## Decisions

- **D-P01 (medium) Only device keys are kept.** The phone keeps a league's key in the secure store (`components/leagues/operator-keys.ts`) only when it is a device key (`rk1_`, `isDeviceKey`) handed back by Get my events back. A raw operator key is never kept, typed or shown on the phone; one typed as a captain code is still refused, now with words that say how to run the league here.
- **D-P02 (medium) Tied to the account that got it.** Each kept key records the account (Supabase user id) that was signed in when it came back. Operator screens and the "Leagues you run" list show only while that same account is signed in on this phone. Signed out, signed in as someone else, or with no key: the list is empty, the league screens say "Sign in" or "Nothing to run here" and read nothing with a key. The public reads they share with players carry no key. Keys stay in the secure store across a sign-out, as event and team device keys do (0041), so signing back in needs no new recovery; removing the device on Account, Your devices, stops them at once on the server.
- **D-P03 (medium) Making a league on the phone.** Signed in only. The account signed in when Make the league is pressed is read first and pinned. The phone makes the league (`POST /leagues`), then links it with the key it answered and names this phone as the device (`POST /access/claim` with `device: "phone"` and the device id this phone keeps). The server links it, then gives this phone a device key for this one league (0234's `server_access_grant`): only that league's key on this phone is added or replaced, and no other key on this phone or any other device changes. The phone keeps that key for the pinned account only, and only if the same account is still signed in when the answer comes back; otherwise the answer is dropped. The raw key lives only in memory during those calls. If the link fails, the account changed, or the key can't be kept, the screen says so in plain words and keeps the raw key in memory for Try again (the link step again, for the pinned account) or Discard, which deletes the still-empty league with that key. Leaving the screen before the link worked leaves an empty league nobody can run; it can't hold teams or results. Once the link worked, the league is the account's, and Get my events back brings it to this phone or any other. (Lead's call, Dec 25, after the Reviewer found that running a full Get my events back here cleared every other key on the phone, so a director link shared from it stopped working, and anything past the newest 100 lost its key here.) The one-thing key counts toward the same 20 per hour and the same 10 devices as a recovery, and its audit entry is 0232's `access.recovered` with ids and counts only.
- **D-P04 (small) Get my events back keeps leagues on the phone.** The recovery step now puts each league's device key in the operator key store, and its message counts leagues ("Got back 1 event and 1 league on this phone") instead of saying leagues run from a browser. A league whose key this phone already holds gets the fresh one (the old one stopped working when the device recovered again).
- **D-P05 (small) A key that stops working.** A `wrong-key` answer on an operator call means this device was removed or recovered on another account. The screen says so and offers Get my events back and "Forget this league on this phone" (the web's "use a different key"). Nothing else is tried.
- **D-P06 (small) The hall step sends two secrets.** `lib/api.ts` gets a `tokenHeader` option so the sign-in token can go in `x-runout-sign-in` (`LEAGUE_SIGN_IN_HEADER`) while the device key stays in `Authorization`, as the web's `leagueCall` does. Clearing the hall needs the key only.
- **D-P07 (small) No roster for the operator.** The server's team read gives an operator each player's phone (`teams.ts rosterView`). The web never shows it, so the phone doesn't read it: teams show names, player counts and Withdrawn only.
- **D-P08 (small) Pickers without new packages.** Game, league night, playoff teams and division use the phone's own choice rows; dates are typed as YYYY-MM-DD with a hint, as no date picker is in the approved packages (checked again Dec 25: none is in `apps/mobile/package.json`; adding one is a new package, so it waits for Sunny). The server checks every value again.
- **D-P09 (small) Keys follow the account.** Get my events back reads the account before its call and keeps league keys only for it, and only if it is still signed in when they come back. The access hooks remember the account each answer was read for, so the first render after a switch or a sign-out sees loading, never the previous account's key or list. Deleting the account on the phone drops that account's league entries (names and keys) from the secure store; other accounts' stay.

## Not done here

- Dispute on the operator's behalf, and editing a roster: the web operator screen has neither.
- Linking a league made in a browser before 0041 to an account still happens in that browser (Account, Your devices, Link); the phone only links what it made.

## How to check

`apps/mobile/tests/league-operator.test.ts` (keys store, access gate, every operator call's route, method, body and key, season form, buttons by status, make a league with its failure paths), `apps/mobile/tests/league-operator-screens.test.ts` (the operator tools pressed in a harness: each confirm sends nothing on the first press, results show in the card pressed), `apps/mobile/tests/league-operator-privacy.test.ts` (signed out, another account and no key see nothing and send no key; no operator file mentions a phone or email field), `apps/mobile/tests/device-access.test.ts` (leagues kept on recovery, for the account read first), `apps/mobile/tests/league-operator-gate.test.ts` (the gate component, wrong-key on both screens and the hall read, codes kept on a failed reload, the hooks after a switch, use-session's user id), `packages/db/tests/device-access.test.ts` and `packages/api/tests/access-routes.test.ts` (0234: one key for one league, every other key still works).
