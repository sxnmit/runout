# POS2 contract: venue staff mode on the phone (floor and tabs)

Test-first slice. Written by the Team C Tester, 2026-12-23, from /tmp/team/pos-slices.md v1 ("POS2 Venue staff mode on the phone: floor and tabs"), on `agent/mobile-foundation` 5c41bac with `agent/pos1-floor-server` d53c9b9 (PR 357) merged in.

This commit has the acceptance lines, the interfaces and failing tests, with stubs that only throw "POS2: ... is not built yet". No implementation. The Builder fills the stubs and writes the screens until every test below passes, without changing a test's meaning (a test that is wrong goes back to the Tester with the reason).

Scope: only POS1's routes (packages/api/src/venue-floor-contract.ts) and the existing `GET /api/v1/venues`. No card payments, no checkout, no food and drinks, no table or rate setup (that stays on the web venue app). The web venue Floor and Tabs pages on `origin/dev` are still placeholders; their text ("Every table, who is on it and for how long. Start and stop table time from here." and "Open tabs ... table time") plus the POS2 slice is the whole scope.

## Acceptance lines and the tests that cover them

| # | Line | Tests |
| --- | --- | --- |
| A1 | A staff account sees only its venues; a player account sees no venue entry at all. Venue mode is behind the build flag. A venue that answers not-found (removed from the staff) clears the floor. | pos2-entry (all 8), pos2-poller "not-found clears the floor". |
| A2 | The floor shows what it last loaded at once, then refreshes every 5 s in the foreground and never in the background (PH1's poller pattern). | pos2-poller (the other 12). |
| A3 | Start, end and move each show the server's answer; a refused action ("table in use", "rate inactive") shows a plain line and changes nothing on screen. A write with no answer is never sent twice. One action at a time. Only POS1's routes and bodies. | pos2-actions (12 A3). |
| A4 | A clock on screen and the server's running total agree to the cent at a fixed clock (unit tests on the display helpers), across a peak boundary, whatever the phone's own clock says. | pos2-money (14). |
| A5 | Offline: the floor keeps the last data with "Offline, last updated <time>" and every action button is disabled (no queued actions). | pos2-offline (4), pos2-actions "nothing is sent offline". |
| W | Screens are wired to the tested modules; dark kit colours only. | pos2-screens (6 W). |
| K | Tab and player names (customers' names) never reach logs, Sentry or device storage. | pos2-screens K. |

Count at this commit: 59 new tests, all in apps/mobile. Three pass on the stubs and stay as guards (FLOOR_POLL_MS is 5000; the client names no table or rate route; no venue file logs or stores names). 56 fail. The behaviour tests were checked against a throwaway reference build of the seven lib/venue modules (not committed): all 54 tests that need no screen file passed there, so a failure means missing code, not a wrong test. The 5 screen tests fail until the screens exist.

Run: `cd apps/mobile && node --conditions=react-server --test tests/pos2-*.test.ts` (react-server is needed by other phone-foundation tests, not these).

## Interfaces the Builder implements

All logic modules are plain `.ts` with no React Native import, so Node runs them. Only `use-floor.ts` and the `.tsx` files touch React or Expo. Stubs are in apps/mobile/lib/venue.

- `flag.ts`: `venueModeFrom(raw)` true only for "1" or "true" (any case, trimmed). `venueModeOn()` reads `process.env.EXPO_PUBLIC_VENUE_MODE` by that exact name (Expo inlines it).
- `client.ts`: `createFloorClient(api)` over lib/api.ts, every call `auth: "required"`: `myVenues` (GET /venues), `floor`, `tab`, `startTableTime` (body passed as is, nothing added), `endTableTime` (no body), `moveTableTime` (`rateId` left out when not given), `openTab`, `renameTab`. Ids through `route`. No table or rate routes.
- `entry.ts`: `venueEntry({ flagOn, signedIn, venues })`, `venueListView(reply)` (by name, role in words), `floorPath`, `tabPath`, `VENUE_ENTRY_LABEL` "Venue staff", `VENUE_HOME` "/venue", `NO_VENUES`.
- `format.ts`: `formatCents` (by hand; "$" for CAD and USD, else "12.50 EUR"; TypeError on anything but whole cents of 0 or more), `elapsedText` (h:mm, rounded down), `venueClock(ms, timezone, hour12)` (the venue's zone, by hand, "9:42 PM" / "21:42"), `rateText`.
- `floor-view.ts`: `serverNow(asOf, receivedAtMs, phoneNowMs)`, `shownTableTimeCents` (tableTimeSoFarCents from the snapshot), `floorView(received, phoneNowMs, hour12)`, `tabView({...})`, `freeTables(reply, exceptTableId)`, `CLOSE_TAB_LATER`.
- `poller.ts`: `FLOOR_POLL_MS` 5000, `createFloorMemory()` (get, set, forget, clear; memory only), `createFloorPoller({ venueId, read, appState, memory, onChange, now?, setInterval?, clearInterval?, pollMs? })` with `tick`, `refresh`, `snapshot`, `start`, `stop`. Snapshot: `{ venueId, received, load, online, lastGoodMs, message }`; load loading/ready/gone/signed-out/unavailable/error as the stub's comment says. Offline and timeout set `online` false and keep the floor. An older `asOf` never replaces a newer one. A started poller seeds from memory, so reopening shows the floor at once.
- `actions.ts`: `createFloorActions({ client, venueId, floor: { snapshot, refresh }, onChange? })` with `state`, `start`, `end`, `move`, `openTab`, `renameTab`; results `{ ok: true, note } | { ok: false, kind, message }`. Order of checks: busy (BUSY), offline (OFFLINE_NO_ACTIONS), floor not shown (NOT_LOADED), tab name by `checkFloorLabel` from @runout/domain/venue-floor (its own words, nothing sent), then the call. Success: note from `notes`, then one `refresh()`. Server refusal (any server error code, rate-limited included): the server's message, no refresh, nothing else changes. No answer (offline, timeout, bad-reply): UNSURE and one `refresh()`, never resent. `canAct(snapshot, busy)` and `freshnessLine(snapshot, hour12)` ("Offline, last updated 6:00 PM" on the venue's clock, at the server time of the last answer).
- `use-floor.ts` (new, not stubbed; nothing in Node can load it): `useFloor(venueId)` builds the client on the app's `api`, one app-wide `createFloorMemory()`, `createFloorPoller` with react-native's `AppState`, and `createFloorActions` over that poller. Clears memory on sign-out.

### Screens (new, not stubbed)

- `app/venue/index.tsx`: the account's venues from `myVenues` and `venueListView`; NO_VENUES when there are none; each row opens `row.path`.
- `app/venue/[venueId]/floor.tsx`: `useFloor`, `floorView`, a Start (free table: active rate picker, optional player name, optional open tab), Stop and Move (to one of `freeTables`) per row as `canStart`, `canEnd`, `canMove` and `canAct` allow; an "Open a tab" form; open tabs listed with their totals, each opening `tabPath`; `freshnessLine` at the top; the action note in a polite live region. A gone, signed-out or unavailable floor shows its message and no floor.
- `app/venue/[venueId]/tab/[tabId].tsx`: reads the tab (`client.tab`), shows `tabView`, rename (through `renameTab`), a Close tab button shown and disabled with CLOSE_TAB_LATER.
- `app/(tabs)/me.tsx`: one "Venue staff" row from `venueEntry({ flagOn: venueModeOn(), ... })` after a `myVenues` read, linking to `/venue`.

Clocks on screen tick once a second from the last reply (`floorView` at the phone's now); money only ever comes from the snapshot through `shownTableTimeCents`.

## Decisions taken here (small, decided and documented)

- The floor cache is memory only, never on the device: tab names are customers' names, and a lost or shared staff phone should not keep them. "Shows what it last loaded at once" holds for reopening within the app's run, not after a restart.
- Offline starts at the first read with no answer (5 s), not after several. Table time is money; a button that sends into a dead connection is worse than a button that waits one poll.
- Times on the venue screens are the venue's time zone (`FloorReply.timezone`), not the phone's: the floor is at the venue.
- Totals use the server's clock carried forward by the phone's elapsed time (`serverNow`), so a phone with a wrong clock shows the server's numbers.
- A refused action does not refresh the floor itself; the next poll does (at most 5 s). The acceptance says a refusal changes nothing on screen.
- A write that got no answer is not sent again by the phone, because POS1's writes take no idempotency key (see Q2). Staff see UNSURE and the floor read again.
- One action at a time per floor screen.

## Open questions (for the lead)

- **Q1 (route the phone can't reach).** The phone calls `EXPO_PUBLIC_RUNOUT_API_URL`, the events app (runout-dev). POS1 sends floor paths to `handleVenueFloor` only in apps/venue's `/api/v1` route; apps/events' route passes `/api/v1/venues/...` to `handleVenue`, which has no floor routes, so the phone gets 404 (it reads that as "This isn't available yet"). Either POS1 adds the same `isVenueFloorPath` dispatch to apps/events' route, or venue mode gets its own base address for an apps/venue deployment (none is listed for QA). Unit tests use fakes, so this only blocks the QA walk.
- **Q2 (rule POS1 lacks).** POS1's writes take no Idempotency-Key. A lost reply to "Open a tab" followed by a second tap makes two tabs; a lost start is safe (the second answers TABLE_IN_USE). Should POS1 accept an Idempotency-Key on `POST /tabs` and `POST /table-time` so the phone can resend safely, as the save route does? Until then the phone never resends.
- **Q3 (Sunny, already S-4).** Venue mode behind `EXPO_PUBLIC_VENUE_MODE`, off in the store build, is the plan's assumption; this slice builds on it.

## Needs a QA walk (can't be checked in Node)

1. A staff account on runout-dev with the flag on: Me shows Venue staff; a player account doesn't (needs Q1).
2. Floor on a 375 pt screen: start on a free table, the clock runs, stop shows the amount, move to a free table; a second phone (or the web, once it exists) sees the change within about 5 s.
3. Two phones start the same table: one gets it, the other shows "That table is already in use." and nothing changes.
4. Airplane mode: "Offline, last updated <time>", every button disabled; back online, nothing is sent by itself.
5. Background the app for a minute: no floor reads in the server log while away; one read on return.
6. Screen reader announces the action note; dark kit look matches the director screens.
