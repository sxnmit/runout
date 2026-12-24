# DMS6 contract: event lifecycle, export and player data

Test-first slice. Written by the Team C Tester, 2026-12-23, from /tmp/team/phone-slices.md v2 ("Director mode build slices" > DMS6), on `agent/dms5-payouts` 7fe5115 (DMS1 + DMS5 built). Rules: `packages/domain/src/lifecycle.ts` and `engine.ts` (`cancelTournament`, `reopenEvent`, `endEarly`, `splitPrize`, `payouts`, `confirmsDelete`, `cleanReason`, `REASON_MAX`) as on that commit (same as `origin/dev` 5d7edf0). The web reference is `apps/events/components/event-actions.tsx` (EventActions, CancelledBanner), `director.tsx` (endPreviewOf, the "This event" wiring), `components/results.tsx` and `results-export.ts` (ResultsPanel and the files), and `lib/use-event.ts` / `lib/store.ts` (removeHere, deleteEverywhere, deleteCloud).

The rule for this slice: the phone does exactly what the web director does today. Same domain functions, same server and database calls, same words, nothing new. D13 (remove a player's data on request) is not in this commit: it is blocked on F-8 (see open questions).

This commit has the acceptance lines, the interfaces, failing tests and stubs that only throw "DMS6: ... is not built yet" (constants are left empty). No implementation. The Builder fills the stubs until every test passes, without changing what a test means (a test that looks wrong goes back to the Tester with the reason).

## Acceptance lines and the tests that cover them

| # | Line | Tests |
| --- | --- | --- |
| A1 | Cancel takes an optional reason (cleaned to one line, at most `REASON_MAX`), shows the cancelled banner on the director screens and the live view, and blocks play until Reopen. Reopen puts it back as it was. Offline, both wait and save on reconnect like any change. | dms6-cancel (all 10) |
| A2 | End early previews the names, prize, each share and leftover before the confirm, and the saved result is the web's `endEarly` (payouts' split pays exactly the preview). | dms6-end-early (all 6) |
| A3 | Delete only goes ahead when the typed name matches (`confirmsDelete`); it deletes on the server first, then the phone drops the copy, the key and Still playing; the live link then shows the event was deleted. Every refusal keeps everything and says why in the web's words. | dms6-delete: words; question; delete once then drop; wrong key; no such event; refusals; busy retry; waits for a save on its way; not on this phone. |
| A4 | Export files contain no phone, email, paid status, money amounts, seed or key (fixture with all of them set), spreadsheet formula characters are escaped, and the files are the web's byte for byte. | dms6-export: web's files; nothing private; formulas; Fargo IDs read; no sign-ups / failed read; section words; summary. domain director-results-export (all). |
| A5 | The share sheet gets the CSV file itself (name, text, text/csv), and the summary as text; a sheet that can't open says so. | dms6-export: share file and text; dismissed and failed. The real sheet on iOS and Android is QA walk 4. |
| A6 | Delete while offline says it needs a connection and does nothing (it is not queued). | dms6-delete: no connection (thrown and no-code); no database address. |
| A7 | The manage screen's menu is the web's "This event" section; the left-running banner's End early opens the end-early question; Remove from this phone asks the web's question, then takes copy, key and Still playing off the phone and sends nothing. | dms6-manage (all 7) |
| K | The key reaches `delete_event` only as `p_key`, is never printed and never in plain storage. | dms6-delete: K. DMS1's dms1-secrets also scans the new director files. |
| W | Screens are wired to the tested modules, work out no rule themselves, change the event only through apply, and delete only through lib/director/delete.ts. | dms6-screens (all 9) |

Count at this commit: 63 new tests (54 in apps/mobile: cancel 10, delete 13, end-early 6, export 9, manage 7, screens 9; 9 in packages/domain: director-results-export). 3 pass on the stubs and stay as guards: the DMS6 logic files import no React Native or Expo, the export view reads no phone/email/paid/money/seed field, and the domain export entry. 60 fail. Every behaviour test was checked against a throwaway reference build (not committed): all 45 non-screen mobile tests and all 9 domain tests passed there (the move test once the web file re-exports from the domain), mobile and domain typecheck were clean, and the web's own `tests/results-export.test.ts` (16) passed through the re-export, so a failure means missing code, not a wrong test. DMS1 and DMS5 tests (116) still pass. Run: `node --test --test-concurrency=1 tests/dms6-*.test.ts` in apps/mobile, `node --test tests/director-results-export.test.ts` in packages/domain.

## Interfaces the Builder implements

