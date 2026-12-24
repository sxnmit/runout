# DMS3 contract: the Sign-ups tab

Test-first slice. Written by the Team C Tester, 2026-12-23, from /tmp/team/phone-slices.md v2 ("Director mode build slices" > DMS3), on `agent/dms1-director-core` 089cb24, server routes as on `origin/dev` 5d7edf0 (packages/api/src/server/signup-admin.ts and client.ts).

This commit has the acceptance lines, the interfaces and failing tests, with stubs that only throw "DMS3: ... is not built yet". No implementation. The Builder fills the stubs until every test below passes, without changing a test's meaning (a test that is wrong goes back to the Tester with the reason).

## Acceptance lines and the tests that cover them

| # | Line | Tests |
| --- | --- | --- |
| A1 | Closing sign-ups stops new sign-ups on the public page; reopening keeps the cap the director set. Spots typed but not saved go with the open tap (#161). Bad spots send nothing and say why. | dms3-controller: closing and reopening; #161 typed spots; bad typed spots; settings before load; team event. dms3-view: spots field. domain director-signup-settings (all), director-moves DMS3 check. |
| A2 | Lowering the cap below the confirmed count never removes anyone; raising it moves people up from the waiting list oldest first, and the list marks them Moved up. | dms3-view: lowering the cap; raising the cap; removing a confirmed player. dms3-controller: Move up, Remove and Restore. |
| A3 | Remove then Restore puts the player back where the server says; actions on a wrong key or a sign-up that isn't this event's are refused with the server's words. | dms3-view: Restore. dms3-controller: not this event's; wrong key; change refused for the key. |
| A4 | Rush (D11): 50 sign-ups in a minute all appear within two polls, the list never jumps under the director's finger, at most one read at a time, poll every 6 s (web POLL_MS), no faster. | dms3-controller: poll runs at 6 s; second refresh skipped; read before a change dropped; D11 rush; poller skips a busy tick; offline read. dms3-view: unchanged list answers the same view; new sign-ups land at the end. |
| A5 | Check-in (D15) works offline through DMS1's queue; F3 marks the rating "confirmed by the director". | dms3-later (todo until agent/252-check-in merges; F3 has no field yet). Add to event through the same queue: dms3-controller "Add to event". |
| A6 | Two "Alex W." rows show the duplicate badge (D18). | dms3-later (todo until agent/166-duplicate-names merges). |
| A7 / P | Phone, email and Fargo ID are shown only to the director, on this tab, and never logged, stored on the phone, put in an address, a body, a message, an export, Sentry, a share or the clipboard. | dms3-privacy (all), dms3-controller "Add to event" (no contact details in the stored or saved copy), dms1-secrets (now also scans the new director files). |
| R | Row actions match the web tab. | dms3-view: sections; row actions; already in the player list; cancelled after being added; locked. |
| W | The tab is wired to the tested modules (source checks; the look is the QA walk). | dms3-screens. |

Count at this commit: 60 new tests. apps/mobile: 48 (dms3-view 15, dms3-controller 18, dms3-privacy 6, dms3-screens 6, dms3-later 3 todo). packages/domain: 12 (director-signup-settings 11, the web suite pointed at the moved file, plus 1 move check in director-moves). On the stubs 4 mobile tests pass and stay as guards (the 6 s constant, the three privacy source scans), 3 are todo, 41 fail; in domain all 12 fail. The behaviour tests were checked against a throwaway reference build (not committed): every non-screen test passed there, and the D15 test passed with agent/252-check-in's signup.ts applied, so a failure means missing code, not a wrong test.

## Interfaces the Builder implements

Logic modules are plain `.ts` with no React Native import, so Node runs them. Only `use-signups.ts` and the `.tsx` files touch React or Expo.

### Move: packages/domain/src/director/signup-settings.ts (export `@runout/domain/director/signup-settings`)

Move apps/events/lib/signup-settings.ts here unchanged in behaviour (`SignupSettings`, `SaveIo`, `spotsRefused`, `capFromSpots`, `toggleOpen`, `settingsSender`; its internal `Saved` type is exported as `SettingsSaved`). apps/events/lib/signup-settings.ts then imports from the new path and keeps no copy (director-moves checks); delete apps/events/tests/signup-settings.test.ts, whose copy is now packages/domain/tests/director-signup-settings.test.ts. This file is not in the slice table: the shared rule "move, don't copy, pure web logic" puts it here, and DMS3 owns the move (small decision, below).

### apps/mobile/lib/director/signup-server.ts

`SignupServer` (`list`, `settings`, `status`) and `createSignupServer({ origin, fetch?, timeoutMs? })` over `signupsFromServer`, `signupSettingsOnServer`, `registrationStatusOnServer` from @runout/api/client, the same way server.ts wraps the event routes (origin from `apiBaseFromEnv()`, timeout `DEFAULT_TIMEOUT_MS`). Null origin: every call answers `{ status: "error" }` and sends nothing. The only app file that calls those three client functions (dms3-privacy checks).

### apps/mobile/lib/director/signups.ts

- Constants as in the stub: `SIGNUPS_POLL_MS` (6000), `LOADING`, `LIST_OFFLINE`, `CHANGE_NO_ANSWER`, `BUSY`, `LOCKED_STARTED`, `LOCKED_CANCELLED`.
- `contactLine(r)`: the web's line, `phone · email · Fargo N · Skill N · ID x`, missing parts left out.
- `parseSpots(text)`: `parseWhole(text, { min: 0, max: MAX_CAP })`; 0 means no limit (`capFromSpots`).
- `signupsView(t, list, previous?)`: sections `confirmed` and `waiting` in the server's line order (never re-sorted), `cancelled` = `cancelledByPlayers` (most recent first), `removed` = withdrawn with no `cancelledAt`. Each `SignupRow` has `inPlayers`, `playerId`, `place` (1-based on the waiting list, else null), `movedUp`, `actions`. Actions (web parity): confirmed: `add` (not in players, not locked), `remove` (not in players); waiting: `confirm` (labelled Move up), `remove`; removed: `restore`; cancelled by the player: `remove-from-players` when still in the player list and not locked, else none. `locked` = LOCKED_CANCELLED when `t.cancelled`, else LOCKED_STARTED when `t.status !== "setup"`, else null. `toAdd` = confirmed not in players, empty when locked. `spotsLeft` (null for no limit), `overCap`. With `previous`: a row whose content didn't change is the same object; a list that didn't change answers `previous` itself; `movedUp` is true for a row that was on `previous`'s waiting list and is now confirmed, and stays true while it stays confirmed; a view built without `previous` has no marks.
- `createSignupsController({ id, key, server })`: `state()` = `{ list, problem, notDirector, moving }`, `subscribe`, `refresh`, `toggle`, `setSpots`, `move`.
  - `refresh`: "skipped" while a read is on its way or after notDirector; "dropped" when a change of the director's started after the read was asked; "shown"; "offline" (keeps the list, problem LIST_OFFLINE); "refused" (wrong key: list null, notDirector true, problem = the server's words, nothing asked again).
  - `toggle(shownOpen, typed)` and `setSpots(spots)` go through `settingsSender` (#161) and read the list again after each save. Bad typed spots: `{ reason: "spots", message: "Spots: <error>" }`, nothing sent. Refused for spots (`spotsRefused`): reason "spots" with the server's words. Wrong key: "not-director" and the list is dropped. Other refusals: "refused" with the server's words. No answer: "no-answer", CHANGE_NO_ANSWER. Before the first list: "loading", nothing sent.
  - `move(registrationId, status)`: by id, one at a time (a tap while one is on its way answers "busy" with BUSY and sends nothing; `moving` is true meanwhile). After any answer the list is read again (that read is always sent, even while a poll is on its way). No answer is never retried (it may have gone through). After notDirector nothing is sent.
- `createPoller({ every, run })`: `start` runs at once, then every `every` ms; a tick while the last run is going is skipped; `start` twice keeps one loop; `stop` ends it.

### apps/mobile/lib/director/use-signups.ts

`useSignups(id, key, t): Signups` (`state`, `view`, `toggle`, `setSpots`, `move`). One controller per id and key, on `createSignupServer({ origin: apiBaseFromEnv() })`; a `createPoller` every SIGNUPS_POLL_MS while the tab is open and AppState is active (stopped in the background); each view built with `signupsView(t, list, previousView)` from a `useRef`, so rows keep their place. The list lives in this hook's memory only.

### Screens (QA walk; source checks in dms3-screens)

- `app/director/[id]/signups.tsx`: `useOpenDirectorEvent()` for the copy, key and `apply`; `useSignups`. Open switch (with `view.locked`'s words), spots field, "Add N to the event" (`apply(t => addRegistrations(t, view.toAdd))`), sections Confirmed / Waiting list / Cancelled by the player / Removed, the over-cap note, and the server's message on any refusal.
- `components/director/signups/settings.tsx`: the switch and the spots field (`parseSpots`, typed spots passed to `toggle`, `setSpots` on commit).
- `components/director/signups/row.tsx`: name, `contactLine`, place in line, "Moved up", "In the player list".
- `components/director/signups/actions.tsx`: the bottom sheet for one row, by `registration.id`: Add to event, Move up, Remove, Restore, Remove from players (`apply(t => removePlayer(t, playerId))`); buttons with `accessibilityRole="button"`.
- Add to event and Remove from players change the event only through DMS1's `apply` (its save queue, offline included), never a save of their own.

### After the web drafts merge (todo tests in dms3-later)

- D15: check-in calls `checkIn` (and `undoCheckIn`) from @runout/domain/signup through `apply`; the row shows "here". Drop the todo flag when agent/252-check-in is on dev.
- F3: "confirmed by the director" on the rating has no field in any draft. Needs a decision on where it lives (the phone only writes the event copy) before a test can be written; the todo test holds the place.
- D18: `SignupRow.sameName` (boolean), true when another sign-up on the list (confirmed or waiting) has the same name by `sameName` from @runout/domain/names. Drop the todo flag when agent/166-duplicate-names is on dev.

## Personal data rules the tests enforce

- The sign-up list (names, phones, emails, Fargo IDs) is read only with the director key, in the Authorization header, and only by lib/director/signup-server.ts.
- It is held in memory only: no DMS3 file writes device storage, and Add to event copies only name, rating, lives and the sign-up id into the event (addRegistrations), so the stored and saved copies hold no contact details. A wrong key drops the list the phone held.
- Addresses carry only the event id and the sign-up id; bodies carry only `{ open, cap }` or `{ status }`.
- No console, Sentry, share sheet or clipboard in DMS3 files; no message the director reads holds a contact detail.
- In the director area only the Sign-ups files touch `.phone`, `.email`, `fargoId` or `contactLine`.
- Server side (already on dev): packages/api/tests/signup-admin.test.ts "the request log and the error report never hold a name, phone, email, Fargo ID or registration id".

## Decisions taken here (small, decided and documented)

- signup-settings.ts moves to packages/domain/src/director/ (DMS3 owns it), so phone and web share the #161 rule.
- The list is not cached on the phone, so contact details never sit in device storage. Cost: after the app is killed offline, the tab shows "Loading sign-ups" until it is back online. Add to event and check-in still work offline from a list loaded earlier in the session.
- Web parity on row actions: Move up (confirm) on waiting rows; no "move a confirmed player back to the waiting list" button (the server allows it; the web offers none). Confirm, Restore and Remove stay after the start, as on the web.
- A poll answer asked before a director's change came back is dropped rather than shown, so a row never flicks back.
- Moved up marks stay while the tab is open and clear when it is opened again.

## Needs a QA walk (can't be checked in Node)

1. A1 on the Expo web export against runout-dev: close sign-ups on the phone, the public join page refuses; reopen, the cap is the one set; type spots and tap open at once, the spots stick.
2. A2 lower the cap below the confirmed count: nobody leaves, the over-cap note shows; raise it: the right people move up, marked Moved up.
3. A3 Remove then Restore a player; the row returns where the web director shows it.
4. A4 rush: sign up 20 or more from a second browser while the tab is open; rows appear at the bottom, nothing moves under a finger holding a row's sheet open, the sheet acts on the person it was opened for.
5. Offline: airplane mode with the tab open shows LIST_OFFLINE over the last list; Add to event shows Saved offline and saves on reconnect.
6. Phone and email visible on the Sign-ups tab only, not on Players, Round, Payouts or any player screen; nothing private in the browser console or network log beyond the list response.
7. Readable on a 375 pt screen, sheet buttons reachable by a screen reader.
