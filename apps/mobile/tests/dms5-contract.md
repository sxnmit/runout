# DMS5 contract: payouts, paid and finish

Test-first slice. Written by the Team C Tester, 2026-12-23, from /tmp/team/phone-slices.md v2 ("Director mode build slices" > DMS5), on `agent/dms1-director-core` 089cb24. Money rules: `packages/domain/src/engine.ts`, `money.ts` and `lifecycle.ts` as on that commit (same as `origin/dev` 5d7edf0). The web reference is `apps/events/components/director.tsx` (PayoutsTab, finishPreviewOf, useStillPlaying, applyAndForget), `event-actions.tsx` (LeftRunningBanner, the finish card) and `ui.tsx` (WinnerBanner).

The rule for this slice: the phone does exactly what the web director does with money today. Same domain functions, same rounding, same words, nothing new. The app takes no payment and sends none (F-10): a paid toggle is a note that money was taken at the door, and deposit to hold is a note only.

This commit has the acceptance lines, the interfaces, failing tests and stubs that only throw "DMS5: ... is not built yet" (constants are left empty). No implementation. The Builder fills the stubs until every test passes, without changing what a test means (a test that looks wrong goes back to the Tester with the reason).

## Acceptance lines and the tests that cover them

| # | Line | Tests |
| --- | --- | --- |
| A1 | Payouts on the phone equal the web's for the same event, over 8 pot sizes, including the half dollar that rounds to 1st and the leftover dollars of an early split. | dms5-payouts: 8 pot fixtures (domain `payouts` unchanged, hand-worked numbers, header pot = `directorPot`); the three lines; paid amounts recorded after an entry change; ended-early split and leftover; deposit note; paid toggle moves Collected and Still owing. domain director-pot (all). |
| A2 | "12.5", "1e3", negative and over-limit amounts are refused with the web's words; nothing saves. Locked once finished. | dms5-payouts: field rules; 16 typo cases; refused amount saves nothing; accepted forms; empty or same value is no change; a good amount saves once; locked once finished. |
| A3 | Paid toggles save and are never shown to players or put in exports. | dms5-paid (all). |
| A4 | Finish refuses a winner who isn't in the event, or a runner-up when 2nd isn't paid, with `finishRefusal`'s words. Places and money show before the confirm. | dms5-finish: preview; no preview; refusal is finishRefusal; winner not in or out; runner-up with no 2nd place; runner-up rules; nothing picked; setup and cancelled; one player left; note too long. |
| A5 | After finish the event is "done", the live view shows the winner, and My sign-ups on a player phone moves it to past. | dms5-finish: saves once as finishWith; live view and My sign-ups; result panel. |
| A6 | The 12-hour banner appears on an event left running and each of its three buttons does what the web does. | dms5-left-running (all). |
| W | Screens are wired to the tested modules, work out no money themselves, change the event only through apply, and name no payment service. | dms5-screens (all). |

Count at this commit: 72 new tests (68 in apps/mobile: payouts 35, finish 13, left-running 7, paid 7, screens 6; 4 in packages/domain: director-pot). 6 pass on the stubs and stay as guards: the web's export files carry no paid status, no player screen reads a paid flag, the Payouts tab works out no money, no screen has its own store or server, no payment service is named, and the domain export entry. 66 fail. Every behaviour test was checked against a throwaway reference build (not committed): all 65 non-screen mobile tests and the 4 domain tests passed there, mobile typecheck was clean, and the web's own pot test passed, so a failure means missing code, not a wrong test. Run: `node --test --test-concurrency=1 tests/dms5-*.test.ts` in apps/mobile, `node --test tests/director-pot.test.ts` in packages/domain.

## Interfaces the Builder implements

All three modules are plain `.ts` with no React Native or Expo import, so Node runs them. Screens change the copy only through `useOpenDirectorEvent().apply(step, opts)` and the shell's Undo (DMS1), never `store.save`.