All three logic modules are plain `.ts` with no React Native or Expo import, so Node runs them. Screens change the copy only through `useOpenDirectorEvent().apply(step)` and the shell's Undo (DMS1), never `store.save`.

### packages/domain/src/director/results-export.ts (export `@runout/domain/director/results-export`, added to package.json)

Move `csvCell`, `csvFile`, `fargoIdsFrom`, `GAMES_HEADER`, `gameRows`, `STANDINGS_HEADER`, `standingRows`, `summaryText`, `exportFileName` from `apps/events/components/results-export.ts` unchanged (imports become `../engine.ts` and `../signup.ts`). After the move the web file re-exports from `@runout/domain/director/results-export` and keeps no copy; the web's `tests/results-export.test.ts` keeps passing (it may move to packages/domain/tests).

### components/director/manage/manage-view.ts

- `MENU_LABEL` ("This event"), `manageMenu(t)`: the web's buttons in order. Cancelled: Reopen the event. Otherwise Finish the tournament (href `/director/<id>/finish`, DMS5's screen) and End early while running, Cancel the event unless done. Then Remove from this phone and Delete the event (danger). `startQuestion(t, ask)`: "end" only for `ask === "end"` on an event that can be ended, else "menu".
- `cancelQuestion(t)`, `cancelStep(reason)` = `cancelTournament` (the web's lives cancel), `reopenStep()` = `reopenEvent`, `cancelledBanner(t)` (title, the web's sentence with the reason in curly quotes, "Reopen the event"; null when not cancelled).
- `endPreview(t)` = the web's `endPreviewOf` (null unless running and not cancelled), `endQuestion(t, preview)` (the web's words, `namesList` "A, B and C"), `endStep(reason)` = `endEarly`.
- `removeQuestion(saved)`: only here when `rev` is 0 or missing (the web's `published`), the stays-online line and `offerLink` otherwise, the unsent warning when online. `removedLine(name)`, `removeHere({ store }, id)`: `store.remove` (copy, key, list line, Still playing, per DMS1 and DMS5) and the web's line. Sends nothing.
- `deleteQuestion(saved, typed)`: heading, text, the money-held warning (`payouts(t).collected`), the unsent note (online only), "cancel it instead" (not cancelled, not done), the confirm label, `ready` = `confirmsDelete`, Delete forever / Deleting / Keep it.

### lib/director/delete.ts

- `DeleteRpc` (supabase-js's `rpc` narrowed to `delete_event(p_id, p_key)`), `DeleteResult`, `SAVE_WAIT_MS` (250), `SAVE_WAIT_TRIES` (40), the web's `DELETE_*` sentences, `deletedLine(name)`.
- `deleteEverywhere({ store, sync, rpc, wait? }, id)`: not on this phone = `NOT_HERE`, nothing sent. Waits while `sync.state(id).status` is "saving" (the web's 40 x 250 ms), else `DELETE_BUSY`. Then reads the answer as the web's `deleteCloud`: no error = deleted; "wrong key"; "no such event" = only this phone had it; no code or a throw = unreachable; `PGRST202` = not set up; `40P01`, `57014`, `55P03` = busy, tried once more. Deleted or no such event: `store.remove(id)` and `deletedLine`. Anything else keeps everything. `rpc` null (no database address in this build) = unreachable. Never queued, never retried later.
- `lib/director/device.ts` (not stubbed: Node can't load it) adds one export giving the app's `DeleteRpc` from `authClient()` (lib/auth.ts), or null when this build has no database. That is the only place the delete meets a client.

### components/director/export/export-view.ts

- `needsFargoIds(t)`, `loadFargoIds(read, t, key)`: reads the sign-up list once (`signupsFromServer` in the app, the key in its Authorization header) only when a player came from a sign-up; keeps only `fargoIdsFrom`. Any answer but a list is "failed" with no IDs.
- `exportFile(t, kind, ids)`: `{ kind, name: exportFileName, text: csvFile(gameRows | standingRows), mime: "text/csv" }`.
- `exportView(t, fargo)`: null in setup; the web's ResultsPanel words, with "Share games list (CSV)", "Share standings (CSV)" and "Share summary" for the web's Download and Copy buttons; "Reopen this screen" for "Reopen this tab".
- `FileSharer` (`shareFile`, `shareText`), `SHARE_FAILED`, `shareExport(sharer, file | { summary })`: null when the sheet opened or was dismissed.
- The app's `FileSharer` is one new file under components/director/export (writes the CSV to the cache folder with expo-file-system and opens the share sheet; see open question 2).

### Screens and small edits outside the owned files

- `app/director/[id]/manage.tsx` (new): the menu, the cancel / end early / remove / delete questions from manage-view, the delete through `deleteEverywhere`, then back to `/director` with the line; the Results section from export-view. Reads `?ask=` with `useLocalSearchParams` and opens with `startQuestion`. It calls no domain rule itself (the test bans `cancelTournament(`, `endEarly(`, `confirmsDelete(`, `payouts(`, `csvFile(`, `.rpc(`, `delete_event`, `store.remove` and the like there).
- `components/director/manage/cancelled-banner.tsx` (new): `CancelledBanner` from `cancelledBanner(t)`, Reopen through `apply(reopenStep())`. Shown by `app/director/[id]/_layout.tsx` above every tab (one line in DMS1's shell), with a link to `/director/<id>/manage` in the shell header.
- `components/director/finish/left-running-banner.tsx` (DMS5): show End early again (drop the `SHOWN` filter), now that `/director/<id>/manage?ask=end` exists.

## Decisions taken here (small, decided and documented)

- The cancel reason is optional, as the web ("Reason, shown to players (optional)"). The slice text said "requires a reason"; the brief is to do what the web does. Flip it in both places if Sunny wants a reason every time.
- The phone keeps the web's lives cancel (`cancelTournament`), so a finished event can't be cancelled ("Delete it instead if it should go").
- Delete stays on the database function `delete_event`, as the web (slice F-9). The key goes in its `p_key`, the one place it leaves the Authorization header, over HTTPS, as the web does today.
- The phone reuses DMS1's `store.remove` for both Remove and Delete, so Still playing goes with them (DMS5 added that to `remove`).
- Results files are shared, not saved: "Share" replaces "Download"; the summary goes to the share sheet as text instead of the clipboard (no clipboard package in the lockfile).
- Remove on the manage screen says the web's "<name> was removed from this phone." (DMS1's index screen keeps REMOVED_NOTE).

## Open questions (not guessed, no test written)

1. **D13, remove a player's data on request (F-8).** No server route or domain rule exists for removing one registration's personal details, or for what a result keeps afterwards ("Removed player" stand-in or not), or who may ask. PIPEDA/Law 25 choices for Sunny. Not in this slice.
2. **expo-sharing is not in the lockfile.** Sharing a CSV file needs it on Android (React Native's own `Share` sends text only there; iOS can share a file URL). Adding `expo-sharing` (~58, SDK 58) changes package.json and the lockfile, which is the lead's call. Without it: iOS shares the file, Android shares the CSV as text.
3. **A delete route.** `packages/api` has `deleteEvent` but no `/api/v1` route, so the phone needs the database client for this one call. A `DELETE /api/v1/events/:id` with the key in the Authorization header would keep the key out of a body and let delete.ts use lib/api.ts. Logic migration's call; only delete.ts changes.
4. **DMS1's REMOVED_NOTE says "The event stays online"** even for an event the server never had (rev 0). The manage screen shows the web's only-here warning before the remove, but the index screen's line is wrong for that case. DMS1 follow-up.
5. **Another device deletes the event.** A save then answers "deleted" (DMS1 state `deleted`), and the phone keeps its copy and key until the director removes it. The web keeps its copy too. Whether the phone should drop it on its own is not decided anywhere.

## Covered elsewhere

- Finish with the real winner, and the Finish button's screen: DMS5.
- Sharing and copying the director link (the Remove question's offer): DMS2's share screen.
- Team events' cancel, delete and export: DMS7 (the shell shows team events "in a browser for now").
- The clear-after-a-year job (#94): server work outside the phone.

## Needs a QA walk (can't be checked in Node)

1. A1 cancel on the phone with a reason: the banner shows on every tab; the live view on a second phone and the web board say cancelled with the reason within one poll; the sign-up page refuses new sign-ups; Reopen brings it all back.
2. A2 End early from the menu and from the left-running banner (seed an event idle 12 h on runout-dev): the preview names, each share and leftover match the web director for the same event.
3. A3 delete with the wrong name typed (button stays disabled), then the right one: the live link shows the event was deleted, the event leaves "Events I run on this phone", the web director link no longer opens it.
4. A5 on an iPhone and an Android phone: Share games list opens the share sheet with a .csv attached that opens in Numbers / Sheets with accents right and formula names as text.
5. A6 airplane mode: Delete forever says it couldn't reach the server; turning the network back on deletes nothing.
6. Questions, banner and buttons readable on a 375 pt screen and announced by the screen reader; Keep it returns to the menu.
