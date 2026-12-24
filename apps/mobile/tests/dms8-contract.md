# DMS8 contract: check-in at the door and team sign-ups on the phone

Test-first slice. Written by the Team C Tester, 2026-12-24, on `origin/dev` be3f1d8. The web references are on that commit: check-in at the door (PR 264: `apps/events/components/checkin.tsx`, the Start confirm in `components/director.tsx`, rules in `packages/domain/src/signup.ts`, decision 0017) and team sign-up from a shared link (PR 80: `apps/events/components/team-signups.tsx`, `team-public.tsx`, `lib/signup-api.ts`, `packages/api/src/team-signups.ts`, `packages/domain/src/team-signup.ts`, migration `0226_team_signups.sql`, decisions 0005 and 0039). The phone patterns are DMS3 (Sign-ups tab) and DMS7 (team events).

The rule for this slice: the phone does what the web does today, with the same domain rules, the same database functions and the same words. Nothing new on the server.

This commit has the acceptance lines, the interfaces, failing tests and stubs that only throw "DMS8: ... is not built yet" (constants left empty or 0). No implementation. The Builder fills the stubs until every test passes, without changing what a test means (a test that looks wrong goes back to the Tester with the reason).

## Acceptance lines and the tests that cover them

| # | Line | Tests |
| --- | --- | --- |
| A1 | From the lives Sign-ups tab, the director opens "Check in at the door" ("N of M here"), searches by name (case and accents ignored), taps a confirmed sign-up when they arrive (the domain's `checkIn`, the same add as "Add to event") and taps again to take them off before the start (`undoCheckIn`). A double tap within 700 ms counts once. The waiting list shows on request and can't be checked in. A player who is here has the Paid / Not paid button. "Add a walk-in" opens the Players tab. Same words as the web. | dms8-checkin: words, button, sorted rows, search, waiting list, tap, double tap, Paid (8) |
| A2 | Check-in is the director's only (the director screen and key) and locked once started (rows say "Not here", "Add a late player") or cancelled (the button is hidden and a check-in sent anyway is refused with the domain's words). Check-ins save, sync and undo through DMS1's queue, offline included; no phone, email or Fargo ID reaches the copy or a check-in row. | dms8-checkin: started, cancelled, saves and undo, P (4); dms3-later A5 (todo dropped, passes on dev's `checkIn`) |
| A3 | Start asks "N signed up but not checked in. Start without them?" with Start and "Back to check-in" when confirmed sign-ups aren't here. It reads the list once, waits at most 4 s ("Checking sign-ups"), and without a list asks the phone's own start question. | dms8-checkin: Start (5) |
| B0 | The phone's five team sign-up calls are the web's: `team_signup_info`, `register_team`, `set_team_signup`, `load_team_requests`, `set_team_request_status`, checked first as `@runout/api`'s actions check, with the same plain words for every refusal (closed, taken name, wrong key, no script, offline, stalled). | dms8-team-server (all 10) |
| B1 | Team events get a Sign-ups tab ("Sign-ups (N)" with N asking) after Teams. The director opens or closes sign-ups, sees each request (roster, SL, captain line, Waiting list tag, over-cap line), adds it (the team goes on the event with `addTeam(requestToTeam(r))` through apply, waiting on its deposit, then the request is marked added), declines it after a question, or restores a declined one. One change at a time; a team already on the list is only marked; a refusal from the event marks nothing. Sharing the sign-up page while closed says so. | dms8-team-director: words, tab count, share note, list, closed/added/declined, add, one at a time, already on list, refused add, decline and restore, switch, end to end (12); dms7-teams A1 (now 4 tabs) |
| B2 | On a cancelled team event Add and Restore are hidden and refused unsent; Decline still works (D-T02). | dms8-team-director: cancelled (1) |
| B3 | Offline keeps the last list with the server's words; one read at a time; a wrong key drops the list and asks nothing more. Polls every 6 s in the foreground only. | dms8-team-director: offline, wrong key (2); dms8-screens B1 |
| C1 | A player opening a team event's shared link (`/live/<id>`, through `/open` to the event screen) sees the team page in the app: "Register your team" (or "Field is full", "Join the waiting list") while sign-ups are open, the host's note while closed or not answered, the cancelled notice, and the teams waiting for the host by name only. The page reads only the public copy. | dms8-team-join: words, page, model, banner, full, waiting (6); dms8-screens C1 (2) |
| C2 | The player fills the form (one row per player, SL one digit, SL total against the cap) and sends a team request: checked first against the board's teams (nothing sent on a problem), sent once to `register_team`, answered with the web's three banners (sent, waiting list, already registered). Closed on screen sends nothing; closed at the server keeps the form; other refusals land on their field. | dms8-team-join: form, lines, checked first, sent, waitlisted and listed, closed, refusals, busy (8) |
| P | Captains' phones and emails, and players' sign-up details: shown only to the director on the Sign-ups tabs; held in memory only; sent only in `register_team`'s body (the captain's) and the director key only in `p_key`; never in an address, the console, Sentry, a share or the clipboard; never on the public board; check-in files never touch them. | dms8-privacy (all 5), dms8-team-director P, dms8-team-join P, dms8-checkin P, dms3-privacy (list widened to the team files) |
| W | Screens are wired to the tested modules and change the event only through apply. | dms8-screens (all 9) |

