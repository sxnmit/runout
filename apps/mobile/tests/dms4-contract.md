# DMS4 contract: run the event (draw, tables, results, undo)

Test-first slice. Written by the Team C Tester, 2026-12-23, from /tmp/team/phone-slices.md v2 ("Director mode build slices" > DMS4), on `agent/dms1-director-core` 089cb24. Engine: `packages/domain/src/engine.ts` as on that commit (same as `origin/dev` 5d7edf0). Lives is the only format (F-7); every game rule here is the engine's, never the phone's.

This commit has the acceptance lines, the interfaces, failing tests and stubs that only throw "DMS4: ... is not built yet". No implementation. The Builder fills the stubs until every test passes, without changing what a test means (a test that looks wrong goes back to the Tester with the reason).

## Acceptance lines and the tests that cover them

| # | Line | Tests |
| --- | --- | --- |
| A1 | Start with N players makes the same draw the web makes for the same event (shared engine, one fixture). | dms4-round: same draw as the web (2, 6, 7, 12 and 24 players); startStep is the engine's start; Start asks first. |
| A2 | Entering a winner frees the table and the next waiting match takes it; the result is on the server at once, so the live view and a second phone see it within one poll. | dms4-round: entering a winner frees the table; on the server at once; winnerStep is reportWinner; running view; draw record; waiting note; standings. |
| A3 | Undo of a result gives the same draw again (seeded), on this phone and after the laptop made the change. | dms4-sync: undo then the same result; laptop's change then undo on the phone. |
| A4 | A result entered offline is kept, shows "Saved offline", survives a restart and saves once when the connection returns (one Idempotency-Key, one write). | dms4-sync: offline result kept; survives killing the app and saves once. |
| C | A web save that got there first: the phone takes the server's copy, shows CONFLICT, no life is lost twice, and the director can enter the dropped result again. | dms4-sync: laptop entered the same match first; laptop entered another match first. |
| A5 | Adding a player after start is refused or allowed exactly as the engine says, with its words. Lives from `livesForRating`; adjust lives and remove before start through the engine. | dms4-players (all). |
| A6 | Match time on each table (D17). | **Not covered: waits.** `match-clock.ts` is on `agent/255-match-time`, not on dev or this base. Tests come with it. |
| A7 | Tables grid usable one-handed on a 375 pt phone with 12 tables. | dms4-round: 12 tables all filled; grid fits 320 to 768 pt. One-handed reach is the QA walk. |
| W | Screens are wired to the tested modules and change the event only through apply. | dms4-screens. |

Count at this commit: 42 new tests in apps/mobile (dms4-round 16, dms4-players 15, dms4-sync 6, dms4-screens 5). Two pass on the stubs and stay as guards (the tabs use no store, sync or server of their own; no setPaid on the Players tab). 40 fail. Every behaviour test was checked against a throwaway reference build (not committed): all 37 passed there, so a failure means missing code, not a wrong test. Run: `node --test --test-concurrency=1 tests/dms4-*.test.ts` in apps/mobile.

## Interfaces the Builder implements

Both modules are plain `.ts` with no React Native or Expo import, so Node runs them. Screens change the copy only through `useOpenDirectorEvent().apply(step)` and the shell's Undo (DMS1), never `store.save` (NOTES, DMS1 Builder).

### components/director/round/round-view.ts