### packages/domain/src/director/pot.ts (export `@runout/domain/director/pot`, already in package.json)

`directorPot(t)` = `payouts(t).expected`, `publicPot(t)` = players x current entry, moved from `apps/events/lib/pot.ts` unchanged. After the move the web file imports from `@runout/domain/director/pot` and keeps no copy (a re-export is fine); the web's `tests/pot.test.ts` keeps passing.

### components/director/payouts/payouts-view.ts

- `payoutsView(t)`: `payouts` (the domain object, unchanged), `pot` (`directorPot`), `places` (1st place / 2nd place, null when split), `split` ("Each of N gets", each, the web's "<names> split $P." line with " $L doesn't split evenly. Settle it yourself." when L > 0), `lines` (the web's entries label, "Your cut", "Collected so far (P of N)"), `otherFeeNote`, `owingNote`, `locked` (done), `lockedNote`, `newEntryNote`, `deposit` (on, canToggle in setup only, DEPOSIT_NOTE).
- `SETTING_FIELDS`: the web's labels and parseWhole rules. Entry and cut are `{ money: true, max: MAX_ENTRY }` ($10,000), as the web's lives Payouts tab and the engine's checkFee. `MAX_DOLLARS` is the team events' limit (DMS7), not used here.
- `settingChange(t, field, text)`: `none` for an empty field or the same value, `error` with parseWhole's own words, `save` with the value and an `updateSettings` step. `fieldLocked(t, field)`: entry, cut and 1st % once done; tables never.
- `paidRows(t)` (event order, "Paid" / "Not paid"), `paidStep(id, paid)` = `setPaid`, `PAID_OPTS` = `{ undoable: false }` (the web's), `depositStep()`.
- `LOCKED_NOTE`, `NEW_ENTRY_NOTE`, `DEPOSIT_NOTE`: the web's sentences.

### components/director/finish/finish-view.ts

- `finishPreview(t)`: the web's `finishPreviewOf` (players still in by name, first and second from payouts, last one out, `refusal` = `finishRefusal`), null unless running and not cancelled.
- `finishPick(preview, winner, runnerUp)`: as the web's finish card: the only player still in is the winner with no runner-up; no 2nd place means no runner-up is saved; `problem` is the refusal plus a full stop, hidden while nothing is picked; `canFinish` needs no refusal and a winner; `onlyLine` is the web's sentence.
- `finishStep(winner, runnerUp, note)` = `finishWith` (the note goes through the engine's cleanReason, REASON_MAX 140).
- `finishHeading`, `winnerLabel`, `runnerUpLabel`, `FINISH_INTRO`, `NOTE_LABEL`, `NOTE_PLACEHOLDER`, `UNDO_NOTE`: the web's words.
- `resultView(publicCopy)`: the web's WinnerBanner (winner, runner-up, note; or the early split with "Play stopped with N players still in. They split the prize." and the reason). This is the "results panel when done". The results files and summary (the web's ResultsPanel) are DMS6's export.

### components/director/finish/left-running.ts

- `showLeftRunning(t, now, since)` = `leftRunning`. `LEFT_RUNNING_TITLE`, `LEFT_RUNNING_TEXT`: the web's.
- `bannerActions(id)`: Finish it (`/director/<id>/finish`), End early (`/director/<id>/manage?ask=end`, DMS6's end-early question), Still playing (no route).
- `forgetsStillPlaying(before, after)`: the web's applyAndForget rule (a change that makes the event done, or reopens it after a cancel).
- `stillPlayingName(id)` = `runout_still-playing.<id>` (the web uses `runout:still-playing:<id>`; colons are not safe in the phone's file names). `createStillPlaying(copies)` keeps the time in DMS1's copy store as a plain number; a value that isn't a time reads as null (the web's `Number(raw) || null`).

### Screens and small edits outside the owned files

- `app/director/[id]/payouts.tsx` (DMS1 stub today): result panel (`resultView`), places or split, the three lines and notes, paid rows with a toggle each (`apply(paidStep(...), PAID_OPTS)`), the four fields (`SETTING_FIELDS`, `settingChange`, `fieldLocked`, disabled with LOCKED_NOTE when locked), deposit button. It calls no money function itself (the test bans `payouts(`, `Math.round`, `parseWhole(`, `Number(` and the like there).
- `app/director/[id]/finish.tsx` (new): the finish card from `finishPreview` / `finishPick`, pickers for winner and runner-up, note field, Finish it disabled unless `canFinish`, `apply(finishStep(...))`, then back to Payouts.
- `components/director/finish/left-running-banner.tsx` (new): `LeftRunningBanner`, shown by `app/director/[id]/_layout.tsx` above every tab (one line in DMS1's shell). It reads the time through `createStillPlaying` on the copy store from `lib/director/device.ts` (add one export there; only device.ts may name a storage), and forgets it when the copy held here changes in a way `forgetsStillPlaying` names.
- `lib/director/store.ts` `remove`: also remove `stillPlayingName(id)` from the copy store (one line, the web's removeLocal does the same). The left-running test checks it through `removeFromDevice`.

## Decisions taken here (small, decided and documented)

- Entry and cut are limited to MAX_ENTRY ($10,000), as the web's lives Payouts tab and the engine. The slice text named MAX_DOLLARS; that is the team events' limit.
- Money is whole dollars everywhere; there are no cents to round. "Leftover cents" in the slice is read as the two places the web rounds: 1st gets `Math.round` of its share (a half dollar goes to 1st, 2nd gets the rest), and an early split leaves whole dollars for the director to settle by hand. Both are tested.
- Paid toggles stay outside the Undo history. Undo restores play with each continuing player's latest receipt, including corrections on another device. Once finished, an earlier payment at a different fee is locked to keep the prize and house share fixed. The player list, payouts and check-in use the same rule and show the reason. Current-price payments can still be recorded or corrected.
- "Still playing" is forgotten when the copy held here becomes done, or is reopened after a cancel, whoever made the change. The web forgets only on changes made in that tab; on the phone the watch is in the shell, so a laptop's finish also clears it. Harmless either way; change it back if review prefers the web's exact trigger.
- The banner's End early goes to DMS6's manage screen. If DMS5 merges before DMS6, End early has nowhere to go: merge DMS6 first, or hide that one button until it lands (lead's call, not a money rule).

## Open questions (money rules the domain lacks; not guessed, no test written)

1. **Places beyond 2nd.** The domain pays 1st and 2nd only (`firstPct`, the rest to 2nd). If directors want 3rd/4th place payouts, that is a new money rule for the engine and the web first.
2. **A record that prizes were handed out, or refunds on a cancel.** The domain records who paid an entry and what they paid, nothing about money paid out or given back. The phone shows "Collected so far" only. Anything more is a new rule.

## Covered elsewhere

- D6 "typed spots kept" is the sign-up cap: DMS3.
- Export files (games CSV, standings CSV, summary) come to the phone in DMS6; A3 here pins only that the web's export functions carry no paid status or amounts.
- End early's own preview and confirm: DMS6.

## Needs a QA walk (can't be checked in Node)

1. A1 side by side: the same event open in the web director and on the phone shows the same pot, 1st, 2nd, cut and collected.
2. A2 on a device: type "12.5" in Entry, leave the field: the reason shows under it, the chip stays Saved, nothing in the server log.
3. A3 toggle paid on the phone; the laptop's Players tab shows it within one poll; the live view on a second phone shows nothing about it.
4. A4/A5 finish from the phone: the live view on a second phone shows the winner within about 6 s; a player phone's My sign-ups lists it as finished.
5. A6 with an event whose last change is over 12 hours old (seed one on runout-dev): banner shows; Finish it opens Finish; Still playing hides it and it stays hidden after the app is killed and reopened.
6. Pickers, toggles and the locked note readable on a 375 pt screen and announced by the screen reader.