Count at this commit: 72 new tests in apps/mobile: dms8-checkin 17, dms8-team-server 10, dms8-team-director 16, dms8-team-join 15, dms8-privacy 5, dms8-screens 9. On the stubs 1 passes and stays as a guard (only `lib/team-signup-server.ts` names the database functions); 71 fail. Changed tests: dms7-teams A1 now expects the Sign-ups tab (fails until built), dms3-later A5 drops its todo (passes now), dms3-privacy's sign-up file list adds the team sign-up files. Every test was checked against a throwaway reference build of the four logic modules (not committed): all but the 11 that read screen files passed there, the rest of the mobile suite still passed, and typecheck and lint were clean, so a failure means missing code, not a wrong test. Run: `node --conditions=react-server --test --test-concurrency=1 tests/dms8-*.test.ts` in apps/mobile.

## Interfaces the Builder implements

The four logic modules are plain `.ts` with no React Native, Expo or React import, so Node runs them. Screens change the event only through `useOpenDirectorEvent().apply(step)` (DMS1), never `store.save`.

### lib/director/check-in.ts (part A)

- `CHECK_IN` (the web's words), `noMatchLine(query, locked)`, `showWaitingLabel(n)`.
- `checkInEntry(t, registrations)`: `{ label: "Check in at the door", count: hereLabel(checkInCount(...)) }`, null when cancelled.
- `checkInView(t, registrations, query, showWaiting)`: from the domain's `checkInRows` and `checkInCount`. Rows: `line` ("Fargo 640 · 3 lives", "No rating · 1 life"), `state` (Here / Tap when here / Not here / Waiting list), `pressed` (null for waiting rows), `disabled` (locked or waiting), `paid` button only when here. `locked` = started or cancelled; `help`, `walkInLabel`, `empty`, `waitingToggle`, `waiting` (null while hidden), `waitingEmpty` as the web.
- `createTapGuard()`: `allow(registrationId, now)` with the domain's `isRepeatTap`, per row.
- `checkInStep(row, registrations)`: `checkIn` when not here, `undoCheckIn` when here; null for a disabled row or one not in the list. `paidStep(playerId, paid)`: `setPaid` to the other value, applied with `{ undoable: false }` as the web.
- Start: `START_CHECK_MS` (4000), `CHECKING`, `checkInPath(id)` (`/director/<id>/signups?view=check-in`), `startPrompt(t, registrations | null)`, `readRegistrations(server, id, key)` (DMS3's `SignupServer.list`, null unless `status === "list"`), `listForStart(read, waitMs)` (the list, or null on failure or after `waitMs`).

### lib/team-signup-server.ts (part B0, used by both sides)

- `createTeamSignupServer({ config, request?, timeoutMs? })`: POST `<config.url>/rest/v1/rpc/<function>` with `apikey: config.key` and JSON args, the way `lib/my-signups-remote.ts` calls `my_signup` (no Supabase client, no `@runout/api` import: lint bans both in the app). Time limit `TEAM_CALL_TIMEOUT_MS` (8000) with an AbortController. `config` null: every call answers `not-connected` and sends nothing.
- Checks before sending, as `packages/api/src/team-signups.ts`: event id shape (`NO_SUCH_EVENT`), request id is a uuid (`NO_SUCH_REQUEST`), `checkTeamSignup(team, null)` (refused with the problems joined by ". " and a full stop). Sent cleaned: `cleanName` for the team, captain and player names, `trimPhone`, a blank email as null.
- Answers, as `packages/api/src/db.ts`'s `refusal`: PGRST202 / 42883 is `not-set-up` (`TEAM_NOT_SET_UP`); "wrong key" is `not-director` (`TEAM_WRONG_KEY`); no answer, a thrown fetch, a stall or a reply that isn't JSON is `unreachable` (`TEAM_UNREACHABLE`); any other raise is `refused` with the message as a sentence; the database's "no such request" reads `NO_SUCH_REQUEST`; a 204 (void) is `{ ok: true, value: null }`.
- The types `TeamSignupInfo`, `TeamSignupAdmin`, `TeamSignupReply` are `@runout/api`'s, written here because the app can't import that module.

### lib/director/team-signups.ts (parts B1 to B3)

- `TEAM_SIGNUPS_POLL_MS` (6000), `TEAM_SIGNUP_WORDS`, `signupsTabLabel(n)`, `declineQuestion(name)`, `askingCount(admin)`, `afterShareNote(admin)`.
- `teamSignupsView(e, admin)`: as the stub's types say. The contact line is "Captain: X · phone · email" with empties left out.
- `createTeamSignupsController({ id, key, server })`:
  - `refresh`: "skipped" while a read is on its way or after a wrong key; "shown"; "offline" keeps the list with the server's words as `problem`; "refused" (wrong key): list dropped, `notDirector`, nothing asked again.
  - Changes (`toggle`, `add`, `decline`, `restore`) answer "loading" before the first list and "not-director" after a wrong key, sending nothing. One at a time by request id: `busy` is set before the first await, and a change while one is on its way answers "busy". After each change that went through, the list is read again (even while a poll is on its way). An id not in the list is refused with `NO_SUCH_REQUEST`, unsent.
  - `add(e, id, apply)`: refused with the domain's `CANCELLED` (unsent, nothing applied) when `e` is cancelled. Unless `isOnTeamList(e, r)`, `apply(x => addTeam(x, requestToTeam(r)))` first; its refusal comes back as "refused" with its words and nothing is marked. Then `setStatus(..., "added")`; if that fails, "not-added" with the web's "<team> is on your team list, but the request could not be marked added: <error>".
  - `decline(id)`: `setStatus(..., "declined")`, allowed while cancelled. `restore(e, id)`: refused with `CANCELLED` when cancelled, else `setStatus(..., "new")`; a refusal reads "Could not restore <team>: <error>".
  - `toggle()`: `setOpen(!admin.open)`. A failure with no answer is "no-answer", another refusal "refused", with the server's words.
- `teamTabs(e, asking)` (DMS7's team-view.ts, parameter added unread here): Teams, then `{ name: "signups", label: signupsTabLabel(asking) }`, then Money, Settings.

### lib/team-signup.ts (part C)

- `TEAM_INFO_POLL_MS` (8000, the web's `use-team-signup.ts`), `JOIN` (the web's words).
- `readTeamPage(state)`: `toPublic`'s fields only; a full director copy is passed through `toPublic` first; null for a lives copy or one missing `id`, `name`, `teams` or the numbers the form needs. `components/live/model.ts`'s `parseEvent` adds `page: readTeamPage(state)` to its team result only when that is not null, so a bare team copy reads as before.
- `joinBanner(page, info)`, `waitingForHost(info)`, `blankJoin(page)`, `joinInput(draft)`, `slDigit(typed)`, `joinForm(page, draft, problems, closed, sending)`, `sentBanner(page, sent)`: the web's `TeamSignup`, `TeamSignupForm` and `SentBanner` as data. Full = the board's secured teams fill `maxTeams`.
- `createTeamJoin({ id, server })`: `send(page, draft, closed)`: "busy" while one is on its way (marked before the first await); "closed" (nothing sent) when shown closed; `teamSignupProblems(input, page, page.teams)` first (nothing sent on a problem); then `register`. Sent: `{ reply, team: teamName.trim() }`. "Sign-ups are closed..." from the server: problems `[{ field: null, message: JOIN.closed }]`, closed true. Any other refusal: `[{ field: problemField(message, input), message }]`.

### Hooks and screens

- `app/director/[id]/signups.tsx`: a "Check in at the door" button from `checkInEntry` opens `components/director/signups/check-in.tsx` in place of the tab (the same `useSignups` list, so check-in works offline from the list loaded in the session); `?view=check-in` opens it directly. "Back to sign-ups" returns. "Add a walk-in" / "Add a late player" opens `/director/<id>/players`.
- `components/director/signups/check-in.tsx`: search box (`CHECK_IN.search` as its label), rows as buttons with `accessibilityState` (selected / disabled), a tap goes through `createTapGuard` then `apply(checkInStep(...))`; Paid through `apply(paidStep(...), { undoable: false })`.
- `app/director/[id]/round.tsx`: Start shows `CHECKING` while `listForStart(() => readRegistrations(createSignupServer({ origin: apiBaseFromEnv() }), id, key))` runs (only once the event has reached the server, rev above 0), then the question from `startPrompt`; "Back to check-in" goes to `checkInPath(id)`.
- `lib/director/use-team-signups.ts`: `useTeamSignups(id, key)` on `createTeamSignupServer({ config: configFromEnv() })`, `createPoller` every `TEAM_SIGNUPS_POLL_MS` while the app is active (AppState).
- `app/director/team/[id]/_layout.tsx`: calls `useTeamSignups` once and passes it down with `TeamSignupsProvider` (`components/director/team/team-signups-context.tsx`, with `useOpenTeamSignups()`); the tab bar is `teamTabs(t, askingCount(admin))`.
- `app/director/team/[id]/signups.tsx` (+ `components/director/team/request-card.tsx`): the view, the open switch, "Share the sign-up page" (`shareTeamLink`), cards with Add team / Decline (then `declineQuestion` with Yes, decline / Keep it), the declined list with Restore.
- `app/director/team/[id]/settings.tsx`: after "Share sign-up page", show `afterShareNote(admin)`.
- `components/live/event-view.tsx`: a team copy renders `components/live/team-page.tsx` (`TeamPage`) in place of "This is a team event. Open it in a browser for now."; the page polls `useTeamSignupInfo(id)` (`lib/use-team-signup-info.ts`, `TEAM_INFO_POLL_MS`, foreground only, keeps the last answer on a failed read as the web) and holds `components/live/team-join-form.tsx` (`TeamJoinForm`, phone box with `keyboardType="phone-pad"`, `JOIN.contactNote` under it).

## Decisions taken here

- Small: "staff only" is read as the web has it: check-in is on the director screen for whoever holds the director key. No venue-staff path exists on the web or the server (question 1).
- Medium, assumed: team sign-up has no `/api/v1` route (0039 D-T04), so the phone calls the same five database functions the web calls, by plain REST with the publishable key, the way My sign-ups already calls `my_signup` and DMS6 calls `delete_event`. No new server code. When routes land, only `lib/team-signup-server.ts` changes (question 2).
- Small: check-in opens inside the Sign-ups tab, as the web's replaces the tab's content, so it shares that tab's list and works offline from it.
- Small: the phone already asks once before Start (Round tab); that question becomes the web's "not checked in" one when it applies. The Round tab has no list of its own, so offline at Start the phone asks its usual question (the web goes by the last list read on that page). Same rule, one source of the list fewer.
- Small: team requests are polled once in the team shell (the web's `useTeamRequests` sits in `TeamDirector`), so the tab bar's count stays current on every tab.
- Small: the request list, the check-in list and what a captain types stay in memory only, as DMS3 decided for player sign-ups. A captain's request is not remembered on the phone (the web keeps none either).
- Tests changed: dms7-teams A1 (the Sign-ups tab), dms3-later A5 (its todo dropped now that PR 264 is on dev), dms3-privacy (team sign-up files may hold contact details; check-in files may not, dms8-privacy checks).

## Open questions (not guessed, no test written)

1. **Hall staff at the door (medium).** If "staff only" means venue staff (the `venue_staff` role) checking people in without the director key, the server has no rule for it: no route lets a staff account read an event's sign-ups or change its player list. That needs a server slice and a privacy call (staff would see players' phones). Not built.
2. **Team sign-up server routes (medium).** Should `/api/v1` routes for team sign-up (0039's follow-up: routes, store methods, `runout_server` grants) come before the phone ships this? Until then the phone has the web's direct database path.
3. **Public request limits.** `register_team` has no rate limit (0005, #107); the phone adds a second way to reach it. Same exposure as the web today.
4. **A captain's own request.** Team requests carry no private code (0039), so the phone can't list a captain's team requests in My sign-ups or let them withdraw one (#81, #88).
5. **Retention.** The team request retention period is "proposed, waiting on Sunny" (privacy notice open question 9). The phone collects the same fields; the notice should say the app collects them too once it ships.
6. **F3** (a rating "confirmed by the director" at check-in) still has no field; its todo test stays in dms3-later.

## Needs a QA walk (can't be checked in Node)

1. Lives event on runout-dev with 6 confirmed and 2 waiting sign-ups: Sign-ups tab shows "Check in at the door, 0 of 6 here"; tap 3 names, the count reads 3 of 6, the web director shows the same 3 players; tap one again, it leaves; a fast double tap does nothing extra.
2. Airplane mode in check-in: taps still work, chip says Saved offline, then Saved on reconnect with one save in the server log.
3. Start with 3 of 6 here: "Checking sign-ups", then "3 signed up but not checked in. Start without them?"; Back to check-in opens check-in; Start starts.
4. Cancel the event: the Check in button is gone. Started event: rows say Not here, "Add a late player".
5. Team event: open sign-ups on the phone; from a second phone open the `/live/<id>` link, register a team; within one poll the director sees "Sign-ups (1)" and the card with the captain's phone; Add team puts it on Teams waiting on its deposit; the web director shows the same.
6. Decline (question first), then Restore; a declined captain asks again from the link.
7. Closed sign-ups: the link shows the host's note, no form; Share sign-up page says sign-ups are closed. Full field: "Join the waiting list", answer "You're on the waiting list".
8. The public team page and the web page never show a captain's phone, email or a payment; nothing private in the console or network log beyond the director's own list.
9. Readable on a 375 pt screen; screen reader announces "Here" rows as selected, SL boxes take one digit, the phone box opens the number pad. Would Sunny show this tonight: the team page and check-in look like the rest of the v1 look.