- Types `Side`, `MatchRow`, `TableCell`, `PlayedRow`, `DrawRecord`, `StandingRow`, `RoundView`.
- `roundView(t)`: `phase` (`cancelled` over the status), `round`, `canReport` (running and not cancelled), `tables` (the configured tables plus any higher numbers still in play after reducing the limit, table 1 first, each the engine's `matchesOnTables` match or null; all null once play stopped), `waiting` (`matchesWaiting` order, empty once play stopped), `waitingNote` (the web's "Everyone in round N has been called. Round N+1 is drawn when these matches finish." while running with nobody waiting), `played` ("winner beat loser" rows of this round), `bye` (name from `currentDraw`), `draw` (pairs in drawn order, then bye, by name), `standings` (engine `standings` order and places).
- `startStep(t)` = engine `start`. `startQuestion(t)` includes "Start with N players" (the confirm before Start).
- `winnerStep(matchId, winnerId)` = engine `reportWinner`. `confirmWinnerLabel(t, id)` = "Confirm <name> wins" (the web's).
- `MIN_TAP` (44), `GRID_PADDING` (16), `GRID_GAP` (8), `MIN_CELL_WIDTH` (150), `tableGrid(width, tables)`: `{ columns, cellWidth, rows }`, as many columns as fit `MIN_CELL_WIDTH`, at least 1. 375 pt with 12 tables: 2 columns, 6 rows.

### components/director/players/player-form.ts

- `AddForm` (`name`, `rating`, `unrated`, `lives`, `paid`), `NEED_RATING`, `NEED_LIVES` (the web form's words), `addPlayerStep(form)`: `{ ok: true, step }` with the engine's `addPlayer` and lives from `livesForRating` (or the typed lives when unrated), or `{ ok: false, message }`. The name is left to the engine ("Player needs a name").
- `cleanRating` (digits, at most 3), `cleanLives` (digits, at most 2), `livesHint(rating)` (the web's line).
- `startLabel(t)`, `canAddPlayers(t)`, `addTitle(t)`, `lateNote(t)`, `canRemove(t)`, `livesStep(id, ±1)` = `adjustLives`, `removeStep(id)` = `removePlayer`, `playerRows(t)` (never what anyone paid).

### Screens

- `app/director/[id]/round.tsx`: Start button (`startLabel`) with a question first (`startQuestion`), tables grid sized by `tableGrid(useWindowDimensions().width, ...)` with each player a tap target of at least `MIN_TAP`, tap a player to pick, confirm with `confirmWinnerLabel`, then `apply(winnerStep(...))`; waiting list, played list, bye, draw record, standings. An `{ ok: false }` answer shows its message.
- `app/director/[id]/players.tsx`: add form (`addPlayerStep`, `cleanRating`, `cleanLives`, `livesHint`, `addTitle`, `lateNote`, `canAddPlayers`), rows (`playerRows`) with "+ life" / "- life" labelled "Add a life to <name>" / "Remove a life from <name>" (the web's), Remove when `canRemove`. Paid toggles stay on Payouts (DMS5).

## Decisions taken here (small, decided and documented)

- Tables are assigned by the engine only (lowest free table, waiting matches in order). The phone shows them; it has no "move this match to table N". See question 3.
- The confirm before a result is the web's: pick a player, then "Confirm <name> wins". Start asks first with "Start with N players".
- Grid sizes (44 pt tap, 16 pt padding, 8 pt gap, 150 pt cell) are layout choices, not rules; change them freely if the QA walk says so, keeping the fit test.
- The Players tab keeps the web's paid-at-the-door checkbox on the add form (it only passes `paid` to `addPlayer`); paid toggles on rows are DMS5's.

## Open questions (not guessed, no test written)

1. **D17 match time (A6) waits** for `agent/255-match-time` to merge: it adds a start time per match to the snapshot, which the engine here doesn't have. Tests and the table minutes come with it.
2. **D10 table call push waits** for PH8 (`agent/ph8-notify`, not on dev or this base). Here the test pins only that an offline result reaches the server as one write with one save id; that the push fires once is PH8's server claim (`tableCalls`, `server_push_claim`) and a device QA walk once PH8 lands.
3. **Manual table assignment:** if "assign tables" should let the director pick which waiting match goes to a free table, or keep a table out of play, that is a new engine rule (game rule, major). Today the engine calls matches to the lowest free table in draw order, and the phone does only that.
4. **Correcting an older result:** the engine has only Undo of the latest change (and adjust lives). Changing the winner of a match two results back means undoing back to it, as on the web. A "fix this result" action would be a new engine rule.

## Needs a QA walk (can't be checked in Node)

1. A2 with a second phone on the live view: a result shows there within one poll (about 6 s).
2. A4 on a device: airplane mode, enter a result, kill the app, reopen online; chip goes Saved offline, then Saved; one save in the server log. With PH8 landed, the called player's phone gets one notification.
3. C with the laptop web director: both enter the same match offline/online; the phone shows CONFLICT and the laptop's result.
4. A7 on a 375 pt phone (iPhone SE/mini size) with 12 tables: every table reachable with one thumb, names readable, confirm button reachable, screen reader reads "Table N, <a> vs <b>".
5. Start confirm and engine refusal messages readable and announced.
